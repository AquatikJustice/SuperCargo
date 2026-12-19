"""small enough for cheap cpu onnx"""
import torch
import torch.nn as nn


class CRNN(nn.Module):
    def __init__(self, num_classes, img_h=32, in_ch=1, lstm_hidden=256):
        super().__init__()
        assert img_h == 32, "this CNN stack assumes input height 32"

        def conv(i, o, k=3, s=1, p=1, bn=False):
            layers = [nn.Conv2d(i, o, k, s, p)]
            if bn:
                layers.append(nn.BatchNorm2d(o))
            layers.append(nn.ReLU(inplace=True))
            return layers

        self.cnn = nn.Sequential(
            *conv(in_ch, 64),
            nn.MaxPool2d(2, 2),
            *conv(64, 128),
            nn.MaxPool2d(2, 2),
            *conv(128, 256),
            *conv(256, 256),
            nn.MaxPool2d((2, 2), (2, 1), (0, 1)),
            *conv(256, 512, bn=True),
            *conv(512, 512, bn=True),
            nn.MaxPool2d((2, 2), (2, 1), (0, 1)),
            *conv(512, 512, k=2, s=1, p=0, bn=True),
        )

        self.rnn = nn.LSTM(512, lstm_hidden, num_layers=2, bidirectional=True, batch_first=True)
        self.fc = nn.Linear(lstm_hidden * 2, num_classes)

    def forward(self, x):
        f = self.cnn(x)
        assert f.size(2) == 1, f"expected feature height 1, got {f.size(2)}"
        f = f.squeeze(2).permute(0, 2, 1)
        f, _ = self.rnn(f)
        return self.fc(f)
