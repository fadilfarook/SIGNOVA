import numpy as np
import torch

from features_v3 import to_features
from model_v2 import SignLanguageLSTMv2


class Predictor:
    def __init__(self, checkpoint_path):
        ck = torch.load(str(checkpoint_path), map_location="cpu", weights_only=False)
        self.model = SignLanguageLSTMv2(ck["input_size"], ck["hidden_size"], ck["num_classes"])
        self.model.load_state_dict(ck["model_state_dict"])
        self.model.eval()
        self.classes = ck["classes"]

    def predict(self, seq30, top_k=3):
        """seq30: raw (30, 140). Returns [(gloss, probability), ...] best first."""
        x = torch.from_numpy(to_features(seq30)).unsqueeze(0)
        with torch.no_grad():
            probs = torch.softmax(self.model(x), dim=1)[0]
        top = torch.topk(probs, top_k)
        return [(str(self.classes[i]), float(p)) for p, i in zip(top.values, top.indices)]
