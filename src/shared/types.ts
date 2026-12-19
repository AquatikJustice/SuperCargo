import type { Ship } from './ships'
import type { PackBox } from './packer'
import type { RoutePlan } from './route'

/** fractions of the display */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export type ContractStatus = 'active' | 'completed' | 'abandoned' | 'failed'
export type DataSource = 'log' | 'ocr' | 'manual'
export type CompletionType = 'Complete' | 'Abandon' | 'Fail' | 'Disconnect'
export type GroupBy = 'destination' | 'contract'
export type GameChannel = string

export interface BoxAllocation {
  scuSize: number
  count: number
}

/** from the CreateMarker log line */
export interface MarkerPoint {
  /** the N in pickup_<uuid>_N */
  index: number
  x: number
  y: number
  z: number
}

export interface DeliveryObjective {
  id: string
  commodity: string
  scuAmount: number
  destination: string
  /** empty = use contract pickup */
  pickups?: string[]
  /** parallel to pickups; null = not counted */
  pickupScu?: (number | null)[]
  destinationFull?: string
  boxes: BoxAllocation[]
  /** set on first hand edit */
  originalBoxes?: BoxAllocation[]
  delivered: boolean
  /** undefined = full turn-in */
  deliveredScu?: number
  /** soft until the log confirms */
  turnedInScu?: number
  pickedUpAt?: string[]
}

export interface HaulingContract {
  /** mission guid; generated for manual */
  id: string
  title: string
  rank: string
  haulType: string
  pickup: string
  reward: number
  maxBoxSize: number
  /** false = 16 scu fallback */
  boxSizeConfirmed?: boolean
  acceptedAt: string // ISO
  status: ContractStatus
  objectives: DeliveryObjective[]
  dataSource: DataSource
  ref: string
  blueprint?: boolean
  blueprints?: string[]
  reputation?: number
  /** hides the contract; never saved true */
  pendingOcr?: boolean
  sharedWithMe?: boolean
  /** player ids, not names */
  sharedWith?: string[]
  /** game re-logs objectives; stops phantom dupes */
  objectivesSettled?: boolean
  /** mission survives, reward stops splitting */
  sharerLeft?: boolean
  generator?: string
  /** hand-set, beats the generator name */
  contractor?: string
  /** template like "HaulCargo_SingleToMulti3_..." */
  contractName?: string
  /** lowercased keys, from contract overrides */
  commodityBoxSizes?: Record<string, number>
  /** set on first hand edit */
  originalMaxBoxSize?: number
  gameVersion?: string
  /** "commodity|scu" to "32:5,16:1" */
  crowdBoxes?: Record<string, string>
  /** for destinations the game leaves unresolved */
  markerDropoffs?: MarkerPoint[]
  /** in slot order */
  markerPickups?: MarkerPoint[]
}

/** per-channel Game.log path */
export type DetectedInstalls = Record<string, string>

export interface WatcherStatus {
  connected: boolean
  path: string | null
  pollIntervalMs: number
  channel: string | null
  error?: string
}

export interface GamePlace {
  id: string
  name: string
}

/** never persisted or uploaded */
export interface GameState {
  feed: 'off' | 'waiting' | 'live' | 'badPassphrase'
  /** outermost first */
  location?: { path: GamePlace[]; source: 'feed' | 'log' }
  ship?: { cls: string; name?: string; source: 'feed' | 'log' }
  seated?: boolean
  landed?: boolean
  qt?: { state: string; dest?: GamePlace; arriveAt?: number }
  shard?: { id: string; name?: string }
}

export interface GridView {
  pos: [number, number, number]
  target: [number, number, number]
}

export interface OcrEditTally {
  commodity?: number
  scu?: number
  destination?: number
  pickup?: number
  reward?: number
  boxSize?: number
}

export interface AppMessage {
  id: string
  title: string
  body: string
  link?: string
  linkLabel?: string
}

export interface AppSettings {
  gameLogPath: string
  gameChannel: GameChannel

  activeShip: string
  installedModules: Record<string, string[]>
  /** one-cell gap between stops */
  spaceDeliveryPiles: boolean

  ocrCaptureDelay: number
  /** arena off, ~3 GB less, slower */
  ocrLowMemory: boolean
  readMessages: string[]
  ocrAutoCapture: boolean
  /** display mode hides app windows first */
  ocrCaptureTarget: 'window' | 'display'
  ocrEngine: string
  /** '' = primary */
  ocrDisplayId: string
  ocrCrop: CropRect
  /** electron accelerator, '' = disabled */
  ocrHotkey: string

