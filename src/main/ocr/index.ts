import type { AppSettings, OcrEngineInfo, OcrResult } from '@shared/types'
import { parseOcrText, matchObjectives, reorderColumns } from '@shared/ocrParse'
import { captureGameWindow, captureDisplay, cropImage, toUpscaledPng, toGrayscalePng, toPreviewDataUrl } from '../capture'
import type { NativeImage } from 'electron'
import { loadCachedCommodities, loadCachedLocations } from '../uex'
import * as telemetry from '../telemetry'
import type { OcrEngine } from './engine'
import { TesseractEngine } from './tesseractEngine'
import { OnnxEngine } from './onnxEngine'
import { CargOcrEngine } from './cargOcrEngine'
import { stashPending, commitSample, readPending, sampleCount, type SampleLabel } from './samples'

let activeEngine: OcrEngine | null = null
let idle: ReturnType<typeof setTimeout> | undefined
let reading = 0
const retired: OcrEngine[] = []

// a warm cargocr engine holds up to ~3 GB
const IDLE_MS = 5 * 60_000

// a read in flight still needs its sessions
function disposeRetired(): void {
  if (!reading) for (const e of retired.splice(0)) void e.dispose()
}

export function releaseEngine(): void {
  if (activeEngine) retired.push(activeEngine)
  activeEngine = null
  disposeRetired()
}

function engineFor({ ocrEngine: id, ocrLowMemory }: AppSettings): OcrEngine {
  clearTimeout(idle)
  idle = setTimeout(releaseEngine, IDLE_MS)
  if (activeEngine && activeEngine.id === id) return activeEngine
  releaseEngine()
  activeEngine = id === 'cargocr' ? new CargOcrEngine(ocrLowMemory) : id === 'onnx' ? new OnnxEngine(ocrLowMemory) : new TesseractEngine()
  return activeEngine
}

export async function engineInfo(settings: AppSettings): Promise<OcrEngineInfo> {
  const engine = engineFor(settings)
  const [available, assetsReady] = await Promise.all([
    engine.isAvailable(),
    engine.assetsReady()
  ])
  return {
    id: engine.id,
    label: engine.label,
    available,
    assetsReady,
    detail: available
      ? assetsReady
        ? `${sampleCount()} training samples collected`
        : engine.id === 'tesseract'
          ? 'Language data downloads on first capture'
          : 'Model files are missing, reinstall SuperCargo'
      : 'Engine failed to load'
  }
}

export async function capturePreview(settings: AppSettings): Promise<string | null> {
  let img = settings.ocrCaptureTarget === 'display' ? null : await captureGameWindow()
  if (!img) img = await captureDisplay(settings.ocrDisplayId)
  return img ? toPreviewDataUrl(img) : null
}

type AroundCapture = <T>(fn: () => Promise<T>) => Promise<T>

// aroundCapture lets the caller hide its own windows for just the screenshot, not the whole OCR
export async function runOcr(settings: AppSettings, aroundCapture: AroundCapture = (fn) => fn()): Promise<OcrResult> {
  reading++
  try {
    return await readScreen(settings, aroundCapture)
  } finally {
    reading--
    disposeRetired()
  }
}

async function readScreen(settings: AppSettings, aroundCapture: AroundCapture): Promise<OcrResult> {
  const engine = engineFor(settings)
  const base: OcrResult = { ok: false, engine: engine.id, ms: 0, confidence: 0, rawText: '', objectives: [] }

  // window capture excludes overlapping windows so it needs no hiding; falls back to display capture otherwise
  let full: NativeImage | null =
    settings.ocrCaptureTarget === 'display' ? null : await captureGameWindow()
  if (!full) full = await aroundCapture(() => captureDisplay(settings.ocrDisplayId))
  if (!full) return { ...base, error: 'screen capture failed (no source available)' }

  const fullSize = full.getSize()
  const captureRes = `${fullSize.width}x${fullSize.height}`
  const cropped = cropImage(full, settings.ocrCrop)
  // 2x at 1080p, less above
  const factor = Math.min(2, Math.max(1, 2160 / cropped.getSize().height))
  const ocrImage = toUpscaledPng(cropped, factor)
  const imageDataUrl = toPreviewDataUrl(cropped, 1280)
  const grayPng = toGrayscalePng(cropped)

  const started = Date.now()
  let recognition
  try {
    recognition = await engine.recognize(ocrImage)
  } catch (e) {
    return { ...base, imageDataUrl, captureRes, error: e instanceof Error ? e.message : String(e) }
  }
  const ms = Date.now() - started

  const parsed = parseOcrText(recognition.text)
  const commodities = loadCachedCommodities()?.commodities ?? []
  const locations = loadCachedLocations()?.locations ?? []
  let objectives = matchObjectives(parsed.objectives, commodities, locations)

  // keep reordered parse if better
  if (recognition.words?.length) {
    const reordered = reorderColumns(recognition.words)
    if (reordered) {
      const alt = matchObjectives(parseOcrText(reordered).objectives, commodities, locations)
      const resolved = (os: typeof objectives): number =>
        os.filter((o) => o.commodity.match && o.destination.match).length
      if (resolved(alt) > resolved(objectives)) objectives = alt
    }
  }

  const sampleId = stashPending(grayPng)

  return {
    ok: true,
    engine: engine.id,
    ms,
    confidence: recognition.confidence,
    rawText: recognition.text,
    imageDataUrl,
    maxBoxSize: parsed.maxBoxSize,
    reward: parsed.reward,
    objectives,
    sampleId,
    captureRes
  }
}

export function saveSample(
  settings: AppSettings,
  sampleId: string,
  label: Omit<SampleLabel, 'engine' | 'savedAt'>
): boolean {
  const full: SampleLabel = {
    ...label,
    engine: settings.ocrEngine,
    savedAt: new Date().toISOString()
  }
  // read before commit renames it
  const png = settings.contributeTrainingData ? readPending(sampleId) : null

  let kept = false
  if (settings.contributeTrainingData) kept = commitSample(sampleId, full)

  if (settings.contributeTrainingData && png && settings.telemetryClientId) {
    telemetry.enqueue(settings.telemetryClientId, sampleId, png, {
      ...full,
      sampleId,
      clientId: settings.telemetryClientId
    })
  }
  return kept
}

export { sampleCount }
