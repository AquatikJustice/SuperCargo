// finds text lines; post-processing mirrors the lab's eval_detector.py

import * as fs from 'node:fs'
import * as path from 'node:path'
import { app, nativeImage } from 'electron'

const DET_W = 1280
const DET_H = 768
const MASK_THR = 0.55
const BOX_THRESH = 0.5
const CLOSE_W = 12
const PAD_X = 5
const PAD_Y_SHARE = 0.8
const MIN_AREA = 6
const MIN_W = 14
const MIN_H = 5
// lab training trims 5% off each end
const TARGET_SHRINK_X = 0.05

export interface LineBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

interface OrtTensor {
  data: Float32Array
  dims: number[]
}
interface OrtSession {
  inputNames?: string[]
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>
  release?(): Promise<void>
}
interface OrtModule {
  Tensor: new (t: string, d: Float32Array, dims: number[]) => unknown
  InferenceSession?: { create(p: string): Promise<OrtSession> }
  default?: { InferenceSession?: { create(p: string): Promise<OrtSession> } }
}
const loadOrt = async (): Promise<OrtModule> => (await import('onnxruntime-node')) as unknown as OrtModule

export class LineDetector {
  private session: OrtSession | null = null
  private loadFailed = false

  private modelPath(): string {
    return path.join(app.getPath('userData'), 'ocr-model', 'det.onnx')
  }

  async assetsReady(): Promise<boolean> {
    return fs.existsSync(this.modelPath())
  }

  private async load(): Promise<boolean> {
    if (this.session) return true
    if (this.loadFailed || !fs.existsSync(this.modelPath())) return false
    try {
      const ort = await loadOrt()
      const create = ort.InferenceSession?.create ?? ort.default?.InferenceSession?.create
      if (!create) throw new Error('onnxruntime-node missing InferenceSession.create')
      this.session = await create(this.modelPath())
      return true
    } catch (e) {
      this.loadFailed = true
      console.error('[ocr] failed to load line detector:', e)
      return false
    }
  }

  // grayscale, top-left, padded dark
  private letterbox(png: Buffer): { data: Float32Array; scale: number } {
    const img = nativeImage.createFromBuffer(png)
    const { width: W, height: H } = img.getSize()
    const scale = Math.min(DET_W / W, DET_H / H)
    const nw = Math.max(1, Math.round(W * scale))
    const nh = Math.max(1, Math.round(H * scale))
    const bmp = img.resize({ width: nw, height: nh }).toBitmap() // bgra
    const data = new Float32Array(DET_H * DET_W).fill(-1)
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const i = (y * nw + x) * 4
        const gray = (0.299 * bmp[i + 2] + 0.587 * bmp[i + 1] + 0.114 * bmp[i]) / 255
        data[y * DET_W + x] = (gray - 0.5) / 0.5
      }
    }
    return { data, scale }
  }

  private components(prob: Float32Array): LineBox[] {
    const on = new Uint8Array(DET_W * DET_H)
    for (let i = 0; i < on.length; i++) on[i] = prob[i] > MASK_THR ? 1 : 0
    // close word gaps along rows only, stacked lines stay apart
    for (let y = 0; y < DET_H; y++) {
      const row = y * DET_W
      let last = -1
      for (let x = 0; x < DET_W; x++) {
        if (on[row + x]) {
          if (last >= 0 && x - last <= CLOSE_W) {
            for (let k = last + 1; k < x; k++) on[row + k] = 1
          }
          last = x
        }
      }
    }
    const seen = new Uint8Array(DET_W * DET_H)
    const boxes: LineBox[] = []
    const stack: number[] = []
    for (let start = 0; start < on.length; start++) {
      if (!on[start] || seen[start]) continue
      stack.length = 0
      stack.push(start)
      seen[start] = 1
      let x0 = DET_W, y0 = DET_H, x1 = 0, y1 = 0, sum = 0, area = 0
      while (stack.length) {
        const p = stack.pop() as number
        const px = p % DET_W
        const py = (p / DET_W) | 0
        if (px < x0) x0 = px
        if (px > x1) x1 = px
        if (py < y0) y0 = py
        if (py > y1) y1 = py
        sum += prob[p]
        area++
        if (px > 0 && on[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1) }
        if (px < DET_W - 1 && on[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1) }
        if (py > 0 && on[p - DET_W] && !seen[p - DET_W]) { seen[p - DET_W] = 1; stack.push(p - DET_W) }
        if (py < DET_H - 1 && on[p + DET_W] && !seen[p + DET_W]) { seen[p + DET_W] = 1; stack.push(p + DET_W) }
      }
      if (area < MIN_AREA || sum / area < BOX_THRESH) continue
      boxes.push({ x0, y0, x1: x1 + 1, y1: y1 + 1 })
    }
    return boxes
  }

  async detect(png: Buffer): Promise<LineBox[]> {
    if (!(await this.load())) return []
    const session = this.session as OrtSession
    const ort = await loadOrt()
    const { data, scale } = this.letterbox(png)
    const input = new ort.Tensor('float32', data, [1, 1, DET_H, DET_W])
    const inName = session.inputNames?.[0] ?? 'input'
    const result = await session.run({ [inName]: input })
    const prob = result[Object.keys(result)[0]].data

    const out: LineBox[] = []
    for (const b of this.components(prob)) {
      const ext = ((b.x1 - b.x0) * TARGET_SHRINK_X) / (1 - 2 * TARGET_SHRINK_X)
      // short amounts lose their last digit; more left room misreads the currency sign
      const extR = Math.max(ext, b.y1 - b.y0)
      // fixed pad shrinks text on big captures
      const padY = PAD_Y_SHARE * (b.y1 - b.y0)
      const X0 = b.x0 - PAD_X - ext
      const Y0 = b.y0 - padY
      const X1 = b.x1 + PAD_X + extR
      const Y1 = b.y1 + padY
      if (X1 - X0 < MIN_W || Y1 - Y0 < MIN_H) continue
      out.push({ x0: X0 / scale, y0: Y0 / scale, x1: X1 / scale, y1: Y1 / scale })
    }
    out.sort((a, b) => Math.round(a.y0 / 12) - Math.round(b.y0 / 12) || a.x0 - b.x0)
    return out
  }

  async dispose(): Promise<void> {
    try {
      await this.session?.release?.()
    } catch {
      // already gone
    }
    this.session = null
  }
}