  /** '' = auto-locate next to game log */
  contractsDataPath: string

  contributeTrainingData: boolean
  telemetryClientId: string
  /** just a label, not an account */
  crewName: string
  /** from game options; empty = off */
  gameFeedPassphrase: string
  /** a hand pick turns it off */
  shipAutoDetect: boolean

  shareUsageStats: boolean
  /** tallied at ocr review */
  ocrFieldsTotal?: number
  ocrFieldsEdited?: number
  ocrEdits?: OcrEditTally
  /** "WxH" of the last capture */
  ocrGameRes?: string
  /** ISO, throttles to ~once a day */
  lastUsagePingAt?: string

  alwaysOnTop: boolean
  theme: 'dark' | 'light'
  /** 1 = 100% */
  uiZoom: number

  /** 0.4..1; high hides game mission text */
  overlayOpacity: number
  overlayScale: number
  overlayCorner: 'tl' | 'tr' | 'bl' | 'br'
  overlayClickThrough: boolean

  /** keyed by ship */
  gridView?: Record<string, GridView>

  autoCheckUpdates: boolean

  onboarded: boolean
}

/** delivered stay so cells don't shift */
export interface FrozenBox {
  id: string
  size: number
  color: string
  dest: string
  commodity: string
  stopIdx: number
  contractId: string
  objectiveId: string
  destination: string
  delivered: boolean
  /** for stable placement keys */
  slot?: number
  // absent = didn't fit
  gridId?: string
  x?: number
  y?: number
  z?: number
  w?: number
  l?: number
  h?: number
  rotated?: boolean
}

export interface CargoLayout {
  locked: boolean
  boxes: FrozenBox[]
}

/** bay-local cell coords */
export interface ManualPlacement {
  gridId: string
  x: number
  y: number
  z: number
  rotated: boolean
}

/** re-plans pack around these */
export interface LoadedPin extends ManualPlacement {
  pickupKey: string
  /** world extents; missing on old pins */
  w?: number
  l?: number
  h?: number
}

/** personal storage, planner skips its cells */
export interface StorAllCrate {
  id: string
  size: number
  gridId: string
  x: number
  y: number
  z: number
  w: number
  l: number
  h: number
}

export interface RouteLoadLine {
  ref: string
  tell: string | null
  commodity: string
  /** this step only */
  scu: number
  totalScu: number
  breakdown: string
  loadBoxes: number[]
  totalBreakdown: string
  destination: string
  multiPickup: boolean
  /** -1 = not a split haul */
  pickupIndex: number
  counted: boolean
  objectiveId: string
  contractId: string
  /** 1-based */
  tripPos: number
  tripTotal: number
}

export interface LoadingStep {
  nodeKey: string
  label: string
  code: string
  region: string
  trip: number
  /** synthetic step 0, empty ship */
  start?: boolean
  kind: 'load' | 'drop'
  /** load destination, else the stop */
  boundFor: string
  /** 1-based load group, 0 on drop */
  groupPos: number
  groupTotal: number
  lines: RouteLoadLine[]
  loadIds: string[]
  dropIds: string[]
}

export interface ManifestDoc {
  runId: string
  contracts: HaulingContract[]
  /** destination names, in delivery order */
  order: string[]
  /** node keys, set by hand reorder */
  stopOrder?: string[]
  layout?: CargoLayout
  /** empty = solver picks */
  startLocation?: string
  /** start fallback, never shown */
  gameStart?: string
  /** last pickup or turn-in spot */
  currentLocation?: string
  /** false = hand-ordered stops */
  isRouteAuto?: boolean
  /** keyed by objectiveId#slot */
  loadedPins?: Record<string, LoadedPin>
  loadingActive?: boolean
  loadingIdx?: number
  /** off-grid boxes, objectiveId#slot */
  loose?: string[]
  looseSpots?: Record<string, ManualPlacement>
  /** rewind past it un-stashes the box */
  looseAt?: Record<string, string>
  /** missionIds scans won't re-import */
  dismissed?: string[]
  /** pushed to a later trip */
  deferred?: string[]
  /** loaded early at first visit */
  grabbed?: string[]
  /** objectiveId@nodeKey to visit index */
  pins?: Record<string, number>
  /** route was auto before first merge */
  pinsAuto?: boolean
  /** keyed by ship */
  storAlls?: Record<string, StorAllCrate[]>
  /** re-route drops pickups for aboard cargo */
  loadingSteps?: LoadingStep[] | null
  loadingBoxes?: PackBox[] | null
  /** restart shows it unchanged */
  route?: RoutePlan
  /** a match skips the solve */
  routeSig?: string
}

