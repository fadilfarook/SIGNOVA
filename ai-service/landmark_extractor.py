"""Frame -> 140 raw numbers (hands + face/shoulder points).

Training extraction uses the defaults (every frame judged on its own, pose on
every frame). For LIVE use, pass tracking=True and pose_every=5: hands are then
followed from frame to frame (steadier, faster) and the body points, which
hardly move, are refreshed only every 5th frame and held in between."""
import time

import cv2
import mediapipe as mp
import numpy as np

from features_v3 import HAND_DIM, POSE_POINTS, N_POSE, RAW_DIM

BaseOptions = mp.tasks.BaseOptions
RunningMode = mp.tasks.vision.RunningMode
HandLandmarker = mp.tasks.vision.HandLandmarker
HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
PoseLandmarker = mp.tasks.vision.PoseLandmarker
PoseLandmarkerOptions = mp.tasks.vision.PoseLandmarkerOptions


class FrameExtractor:
    def __init__(self, hand_model, pose_model, tracking=False, pose_every=1,
                 hand_confidence=0.5, hold_s=0.0):
        self.hold_s = hold_s                       # live: keep last hands for this long if lost
        self._last_hands = None
        self._last_hands_t = -1e9
        self.tracking = tracking
        self.pose_every = max(1, int(pose_every))
        self.use_pose = True                       # live_test can switch this off (key P)
        self._n = 0
        self._last_ts = -1
        self._last_pose = np.zeros(2 * N_POSE, dtype=np.float32)

        self.hands = HandLandmarker.create_from_options(HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(hand_model)),
            running_mode=RunningMode.VIDEO if tracking else RunningMode.IMAGE,
            num_hands=2,
            min_hand_detection_confidence=hand_confidence,
            min_hand_presence_confidence=hand_confidence,
            min_tracking_confidence=hand_confidence,
        ))
        self.pose = PoseLandmarker.create_from_options(PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(pose_model)),
            running_mode=RunningMode.IMAGE,
            num_poses=1,
        ))

    def extract(self, frame_bgr, t_seconds=None):
        h, w = frame_bgr.shape[:2]
        aspect = w / h
        now = t_seconds if t_seconds is not None else time.monotonic()
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

        out = np.zeros(RAW_DIM, dtype=np.float32)

        # --- hands ---
        if self.tracking:
            ts = max(int(now * 1000), self._last_ts + 1)
            self._last_ts = ts
            hand_result = self.hands.detect_for_video(mp_image, ts)
        else:
            hand_result = self.hands.detect(mp_image)
        for hi, hand in enumerate(hand_result.hand_landmarks[:2]):
            for i, lm in enumerate(hand):
                s = hi * 63 + i * 3
                out[s:s + 3] = (lm.x * aspect, lm.y, lm.z * aspect)

        if np.any(out[:HAND_DIM]):
            self._last_hands = out[:HAND_DIM].copy()
            self._last_hands_t = now
        elif (self.hold_s > 0 and self._last_hands is not None
              and now - self._last_hands_t <= self.hold_s):
            out[:HAND_DIM] = self._last_hands      # bridge a tiny dropout

        # --- face / shoulders (refreshed every pose_every frames, held in between) ---
        if self.use_pose:
            if self._n % self.pose_every == 0:
                pose_result = self.pose.detect(mp_image)
                if pose_result.pose_landmarks:
                    lms = pose_result.pose_landmarks[0]
                    new = np.zeros(2 * N_POSE, dtype=np.float32)
                    for k, idx in enumerate(POSE_POINTS):
                        new[2 * k:2 * k + 2] = (lms[idx].x * aspect, lms[idx].y)
                    self._last_pose = new
                elif self.pose_every == 1:
                    self._last_pose = np.zeros(2 * N_POSE, dtype=np.float32)
            out[HAND_DIM:] = self._last_pose
        self._n += 1
        return out

    def close(self):
        self.hands.close()
        self.pose.close()