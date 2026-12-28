"""
V3 features: hands + WHERE the hands are relative to the face and shoulders.

Raw data per frame = 140 numbers:
   0..125  two hands x 21 points x (x, y, z)
 126..139  7 body points x (x, y): nose, 2 eyes, 2 mouth corners, 2 shoulders
All x values are multiplied by the video's width/height, so distances mean the
same thing in any camera shape (4:3, 16:9, ...).
"""
import numpy as np

HAND_DIM = 126
POSE_POINTS = [0, 2, 5, 9, 10, 11, 12]    # MediaPipe pose indices we keep
N_POSE = len(POSE_POINTS)                 # 7
RAW_DIM = HAND_DIM + 2 * N_POSE           # 140
BODY_HAND_POINTS = [0, 4, 8, 12, 16, 20]  # wrist + 5 fingertips
_rng = np.random.default_rng()


def _reference(pose):
    """pose (T, 7, 2) -> (head centre (2,), shoulder width). Median over frames
    so one bad frame can't spoil it."""
    valid = np.any(pose != 0, axis=(1, 2))
    if not valid.any():
        return np.array([0.65, 0.35], np.float32), 0.4
    p = pose[valid]
    head = p[:, :5, :].mean(axis=1)                       # nose, eyes, mouth
    width = np.linalg.norm(p[:, 5, :] - p[:, 6, :], axis=-1)
    center = np.median(head, axis=0).astype(np.float32)
    scale = float(np.median(width))
    if scale < 0.05:
        scale = 0.4
    return center, scale


def to_features(seq):
    """Raw (T, 140) -> model features (T, 300)."""
    seq = np.asarray(seq, dtype=np.float32)
    T = seq.shape[0]
    hands = seq[:, :HAND_DIM].reshape(T, 2, 21, 3).copy()
    pose = seq[:, HAND_DIM:].reshape(T, N_POSE, 2)
    center, scale = _reference(pose)

    present = np.any(hands != 0, axis=(2, 3))
    swap = present[:, 0] & present[:, 1] & (hands[:, 1, 0, 0] < hands[:, 0, 0, 0])
    hands[swap] = hands[swap][:, ::-1]

    # 1. hand SHAPE (wrist-relative, divided by hand size)
    wrist = hands[:, :, 0:1, :]
    rel = hands - wrist
    size = np.linalg.norm(rel[:, :, 9, :2], axis=-1)
    ok = present & (size > 1e-4)
    size = np.where(ok, size, 1.0)
    shape = np.clip(rel / size[:, :, None, None], -5, 5) * ok[:, :, None, None]

    # 2. hand LOCATION relative to the face, in shoulder widths
    body = (hands[:, :, BODY_HAND_POINTS, :2] - center) / scale        # (T,2,6,2)
    body = np.clip(body, -6, 6) * ok[:, :, None, None]

    pos = np.concatenate([shape.reshape(T, 2, 63), body.reshape(T, 2, 12)], axis=2)  # (T,2,75)

    vel = np.zeros_like(pos)
    both = ok[1:] & ok[:-1]
    vel[1:] = (pos[1:] - pos[:-1]) * both[:, :, None]

    out = np.concatenate([pos.reshape(T, 150), vel.reshape(T, 150)], axis=1)
    return out.astype(np.float32)


def _xform(xy, pivot, c, s, k, shift):
    d = xy - pivot
    out = np.empty_like(xy)
    out[..., 0] = (d[..., 0] * c - d[..., 1] * s) * k + pivot[0] + shift[0]
    out[..., 1] = (d[..., 0] * s + d[..., 1] * c) * k + pivot[1] + shift[1]
    return out


def augment(seq):
    """Random changes to raw (T, 140) so the model sees variety."""
    T = seq.shape[0]
    seq = np.asarray(seq, dtype=np.float32)
    hands = seq[:, :HAND_DIM].reshape(T, 2, 21, 3).copy()
    pose = seq[:, HAND_DIM:].reshape(T, N_POSE, 2).copy()

    # 1. Time: cut 0-4 frames off each end, stretch back to T frames
    start = int(_rng.integers(0, 5))
    end = T - int(_rng.integers(0, 5))
    idx = np.linspace(start, end - 1, T).round().astype(int)
    hands, pose = hands[idx], pose[idx]
    h_present = np.any(hands != 0, axis=(2, 3))
    p_valid = np.any(pose != 0, axis=(1, 2))

    # pivot = the person's head (fallback: the hands)
    if p_valid.any():
        pivot, _ = _reference(pose)
    elif h_present.any():
        pivot = hands[..., :2][hands[..., :2] != 0].reshape(-1, 2).mean(axis=0)
    else:
        pivot = np.array([0.65, 0.35], np.float32)
    pivot = np.asarray(pivot, dtype=np.float32)

    # 2. Mirror around the body (like a left-handed signer)
    if _rng.random() < 0.3:
        hands[..., 0] = (2 * pivot[0] - hands[..., 0]) * h_present[:, :, None]
        pose[..., 0] = (2 * pivot[0] - pose[..., 0]) * p_valid[:, None]
        hands = hands[:, ::-1].copy()
        h_present = h_present[:, ::-1].copy()

    # 3. Rotate / scale / shift the whole picture
    angle = np.deg2rad(_rng.uniform(-10, 10))
    k = _rng.uniform(0.85, 1.15)
    shift = _rng.uniform(-0.06, 0.06, size=2)
    c, s = np.cos(angle), np.sin(angle)
    hands[..., :2] = _xform(hands[..., :2], pivot, c, s, k, shift)
    pose = _xform(pose, pivot, c, s, k, shift)

    # 4. Noise (body points get a bit more: pose estimates differ per person)
    hands[..., :2] += _rng.normal(0, 0.004, hands[..., :2].shape).astype(np.float32)
    pose += _rng.normal(0, 0.01, (1, N_POSE, 2)).astype(np.float32)
    pose += _rng.normal(0, 0.003, pose.shape).astype(np.float32)

    hands *= h_present[:, :, None, None]
    pose *= p_valid[:, None, None]

    # 5. Pretend a few frames had no hand detected
    hands[_rng.random(T) < 0.05] = 0

    return np.concatenate([hands.reshape(T, HAND_DIM), pose.reshape(T, 2 * N_POSE)], axis=1)
