"""
Cuts the live camera stream into separate signs.

Training data = one whole video squeezed into 30 frames (with idle time with
no hands at the start and end). So live we:
  1. wait until hands appear,
  2. record until hands have been gone for a moment,
  3. add the same amount of "no hand" padding the training videos had,
  4. squeeze the result into exactly 30 frames.
Pure numpy: no camera or model needed to test it.
"""
import json
from collections import deque
from pathlib import Path

import numpy as np


def load_idle_stats(path, default=(0.2, 0.2)):
    """Reads idle_stats.json (made by check_idle.py). Falls back to defaults."""
    try:
        with open(path) as f:
            d = json.load(f)
        return float(d["pre_ratio"]), float(d["post_ratio"])
    except Exception:
        return default


class SignSegmenter:
    def __init__(self, pre_ratio=0.2, post_ratio=0.2, target_len=30,
                 start_s=0.15, end_idle_s=0.6, min_sign_s=0.3, max_sign_s=6.0,
                 hand_dims=126):
        self.pre_ratio, self.post_ratio = pre_ratio, post_ratio
        self.target_len = target_len
        self.hand_dims = hand_dims   # first N numbers = hands; the rest (body points) is ignored here
        self.start_s, self.end_idle_s = start_s, end_idle_s
        self.min_sign_s, self.max_sign_s = min_sign_s, max_sign_s
        self.reset()

    def reset(self):
        self.recording = False
        self.recent = deque()      # (time, features) while waiting
        self.buffer = []           # (time, features) while recording
        self.hand_since = None
        self.first_hand_t = None
        self.last_hand_t = None

    def push(self, t, feats):
        """Give one frame (time in seconds, raw 126 numbers).
        Returns a (30, 126) array when a sign has just finished, else None."""
        has_hand = bool(np.any(feats[:self.hand_dims]))

        if not self.recording:
            self.recent.append((t, feats))
            while self.recent and t - self.recent[0][0] > self.start_s + 0.3:
                self.recent.popleft()
            if has_hand:
                if self.hand_since is None:
                    self.hand_since = t
                if t - self.hand_since >= self.start_s:
                    self.recording = True
                    self.first_hand_t = self.hand_since
                    self.last_hand_t = t
                    self.buffer = [(tt, f) for tt, f in self.recent if tt >= self.hand_since]
            else:
                self.hand_since = None
            return None

        self.buffer.append((t, feats))
        if has_hand:
            self.last_hand_t = t
        if (t - self.last_hand_t >= self.end_idle_s
                or t - self.buffer[0][0] >= self.max_sign_s):
            return self._finish()
        return None

    def _finish(self):
        first, last = self.first_hand_t, self.last_hand_t
        frames = [f for tt, f in self.buffer if first <= tt <= last]
        self.reset()
        if last - first < self.min_sign_s or len(frames) < 3:
            return None                       # just a hand passing by

        n = len(frames)
        zero = np.zeros_like(frames[0])
        pre = int(round(self.pre_ratio * n))
        post = int(round(self.post_ratio * n))
        seq = np.stack([zero] * pre + frames + [zero] * post)
        idx = np.linspace(0, len(seq) - 1, self.target_len).round().astype(int)
        return seq[idx].astype(np.float32)