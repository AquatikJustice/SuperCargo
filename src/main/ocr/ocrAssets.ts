import * as fs from 'node:fs'
import * as path from 'node:path'
import { app } from 'electron'

const FILES = ['det.onnx', 'model.onnx', 'charset.json']

function srcDir(): string {
  const candidates = [
    path.join(process.resourcesPath, 'ocr-model'),
    path.join(app.getAppPath(), 'resources', 'ocr-model'),
    path.join(app.getAppPath(), '..', '..', 'resources', 'ocr-model')
  ]
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0]
}

// recopy whenever the bundled set changes, or an update keeps the old model
export function seedOcrModelIfNeeded(): void {
  const src = srcDir()
  const dst = path.join(app.getPath('userData'), 'ocr-model')
  const stampPath = path.join(dst, 'seeded.json')
  try {
    const sig = FILES.map((f) => {
      const st = fs.statSync(path.join(src, f))
      return `${f}:${st.size}:${Math.round(st.mtimeMs)}`
    }).join('|')
    let seeded = ''
    try {
      seeded = JSON.parse(fs.readFileSync(stampPath, 'utf8')).sig
    } catch {
      // first run
    }
    if (seeded === sig && FILES.every((f) => fs.existsSync(path.join(dst, f)))) return

    fs.mkdirSync(dst, { recursive: true })
    for (const f of FILES) {
      const tmp = path.join(dst, `${f}.tmp`)
      fs.copyFileSync(path.join(src, f), tmp)
      fs.renameSync(tmp, path.join(dst, f))
    }
    fs.writeFileSync(stampPath, JSON.stringify({ sig, version: app.getVersion() }))
  } catch (e) {
    console.warn('[ocr] model seed failed:', (e as Error).message)
  }
}
