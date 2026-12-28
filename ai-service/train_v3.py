import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader

from features_v3 import to_features, augment
from model_v2 import SignLanguageLSTMv2

BATCH_SIZE = 32
EPOCHS = 120
LEARNING_RATE = 1e-3
WEIGHT_DECAY = 1e-2
PATIENCE = 25
HIDDEN_SIZE = 128

device = torch.device("cpu")


class SignDataset(Dataset):
    def __init__(self, X, y, train):
        self.X, self.y, self.train = X, y, train

    def __len__(self):
        return len(self.X)

    def __getitem__(self, i):
        seq = self.X[i]
        if self.train:
            seq = augment(seq)
        return torch.from_numpy(to_features(seq)), int(self.y[i])


X_train = np.load("X_train_v3.npy"); y_train = np.load("y_train_v3.npy")
X_val = np.load("X_val_v3.npy");     y_val = np.load("y_val_v3.npy")
classes = np.load("classes.npy", allow_pickle=True)

input_size = to_features(X_train[0]).shape[1]
print("Training samples:", len(X_train))
print("Validation samples:", len(X_val))
print("Classes:", len(classes), "| input size:", input_size)

train_loader = DataLoader(SignDataset(X_train, y_train, True), batch_size=BATCH_SIZE, shuffle=True)
val_loader = DataLoader(SignDataset(X_val, y_val, False), batch_size=BATCH_SIZE)

model = SignLanguageLSTMv2(input_size, HIDDEN_SIZE, len(classes)).to(device)
criterion = nn.CrossEntropyLoss(label_smoothing=0.1)
optimizer = torch.optim.AdamW(model.parameters(), lr=LEARNING_RATE, weight_decay=WEIGHT_DECAY)
scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=EPOCHS)


def run_epoch(loader, train):
    model.train(train)
    total_loss, correct, total = 0.0, 0, 0
    with torch.set_grad_enabled(train):
        for inputs, labels in loader:
            outputs = model(inputs)
            loss = criterion(outputs, labels)
            if train:
                optimizer.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                optimizer.step()
            total_loss += loss.item() * labels.size(0)
            correct += (outputs.argmax(1) == labels).sum().item()
            total += labels.size(0)
    return total_loss / total, 100 * correct / total


best_val_acc, bad_epochs = 0.0, 0
for epoch in range(EPOCHS):
    train_loss, train_acc = run_epoch(train_loader, True)
    val_loss, val_acc = run_epoch(val_loader, False)
    scheduler.step()
    print(f"Epoch [{epoch+1}/{EPOCHS}] Train Loss: {train_loss:.4f} Train Acc: {train_acc:.2f}% "
          f"Val Loss: {val_loss:.4f} Val Acc: {val_acc:.2f}%")

    if val_acc > best_val_acc:
        best_val_acc, bad_epochs = val_acc, 0
        torch.save({
            "model_state_dict": model.state_dict(),
            "input_size": input_size,
            "hidden_size": HIDDEN_SIZE,
            "num_classes": len(classes),
            "classes": classes.tolist(),
        }, "signova_v3.pth")
        print("Best model saved!")
    else:
        bad_epochs += 1
        if bad_epochs >= PATIENCE:
            print("Early stopping.")
            break

print("Best validation accuracy:", round(best_val_acc, 2), "%  -> saved signova_v3.pth")
