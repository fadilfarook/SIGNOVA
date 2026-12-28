"""Run once (again, after extract_v3.py). Measures how much 'no hand' time your
training videos have at the start and end of each sign -> idle_stats.json."""
import json
import os
import numpy as np

name = "X_train_v3.npy" if os.path.exists("X_train_v3.npy") else "X_train.npy"
print("Using", name)
X = np.load(name)
pre, post, active = [], [], []

for seq in X:
    present = np.any(seq[:, :126] != 0, axis=1)       # hands only
    if present.sum() < 5:
        continue
    first = int(np.argmax(present))
    last = len(present) - 1 - int(np.argmax(present[::-1]))
    span = last - first + 1
    pre.append(first / span)
    post.append((len(present) - 1 - last) / span)
    active.append(span / len(present))

stats = {"pre_ratio": float(np.median(pre)), "post_ratio": float(np.median(post))}
print("Videos used:", len(pre), "of", len(X))
print("Typical part of a video where hands are visible: %.0f%%" % (100 * np.median(active)))
print("Idle before sign (relative to sign length): %.2f" % stats["pre_ratio"])
print("Idle after sign  (relative to sign length): %.2f" % stats["post_ratio"])

with open("idle_stats.json", "w") as f:
    json.dump(stats, f)
print("Saved idle_stats.json")