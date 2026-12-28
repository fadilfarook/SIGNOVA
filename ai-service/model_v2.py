import torch
import torch.nn as nn


class SignLanguageLSTMv2(nn.Module):
    """Bidirectional 2-layer LSTM. Looks at ALL frames (mean + max pooling),
    not just the last one."""

    def __init__(self, input_size=260, hidden_size=128, num_classes=50,
                 num_layers=2, dropout=0.4):
        super().__init__()
        self.lstm = nn.LSTM(
            input_size=input_size,
            hidden_size=hidden_size,
            num_layers=num_layers,
            batch_first=True,
            bidirectional=True,
            dropout=dropout,
        )
        self.dropout = nn.Dropout(dropout)
        self.fc = nn.Linear(hidden_size * 4, num_classes)

    def forward(self, x):
        out, _ = self.lstm(x)                                   # (B, T, 2*hidden)
        pooled = torch.cat([out.mean(dim=1), out.max(dim=1).values], dim=1)
        return self.fc(self.dropout(pooled))
