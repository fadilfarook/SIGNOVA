"""Shows what confidence threshold to use. For each threshold: how many signs
the model would answer, and how often those answers are right (test set)."""
import numpy as np
import torch

from features_v3 import to_features
from model_v2 import SignLanguageLSTMv2

X_test = np.load("X_test_v3.npy")
y_test = np.load("y_test_v3.npy")

ck = torch.load("signova_v3.pth", map_location="cpu", weights_only=False)
model = SignLanguageLSTMv2(ck["input_size"], ck["hidden_size"], ck["num_classes"])
model.load_state_dict(ck["model_state_dict"])
model.eval()

X = torch.tensor(np.stack([to_features(s) for s in X_test]), dtype=torch.float32)
with torch.no_grad():
    probs = torch.softmax(model(X), dim=1)
conf, pred = probs.max(1)
conf, correct = conf.numpy(), (pred.numpy() == y_test)

print(f"Average confidence when RIGHT: {conf[correct].mean():.2f} | when WRONG: {conf[~correct].mean():.2f}\n")
print("threshold | signs answered | right when answered")
for t in [0.0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9]:
    keep = conf >= t
    if keep.sum() == 0:
        print(f"   {t:.2f}   |      0%        |        -")
        continue
    print(f"   {t:.2f}   |    {100 * keep.mean():5.1f}%      |      {100 * correct[keep].mean():5.1f}%")
