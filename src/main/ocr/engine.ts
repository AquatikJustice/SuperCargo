import type { OcrWord } from '@shared/types'

export interface OcrRecognition {
  text: string
  /** 0..100 */
  confidence: number
  /** for column reconstruction */
  words?: OcrWord[]
}

export interface OcrEngine {
  readonly id: string
  readonly label: string
  isAvailable(): Promise<boolean>
  assetsReady(): Promise<boolean>
  recognize(png: Buffer): Promise<OcrRecognition>
  dispose(): Promise<void>
}
