import { nativeImage } from 'electron'
import type { OcrWord } from '@shared/types'
import { layoutLines } from './lineLayout'
import type { OcrEngine, OcrRecognition } from './engine'
import { OnnxEngine } from './onnxEngine'
import { LineDetector } from './lineDetector'

export class CargOcrEngine implements OcrEngine {
  readonly id = 'cargocr'
  readonly label = 'CargOCR'

  private detector: LineDetector
  private recognizer: OnnxEngine

  constructor(lowMemory = false) {
    this.detector = new LineDetector(lowMemory)
    this.recognizer = new OnnxEngine(lowMemory)
  }

  async isAvailable(): Promise<boolean> {
    return this.recognizer.isAvailable()
  }

  async assetsReady(): Promise<boolean> {
    const [det, rec] = await Promise.all([this.detector.assetsReady(), this.recognizer.assetsReady()])
    return det && rec
  }

  async recognize(png: Buffer): Promise<OcrRecognition> {
    const boxes = await this.detector.detect(png)
    if (!boxes.length) return this.recognizer.recognize(png)

    const img = nativeImage.createFromBuffer(png)
    const { width, height } = img.getSize()
    const words: OcrWord[] = []
    let confSum = 0
    let confN = 0
    for (const b of boxes) {
      const x = Math.max(0, Math.round(b.x0))
      const y = Math.max(0, Math.round(b.y0))
      const w = Math.min(width - x, Math.round(b.x1 - b.x0))
      const h = Math.min(height - y, Math.round(b.y1 - b.y0))
      if (w < 3 || h < 3) continue
      const crop = img.crop({ x, y, width: w, height: h }).toPNG()
      const r = await this.recognizer.recognize(crop)
      const text = r.text.trim()
      if (!text) continue
      words.push({ text, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 })
      confSum += r.confidence
      confN++
    }
    // detector order interleaves the columns
    return { text: layoutLines(words), confidence: confN ? confSum / confN : 0, words }
  }

  async dispose(): Promise<void> {
    await Promise.all([this.detector.dispose(), this.recognizer.dispose()])
  }
}
