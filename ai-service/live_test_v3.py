"""Test the v3 model with your webcam (no server or website needed).
Sit so your face AND shoulders are visible. Sign a word, then put your hands
DOWN out of view and wait for the result.
Keys:  Q / ESC = quit    P = switch face/shoulder tracking on/off (to test speed)
Green dots = hands, blue dots = face/shoulders the model uses for location."""
import time
from pathlib import Path

import cv2
import numpy as np

from webcam import open_camera
from landmark_extractor import FrameExtractor
from predictor_v3 import Predictor
from segmenter import SignSegmenter, load_idle_stats

BASE = Path(__file__).resolve().parent
MIN_CONFIDENCE = 0.35

extractor = FrameExtractor(BASE / "models" / "hand_landmarker.task",
                           BASE / "models" / "pose_landmarker_lite.task",
                           tracking=True, pose_every=5,
                           hand_confidence=0.3, hold_s=0.15)
predictor = Predictor(BASE / "signova_v3.pth")
pre, post = load_idle_stats(BASE / "idle_stats.json")
segmenter = SignSegmenter(pre_ratio=pre, post_ratio=post)
print("Idle padding used: before=%.2f after=%.2f" % (pre, post))

cap = open_camera()
last = []
fps, prev = 0.0, time.monotonic()

while True:
    ok, frame = cap.read()
    if not ok:
        break

    t = time.monotonic()
    fps = 0.9 * fps + 0.1 / max(t - prev, 1e-6)
    prev = t

    feats = extractor.extract(frame, t)       # un-mirrored frame, like training
    segment = segmenter.push(t, feats)
    if segment is not None:
        last = predictor.predict(segment)
        print("  ".join(f"{g} {p:.2f}" for g, p in last))

    view = cv2.flip(frame, 1)                 # mirror ONLY for showing to you
    h, w = view.shape[:2]
    aspect = w / h
    n_hands = 0
    for hand in feats[:126].reshape(2, 21, 3):
        if np.any(hand):
            n_hands += 1
            for x, y, _ in hand:
                cv2.circle(view, (int((1 - x / aspect) * w), int(y * h)), 4, (0, 255, 0), -1)
    body = feats[126:].reshape(-1, 2)
    body_found = bool(np.any(body))
    if body_found:
        for x, y in body:
            cv2.circle(view, (int((1 - x / aspect) * w), int(y * h)), 5, (255, 100, 0), -1)

    if segmenter.recording:
        status, color = "RECORDING...", (0, 0, 255)
    else:
        status, color = "waiting for a sign", (255, 255, 255)
    cv2.putText(view, status, (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, color, 2)
    cv2.putText(view, f"FPS {fps:.0f} | hands {n_hands} | body {'on' if extractor.use_pose else 'OFF'}",
                (w - 300, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 0), 2)
    if extractor.use_pose and not body_found:
        cv2.putText(view, "face/shoulders NOT found - sit back a bit", (10, h - 15),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 165, 255), 2)

    if last:
        gloss, conf = last[0]
        sure = conf >= MIN_CONFIDENCE
        cv2.putText(view, f"{gloss}  {conf:.0%}" if sure else f"not sure ({gloss} {conf:.0%})",
                    (10, 65), cv2.FONT_HERSHEY_SIMPLEX, 0.9,
                    (0, 255, 0) if sure else (0, 165, 255), 2)
        cv2.putText(view, "also: " + ", ".join(g for g, _ in last[1:]),
                    (10, 95), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1)

    cv2.imshow("SIGNOVA live test v3", view)
    key = cv2.waitKey(1) & 0xFF
    if key in (ord("q"), 27):
        break
    if key == ord("p"):
        extractor.use_pose = not extractor.use_pose
        print("Face/shoulder tracking:", "ON" if extractor.use_pose else "OFF")

extractor.close()
cap.release()
cv2.destroyAllWindows()