export type HistoryStatus = 'completed' | 'abandoned' | 'failed'

/** pre-delivery inputs, replays the route */
export interface RunReplay {
  ship: string
  installedModules?: string[]
  startLocation: string
  order: string[]
  stopOrder: string[]
  contract: HaulingContract
}

export interface HistoryEntry {
  id: string
  ref: string
  title: string
  rank: string
  haulType: string
  pickup: string
  reward: number
  totalScu: number
  totalBoxes: number
  destinations: string[]
  objectiveCount: number
  status: HistoryStatus
  /** 0..1, not percent */
  completionPct: number
  payout: number
  /** redoes payout on a reward edit */
  shareSplit?: number
  /** from the log, beats the estimate */
  actualPayout?: number
  acceptedAt: string
  endedAt: string
  runId: string
  dataSource: DataSource
  /** absent on older entries */
  replay?: RunReplay
}

export interface HistoryDoc {
  entries: HistoryEntry[]
}

export interface ContractAcceptedEvent {
  missionId: string
  title: string
  generator: string
  contractName: string
  rank: string
  acceptedAt: string
  blueprint: boolean
  blueprints?: string[]
  reputation?: number
  maxBoxSize?: number
  /** lowercased keys, from contract overrides */
  commodityBoxSizes?: Record<string, number>
  markerDropoffs?: MarkerPoint[]
  markerPickups?: MarkerPoint[]
  /** "5.0", from the log header */
  gameVersion?: string
}

/** community box size fixes */
export interface ContractOverride {
  /** exact, case-insensitive */
  contractName?: string
  /** substring, tags a family like "ToSingle" */
  contractNameIncludes?: string
  /** fallback match on normalized title */
  title?: string
  maxBoxSize?: number
  commodities?: Record<string, number>
}

export interface CrowdVote {
  game: string
  contract: string
  missionId: string
  status: HistoryStatus
  lines: { commodity: string; scu: number; boxes: string; pickup: string; destination: string }[]
}

export interface ObjectiveEvent {
  missionId: string
  scuAmount: number
  commodity: string
  destination: string
}

export interface ContractEndedEvent {
  missionId: string
  completion: CompletionType
  reason?: string
}

export interface ContractPaidEvent {
  missionId: string
  /** net of fees and share split */
  amount: number
}

export interface ShareEvent {
  missionId: string
  /** shared = inbound */
  kind: 'shared' | 'joined' | 'left'
  /** id only, log gives no name */
  actorId: string
  /** left only; undefined if geid unseen */
  isLocal?: boolean
}

export interface UexSyncResult {
  ok: boolean
  count?: number
  syncedAt?: string
  error?: string
}

export interface UexSyncSummary {
  ok: boolean
  ships?: number
  locations?: number
  commodities?: number
  syncedAt?: string
  error?: string
}

export interface ShipRoster {
  ships: Ship[]
  syncedAt: string
}

export interface Location {
  name: string // "HUR-L1 Green Glade Station"
  code: string
  maxContainerSize: number // trading container, not hauling
  uexId: number
  /** UEX has_loading_dock; undefined = unknown */
  hasElevator?: boolean
  /** starmap meters, star at origin */
  x?: number
  y?: number
  z?: number
  system?: string
  /** game names some pickups by operator */
  operator?: string
  body?: string
  aliases?: string[]
}

export interface LocationRoster {
  locations: Location[]
  syncedAt: string
}

export interface Commodity {
  name: string
  code: string
  kind: string // "Gas", "Metal"
  uexId: number
  /** StarStrings wording too */
  aliases?: string[]
}

export interface CommodityRoster {
  commodities: Commodity[]
  syncedAt: string
}

export type BayFaceKind = 'wall' | 'exit' | 'aisle' | 'floor'
export type BayDir = 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'

