# CargOCR model files

Not in git. Copy these here before a packaged build, or CargOCR ships without a model:

- `det.onnx`, line detector
- `model.onnx`, recognizer
- `charset.json`, recognizer alphabet

They come out of the CargOCR lab's `models/` folder. The app copies them into
`%APPDATA%/supercargo/ocr-model/` at startup whenever the bundled set changes.
