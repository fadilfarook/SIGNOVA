from collections import Counter

import numpy as np
import torch
from sklearn.metrics import classification_report, accuracy_score

from features_v3 import to_features
from model_v2 import SignLanguageLSTMv2

X_test = np.load("X_test_v3.npy")
y_test = np.load("y_test_v3.npy")
classes = np.load("classes.npy", allow_pickle=True)

ck = torch.load("signova_v3.pth", map_location="cpu", weights_only=False)
model = SignLanguageLSTMv2(ck["input_size"], ck["hidden_size"], ck["num_classes"])
model.load_state_dict(ck["model_state_dict"])
model.eval()

X = torch.tensor(np.stack([to_features(s) for s in X_test]), dtype=torch.float32)
with torch.no_grad():
    out = model(X)

pred = out.argmax(1).numpy()
top5 = (out.topk(5, dim=1).indices.numpy() == y_test[:, None]).any(1).mean() * 100

print("\n========== SIGNOVA V3 TEST RESULTS ==========")
print("Test samples:", len(y_test))
print(f"Test accuracy (top-1): {accuracy_score(y_test, pred) * 100:.2f}%")
print(f"Test accuracy (top-5): {top5:.2f}%")

print("\nMost common mix-ups (real sign -> what the model said):")
mistakes = Counter((int(t), int(p)) for t, p in zip(y_test, pred) if t != p)
for (t, p), n in mistakes.most_common(10):
    print(f"  {classes[t]} -> {classes[p]}: {n} times")

print()
print(classification_report(y_test, pred, labels=np.arange(len(classes)),
                            target_names=classes, zero_division=0))