export interface BayMarkup {
  id: string
  faces?: Partial<Record<BayDir, BayFaceKind>>
  /** only read for unknown ships */
  name?: string
  /** SCU; absent = no cap */
  maxSize?: number
  /** false = shown, never auto-filled */
  autoLoad?: boolean
  /** absent = use generated */
  group?: number
  /** overrides the generated layout */
  x?: number
  y?: number
  z?: number
  w?: number
  l?: number
  h?: number
  /** degrees, visual only; packer ignores it */
  rot?: [number, number, number]
  /** Ironclad vaults; markup tool shows them */
  hidden?: boolean
  /** only exists with this module fitted */
  moduleId?: string
}

export interface ShipMarkup {
  ship: string
  frame?: { fore: BayDir; starboard: BayDir }
  /** absent = default pad, on:false = none */
  offGrid?: { on: boolean; w?: number; l?: number; h?: number; x?: number; y?: number; z?: number }
  /** skip auto-centering, bays sit around 0 */
  anchored?: boolean
  bays: BayMarkup[]
}

export interface GridFacesRoster {
  gridFaces: ShipMarkup[]
  syncedAt: string
}

export interface ScannedContract {
  accepted: ContractAcceptedEvent
  objectives: ObjectiveEvent[]
}

export interface ScanShare {
  missionId: string
  sharedWithMe: boolean
  sharedWith: string[]
  /** cut stops splitting */
  ownerLeft?: boolean
}

export interface SessionScan {
  contracts: ScannedContract[]
  shares: ScanShare[]
}

export interface DisplayInfo {
  id: string
  label: string
  width: number
  height: number
  primary: boolean
}

export interface MatchResult {
  input: string
  /** null if nothing close enough */
  match: string | null
  /** 0..1, 1 = exact */
  score: number
  suggestions: string[]
}

export interface OcrWord {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface OcrObjective {
  commodity: MatchResult
  scuAmount: number
  destination: MatchResult
  pickups?: MatchResult[]
}

export interface OcrResult {
  ok: boolean
  error?: string
  engine: string
  /** recognize time, ms */
  ms: number
  /** 0..100 */
  confidence: number
  rawText: string
  imageDataUrl?: string
  maxBoxSize?: number
  reward?: number
  objectives: OcrObjective[]
  /** ocrSaveSample takes it */
  sampleId?: string
  /** "WxH", before cropping */
  captureRes?: string
  /** so auto passes don't dupe */
  targetMissionId?: string
}

/** shared accept, hold for the screen */
export interface OcrWaitState {
  active: boolean
  missionId?: string
  title?: string
  contractor?: string
  rank?: string
  pickup?: string
}

export interface OcrEngineInfo {
  id: string
  label: string
  /** false = runtime failed to load */
  available: boolean
  /** false = may fetch on first run */
  assetsReady: boolean
  detail?: string
}

export interface ContractDataStatus {
  active: boolean
  source: string | null
  titles: number
  blueprintContracts: number
}

export interface DataSyncResult {
  reached: boolean
  changed: boolean
  updated: string[]
  /** didn't verify or download */
  failed: string[]
}

export type UpdateState =
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'none'; version: string }
  | { kind: 'downloading'; percent: number }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string }

export interface CrewMirror {
  doc: ManifestDoc
  ship: string
  installedModules: string[]
  member: boolean
  /** route is the leader's, don't solve */
  bound?: boolean
}

/** placements: [box, grid, x, y, z, w, l, h, rotated] */
export interface CrewPlan {
  steps: LoadingStep[]
  plan: FrozenBox[]
  pack: {
    boxes: PackBox[]
    grids: string[]
    snaps: { at: number[][]; unplaced: number[]; loose: number[] }[]
    stepBoxes: number[][]
    conc: number
  } | null
}

export interface CrewSnapshot {
  /** members drop anything not newer */
  rev: number
  leader: string
  ship: string
  installedModules: string[]
  manifest: ManifestDoc
  /** 0.9 members still read it */
  boxes: FrozenBox[]
  /** absent from 0.9 leaders */
  plan?: CrewPlan
  gap?: boolean
  markup?: { ship: string; markup: ShipMarkup | null }
  /** null = not in loading mode */
  loadingIdx: number | null
  /** mismatched build renders the grid wrong */
  appVersion: string
  gridFacesHash: string
}

export type CrewRole = 'leader' | 'member'

export interface CrewMember {
  name: string
  role: CrewRole
  /** two people can share a name */
  id: string
}

export interface CrewState {
  role: CrewRole | null
  code: string
  connected: boolean
  /** epoch ms */
  lastAt: number
  members: CrewMember[]
  error?: string
}
