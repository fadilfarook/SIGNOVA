"""Re-extract ALL videos with hands + face/shoulders. Takes a while (probably
30-90 minutes). Safe to stop and restart: finished videos are cached."""
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
from tqdm import tqdm

from features_v3 import RAW_DIM
from landmark_extractor import FrameExtractor

BASE_DIR = Path(__file__).resolve().parent
VIDEO_DIR = BASE_DIR / "ASL_Citizen" / "ASL_Citizen" / "videos"
HAND_MODEL = BASE_DIR / "models" / "hand_landmarker.task"
POSE_MODEL = BASE_DIR / "models" / "pose_landmarker_lite.task"
CACHE_DIR = BASE_DIR / "asl_landmarks_v3"
FRAMES_PER_VIDEO = 30

classes = np.load(BASE_DIR / "classes.npy", allow_pickle=True)
class_to_index = {str(c): i for i, c in enumerate(classes)}

extractor = FrameExtractor(HAND_MODEL, POSE_MODEL)


def extract_video(path):
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        return None
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if total <= 0:
        cap.release()
        return None

    indices = np.linspace(0, total - 1, min(FRAMES_PER_VIDEO, total), dtype=int)
    seq = []
    for i in indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(i))
        ok, frame = cap.read()
        if ok:
            seq.append(extractor.extract(frame))
    cap.release()

    if not seq:
        return None
    while len(seq) < FRAMES_PER_VIDEO:
        seq.append(seq[-1].copy())
    return np.array(seq[:FRAMES_PER_VIDEO], dtype=np.float32)


for split in ["train", "val", "test"]:
    df = pd.read_csv(BASE_DIR / f"selected_{split}.csv")
    cache = CACHE_DIR / split
    cache.mkdir(parents=True, exist_ok=True)
    print(f"\n{split.upper()}: {len(df)} videos")

    X, y = [], []
    for index, row in tqdm(df.iterrows(), total=len(df)):
        gloss = str(row["Gloss"])
        if gloss not in class_to_index:
            continue
        file = cache / f"{index:05d}.npy"

        if file.exists():
            seq = np.load(file)
        else:
            video = VIDEO_DIR / row["Video file"]
            if not video.exists():
                continue
            try:
                seq = extract_video(video)
            except Exception as e:
                print("Error:", row["Video file"], e)
                continue
            if seq is None:
                continue
            np.save(file, seq)

        # skip videos where no hand was ever found (same rule as before)
        if seq.shape != (FRAMES_PER_VIDEO, RAW_DIM) or not np.any(seq[:, :126] != 0):
            continue
        X.append(seq)
        y.append(class_to_index[gloss])

    X = np.array(X, dtype=np.float32)
    y = np.array(y, dtype=np.int64)
    np.save(BASE_DIR / f"X_{split}_v3.npy", X)
    np.save(BASE_DIR / f"y_{split}_v3.npy", y)
    print(f"{split}: X {X.shape}, y {y.shape}")

extractor.close()
print("\nDone. Next: python train_v3.py")
