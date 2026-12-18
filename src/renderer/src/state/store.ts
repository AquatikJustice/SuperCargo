import { create } from 'zustand'
import type {
  AppSettings,
  HaulingContract,
  DeliveryObjective,
  BoxAllocation,
  WatcherStatus,
  GameState,
  UpdateState,
  ContractAcceptedEvent,
  ObjectiveEvent,
  ContractEndedEvent,
  ContractPaidEvent,
  ShareEvent,
  Location,
  Commodity,
  OcrResult,
  OcrWaitState,
  OcrEngineInfo,
  HistoryEntry,
  HistoryStatus,
  CargoLayout,
  FrozenBox,
  LoadedPin,
  ManualPlacement,
  ScannedContract,
  StorAllCrate,
  CrewState,
  CrewMember,
  CrewMirror,
  CrewPlan,
  ManifestDoc,
  CrewSnapshot,
  ShipMarkup
} from '@shared/types'
import { fixtureMap } from '@shared/hold'
import { boxBreakdown, boxList, calculateBoxes } from '@shared/box'
import { fillCrowd, voteLines } from '@shared/crowd'
import { contractRef, contractParty } from '@shared/contract'
import { applyMarkerBackfill } from '@shared/markerResolve'
import { newRunId } from '@shared/run'
import { estimatePayout } from '@shared/payout'
import { DEFAULT_SHIP, SHIPS, type Ship } from '@shared/ships'
import { isRosterShip } from '@shared/uexMap'
import { withModules } from '@shared/shipModules'
import { isSystemDestination } from '@shared/contract'
import { resolveLogLocation } from '@shared/logLocation'
import { gamePlace, gameShip } from '@shared/gameMatch'
import { commodityName } from '@shared/commodity'
import { gridCapacity, gridsFor, loadableGrids, offGridFor, pinShipMarkup, setGridFaces, shipMarkup, type CargoGrid } from '@shared/cargoGrids'
import { activeContracts, destinationsInOrder, toHistoryEntry } from './manifest'
import { mergeOrder, reseat, type RoutePlan } from './route'
import type { RouteArgs, WorkerAsk } from './routeWorker'
import RouteWorker from './routeWorker?worker'
import { reconcileLayout } from './layout'
import type { MergeAsk, MergePick, MergeProbe } from './merge'
import { fromWire, type GridPlan, type GridPlanInput } from './gridPlan'
import type { LoadingStep } from './loading'
import type { PackBox } from '@shared/packer'

// fallback before first uex sync
const ROSTER_SHIPS = withModules(SHIPS.filter((s) => isRosterShip(s.name)))

export type ViewId = 'manifest' | 'contracts' | 'grid' | 'history' | 'settings'

export interface ManualObjectiveInput {
  commodity: string
  scuAmount: number
  destination: string
  /** empty = use contract pickup */
  pickups?: string[]
}

export interface ManualContractInput {
  title: string
  rank: string
  haulType: string
  pickup: string
  reward: number
  maxBoxSize: number
  objectives: ManualObjectiveInput[]
}

const DEFAULT_SETTINGS: AppSettings = {
  gameLogPath: '',
  gameChannel: 'LIVE',
  activeShip: DEFAULT_SHIP,
  installedModules: {},
  spaceDeliveryPiles: false,
  ocrCaptureDelay: 3,
  ocrLowMemory: false,
  readMessages: [],
  ocrAutoCapture: false,
  ocrCaptureTarget: 'window',
  ocrEngine: 'cargocr',
  ocrDisplayId: '',
  ocrCrop: { x: 0.32, y: 0.2, w: 0.36, h: 0.6 },
  ocrHotkey: 'CommandOrControl+Shift+C',
  contractsDataPath: '',
  contributeTrainingData: false,
  telemetryClientId: '',
  crewName: '',
  gameFeedPassphrase: '',
  shipAutoDetect: true,
  shareUsageStats: true,
  alwaysOnTop: false,
  theme: 'dark',
  uiZoom: 1.1,
  overlayOpacity: 0.85,
  overlayScale: 1,
  overlayCorner: 'tr',
  overlayClickThrough: false,
  autoCheckUpdates: true,
  // avoids a welcome-screen flash
  onboarded: true
}

let uidCounter = 0
function uid(prefix: string): string {
  uidCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`
}

const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32]
function snapMaxBox(n: number): number {
  const fit = BOX_SIZES.filter((s) => s <= n)
  return fit.length ? fit[fit.length - 1] : 1
}

function makeObjective(input: ManualObjectiveInput, maxBoxSize: number): DeliveryObjective {
  const pickups = input.pickups?.map((p) => p.trim()).filter(Boolean)
  return {
    id: uid('obj'),
    commodity: input.commodity.trim(),
    scuAmount: input.scuAmount,
    destination: input.destination.trim(),
    pickups: pickups && pickups.length ? pickups : undefined,
    boxes: calculateBoxes(input.scuAmount, maxBoxSize),
    delivered: false
  }
}

function contractNeedsOcr(c: HaulingContract): boolean {
  const pickupUnknown = !c.pickup && (!c.objectives.length || c.objectives.some((o) => !o.pickups?.length))
  return !c.boxSizeConfirmed || pickupUnknown || c.objectives.some((o) => isSystemDestination(o.destination))
}

// commodity-level override wins over the contract-wide size
function objectiveBoxSize(c: HaulingContract, commodity: string): number {
  return c.commodityBoxSizes?.[commodity.trim().toLowerCase()] ?? c.maxBoxSize
}

function makeLogContract(e: ContractAcceptedEvent, refIndex: number): HaulingContract {
  return {
    id: e.missionId,
    title: e.title,
    rank: e.rank,
    haulType: '',
    pickup: '',
    reward: 0,
    // 16 default, fixed via ocr/manual
    maxBoxSize: e.maxBoxSize ?? 16,
    boxSizeConfirmed: e.maxBoxSize != null || e.commodityBoxSizes != null,
    acceptedAt: e.acceptedAt,
    status: 'active',
    objectives: [],
    dataSource: 'log',
    ref: contractRef(refIndex),
    blueprint: e.blueprint,
    blueprints: e.blueprints,
    reputation: e.reputation,
    generator: e.generator || undefined,
    contractName: e.contractName || undefined,
    commodityBoxSizes: e.commodityBoxSizes,
    markerDropoffs: e.markerDropoffs,
    markerPickups: e.markerPickups,
    gameVersion: e.gameVersion
  }
}

function voteBoxes(c: HaulingContract, status: HistoryStatus): void {
  if (!c.gameVersion || !c.contractName) return
  const lines = voteLines(c)
  if (lines.length) window.supercargo.crowdVote({ game: c.gameVersion, contract: c.contractName, missionId: c.id, status, lines })
}

// 4.10 fixed the spawn bug, undo the collapse
function uncollapsePickups(c: HaulingContract): HaulingContract {
  type Collapsed = DeliveryObjective & { originalPickups?: string[] }
  if (!c.objectives.some((o) => (o as Collapsed).originalPickups)) return c
  return {
    ...c,
    objectives: c.objectives.map((o) => {
      const { originalPickups, ...rest } = o as Collapsed
      return originalPickups ? { ...rest, pickups: originalPickups } : o
    })
  }
}

interface StoreState {
  ready: boolean
  view: ViewId
  groupBy: 'destination' | 'contract'
  showBoxMath: boolean
  settings: AppSettings
  watcher: WatcherStatus
  /** live, this PC only: never persisted, mirrored or sent to crew */
  game: GameState
  gameStart: string
  runId: string
  contracts: HaulingContract[]
  order: string[]
  /** empty = use the suggestion */
  stopOrder: string[]
  /** empty = solver picks start */
  startLocation: string
  /** where the last pickup/turn-in happened; the router plans from here */
  currentLocation: string
  /** null = live plan */
  layout: CargoLayout | null
  route: RoutePlan | null
  /** inputs the route answered */
  routeSig: string
  /** manual drag sets false */
  isRouteAuto: boolean
  /** boxes overloaded off-grid this run, keyed by objectiveId#slot */
  looseBoxes: string[]
  /** where each off-grid box sits in the virtual pane, keyed by objectiveId#slot */
  looseSpots: Record<string, ManualPlacement>
  /** pickupKey each box went loose at, so a rewind past that step un-stashes it, keyed by objectiveId#slot */
  looseAt: Record<string, string>
  /** objectiveIds the user pushed to a later trip ("come back for it") */
  deferredObjectives: string[]
  /** objectiveIds grabbed early at a node's first visit to skip the return */
  grabbedObjectives: string[]
  /** merged pickups, objectiveId@nodeKey to the visit they load at */
  visitPins: Record<string, number>
  /** route was auto before the first merge */
  autoBeforeMerge: boolean
  /** parked Stor-All crates, keyed by ship */
  storAlls: Record<string, StorAllCrate[]>
  /** missionIds dismissed by the user, kept so scan-session won't re-import them */
  dismissedMissions: string[]
  /** contracts a session scan found but that aren't reviewed into the list yet */
  scanQueue: ScannedContract[]
  scanReviewOpen: boolean
  crew: CrewState
  /** what a member draws, hand-moves included */
  leaderPlan: GridPlan | null
  /** epoch ms, for the stale warning */
  crewSeenAt: number
  history: HistoryEntry[]
  appVersion: string
  update: UpdateState | null

  // bundled snapshot, replaced by uex sync
  ships: Ship[]
  shipsSyncedAt: string
  locations: Location[]
  locationsSyncedAt: string
  commodities: Commodity[]
  gridFacesSyncedAt: string
  /** bumps to re-derive grid faces */
  gridFacesRev: number

  ocrStatus: 'idle' | 'capturing' | 'recognizing'
  ocrResult: OcrResult | null
  /** capture is holding for a shared contract's screen */
  ocrWait: OcrWaitState | null
  ocrEngine: OcrEngineInfo | null

  // overlays
  captureOpen: boolean
  /** capture adds to this contract */
  captureTargetId: string | null
  compactOpen: boolean
  /** transient toast, e.g. a new contract folded into the route */
  notice: string | null

  // survives leaving the grid page
  loadingActive: boolean
  /** boxes aboard, locked where they were loaded; keyed by objectiveId#slot */
  loadedPins: Record<string, LoadedPin>
  loadingIdx: number
  /** frozen so turn-ins keep steps */
  loadingSteps: LoadingStep[] | null
  /** frozen so turn-ins don't repack */
  loadingBoxes: PackBox[] | null

  init: () => Promise<void>

  setView: (view: ViewId) => void
  setLoadingActive: (v: boolean | ((p: boolean) => boolean)) => void
  /** leave loading mode and wipe the whole walk (pins, index, frozen steps/boxes, decisions) */
  exitLoading: () => void
  setLoadingIdx: (v: number | ((p: number) => number)) => void
  setLoadingSteps: (v: LoadingStep[] | null | ((p: LoadingStep[] | null) => LoadingStep[] | null)) => void
  setLoadingBoxes: (v: PackBox[] | null | ((p: PackBox[] | null) => PackBox[] | null)) => void
  setGroupBy: (g: 'destination' | 'contract') => void
  toggleBoxMath: () => void
  openCapture: (targetId?: string) => void
  startCrew: () => Promise<void>
  joinCrew: (code: string) => Promise<void>
  /** leader ends it for everyone, member just walks out */
  leaveCrew: () => Promise<void>
  rescanContract: (id: string) => void
  closeCapture: () => void
  openCompact: () => void
  closeCompact: () => void

  updateSettings: (patch: Partial<AppSettings>) => Promise<void>

  // manifest mutations
  addManualContract: (input: ManualContractInput) => void
  addObjectivesToContract: (
    contractId: string,
    objectives: ManualObjectiveInput[],
    maxBoxSize: number
  ) => void
  removeContract: (id: string) => void
  completeContract: (id: string) => void
  abandonContract: (id: string) => void
  fileCompleted: (id: string) => void
  setContractStatus: (id: string, status: HaulingContract['status']) => void
  resetRouteToAuto: () => void
  /** re-plan, same stop order */
  replan: () => void
  /** the walk went back to this stop */
  setCurrentLocation: (nodeKey: string) => void
  toggleObjectiveDelivered: (contractId: string, objectiveId: string) => void
  lockLayout: (boxes: FrozenBox[]) => void
  unlockLayout: () => void
  turnInDestination: (
    entries: Array<{ contractId: string; objectiveId: string; deliveredScu: number }>
  ) => void
  /** undo a soft turn-in */
  unmarkTurnIn: (objectiveIds: string[]) => void
  setPickedUp: (contractId: string, objectiveId: string, pickupKey: string, picked: boolean) => void
  clearAllPickedUp: () => void
  setSharerLeft: (id: string, v: boolean) => void
  resetRoute: () => void
  dismissNotice: () => void
  notify: (text: string) => void
  setObjectiveScu: (contractId: string, objectiveId: string, scuAmount: number) => void
  /** override the box breakdown the game actually gave you; sums to the new scu */
  setObjectiveBoxes: (contractId: string, objectiveId: string, boxes: BoxAllocation[]) => void
  /** maxBoxSize change re-boxes everything */
  editContract: (
    id: string,
    patch: { title?: string; pickup?: string; rank?: string; reward?: number; maxBoxSize?: number; contractor?: string }
  ) => void
  editObjective: (
    contractId: string,
    objectiveId: string,
    patch: { commodity?: string; destination?: string; pickups?: string[] }
  ) => void
  deleteObjective: (contractId: string, objectiveId: string) => void
  /** null = back to uncounted */
  setPickupScu: (contractId: string, objectiveId: string, index: number, scu: number | null) => void
  setObjectiveDeliveredScu: (contractId: string, objectiveId: string, deliveredScu: number) => void
  setContractReward: (contractId: string, reward: number) => void
  setObjectivesDelivered: (
    refs: Array<{ contractId: string; objectiveId: string }>,
    delivered: boolean
  ) => void
  /** route step indices; moves the whole card */
  reorderStops: (from: number[], to: number[]) => void
  /** pin pickups to step `at`'s visit of nodeKey */
  mergePickups: (nodeKey: string, at: number, objectiveIds: string[]) => void
  /** what a merge would do to the grid and the route */
  probeMerge: (nodeKey: string, at: number, ids: string[], anchors: string[]) => Promise<MergeProbe | null>
  /** the whole merge if clean, else what seats */
  planMerge: (nodeKey: string, at: number, ids: string[], anchors: string[]) => Promise<MergePick | null>
  splitPickups: (keys: string[]) => void
  setStartLocation: (loc: string) => void
  pickShip: (name: string) => void
  setShipAutoDetect: (on: boolean) => void
  setBoxLoose: (key: string, loose: boolean, at?: string) => void
  setLooseSpot: (key: string, placement: ManualPlacement) => void
  addStorAll: (crate: StorAllCrate) => void
  moveStorAll: (id: string, crate: StorAllCrate) => void
  removeStorAll: (id: string) => void
  /** lock freshly loaded boxes at the spot the plan gave them */
  addLoadedPins: (pins: Record<string, LoadedPin>) => void
  clearLoadedPin: (key: string) => void
  /** push an objective to a later trip, or bring it back */
  setObjectiveDeferred: (objectiveId: string, deferred: boolean) => void
  setObjectiveGrabbed: (objectiveId: string, grabbed: boolean) => void
  /** forget every mid-walk decision: come-back deferrals and off-grid stashes */
  resetWalkDecisions: () => void
  startNewRun: () => void

  // history
  updateHistoryReward: (id: string, reward: number) => void
  clearHistory: () => void
  deleteRun: (runId: string) => void

  checkForUpdates: () => Promise<void>

  /** pull active contracts from the log into the review queue; returns queued count */
  scanSession: () => Promise<number>
  openScanReview: () => void
  closeScanReview: () => void
  /** commit a scanned mission to the manifest as-is with the chosen box size */
  addScanItem: (missionId: string, maxBoxSize: number) => void
  /** commit a scanned mission then open OCR capture to fill its details */
  scanItemDetails: (missionId: string) => void
  /** drop from the queue for now; a later scan will re-offer it */
  skipScanItem: (missionId: string) => void
  /** drop it and remember not to re-import it */
  dismissScanItem: (missionId: string) => void

  runOcr: () => Promise<void>
  clearOcr: () => void
  refreshOcrEngine: () => Promise<void>
}

function leaderShip(own: AppSettings, shown: AppSettings): AppSettings {
  return { ...own, activeShip: shown.activeShip, installedModules: shown.installedModules, spaceDeliveryPiles: shown.spaceDeliveryPiles }
}

function nextOrder(contracts: HaulingContract[], prevOrder: string[]): string[] {
  return destinationsInOrder(contracts, prevOrder)
}

// guards re-binding on repeat init
let listenersBound = false
// unsubscribes, for HMR teardown
let listenerSubs: Array<() => void> = []
const track = (u: () => void): void => {
  listenerSubs.push(u)
}
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    listenerSubs.forEach((u) => u())
    listenerSubs = []
    listenersBound = false
  })
  // hot-swap strands the components
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}

// member's own run, parked during a crew
const NO_CREW: CrewState = { role: null, code: '', connected: false, lastAt: 0, members: [] }

// the only actions a crew member keeps
const MEMBER_OK = new Set([
  'init',
  'setView',
  'setLoadingIdx',
  'setGroupBy',
  'toggleBoxMath',
  'openCompact',
  'closeCompact',
  'closeCapture',
  'dismissNotice',
  'startCrew',
  'joinCrew',
  'leaveCrew',
  'updateSettings',
  'checkForUpdates',
  'clearOcr',
  'refreshOcrEngine',
  // their own history, not the crew's run
  'updateHistoryReward',
  'clearHistory',
  'deleteRun'
])

function crewLock(actions: StoreState, get: () => StoreState): StoreState {
  const out: Record<string, unknown> = { ...actions }
  for (const [k, v] of Object.entries(actions)) {
    if (typeof v !== 'function' || MEMBER_OK.has(k)) continue
    const fn = v as (...args: unknown[]) => unknown
    out[k] = (...args: unknown[]) => (get().crew.role === 'member' ? undefined : fn(...args))
  }
  return out as unknown as StoreState
}

// steps, ticks and turn-ins aren't plan changes
function planSig(doc: ManifestDoc): string {
  const objectives = doc.contracts.flatMap((c) =>
    c.objectives.map((o) => [o.id, o.scuAmount, o.destination, o.boxes, o.pickups, o.pickupScu])
  )
  const steps = (doc.loadingSteps ?? []).map((s) => [
    s.nodeKey,
    s.trip,
    s.kind,
    s.boundFor,
    s.lines.map((l) => [l.objectiveId, l.scu, l.breakdown])
  ])
  const boxes = (doc.loadingBoxes ?? []).map((b) => [b.id, b.size])
  return JSON.stringify([doc.order, doc.stopOrder, objectives, steps, boxes, doc.loose, doc.looseSpots, doc.deferred, doc.grabbed, doc.pins, doc.storAlls])
}

// only a sideways shift is a hand move
function pinsMoved(prev: Record<string, LoadedPin>, next: Record<string, LoadedPin>): boolean {
  return Object.entries(next).some(([key, p]) => {
    const q = prev[key]
    return !!q && (q.gridId !== p.gridId || q.x !== p.x || q.z !== p.z || !!q.rotated !== !!p.rotated)
  })
}

let crewPlan = ''
let crewPins: Record<string, LoadedPin> = {}
let leaderIdx: number | null = null
// 0.9 leaders send no route, members solve their own
let leaderRoute = false

let preCrew: { doc: ManifestDoc; loadingActive: boolean; loadingIdx: number; settings: AppSettings } | null = null

export const useStore = create<StoreState>((set, get, api) => {
  let facesSeen = ''
  // markup for the ship mid-load waits until the load ends
  let heldFaces: ShipMarkup[] | null = null
  const applyFaces = (faces: ShipMarkup[], syncedAt: string): void => {
    const st = get()
    heldFaces = setGridFaces(faces, st.loadingActive ? st.settings.activeShip : undefined) ? faces : null
    set((p) => ({ gridFacesSyncedAt: syncedAt, gridFacesRev: p.gridFacesRev + 1 }))
    scheduleReroute(get().stopOrder)
    pushCrew()
  }
  api.subscribe((s, prev) => {
    if (heldFaces && (!s.loadingActive || s.settings.activeShip !== prev.settings.activeShip))
      applyFaces(heldFaces, s.gridFacesSyncedAt)
  })
  const askedFor = new Set<string>()

  const persist = (): void => {
    // main owns the file
    if (isCompactWindow) return
    // never save the leader's run as theirs
    if (get().crew.role === 'member') return
    void window.supercargo.saveManifest(manifestDoc())
    pushCrew()
  }

  // a step forward writes several times, send once
  let crewTimer: ReturnType<typeof setTimeout> | null = null
  let crewCache: { key: unknown[]; plan: Promise<CrewPlan | undefined> } | null = null
  const planForCrew = (s: StoreState): Promise<CrewPlan | undefined> => {
    const ship = s.settings.activeShip
    const installed = s.settings.installedModules[ship] ?? []
    const key = [
      s.contracts, s.order, s.route, s.loadingSteps, s.loadingBoxes, s.deferredObjectives, s.grabbedObjectives,
      s.looseBoxes, s.loadedPins, s.storAlls, ship, installed.join(), s.gridFacesRev, s.settings.spaceDeliveryPiles
    ]
    // step moves alone don't change it
    if (crewCache?.key.every((v, i) => v === key[i])) return crewCache.plan
    const grid: GridPlanInput = {
      contracts: s.contracts,
      order: s.order,
      route: s.route,
      frozenSteps: s.loadingSteps,
      frozenBoxes: s.loadingBoxes,
      deferred: s.deferredObjectives,
      grabbed: s.grabbedObjectives,
      loose: s.looseBoxes,
      loadedPins: s.loadedPins,
      grids: gridsFor(ship, installed),
      crates: s.storAlls[ship] ?? [],
      gap: s.settings.spaceDeliveryPiles
    }
    const plan = askWorker<CrewPlan>((id) => ({ id, grid })).catch((e) => {
      console.error('[crew] plan failed:', e instanceof Error ? e.message : e)
      crewCache = null
      return undefined
    })
    crewCache = { key, plan }
    return plan
  }
  const pushCrew = (): void => {
    if (get().crew.role !== 'leader') return
    if (crewTimer) clearTimeout(crewTimer)
    crewTimer = setTimeout(() => {
      crewTimer = null
      const cur = get()
      const ship = cur.settings.activeShip
      // members never solve; sig and game start stay here
      const { routeSig: _sig, gameStart: _at, ...doc } = manifestDoc()
      // boxes already carry the answers, every byte here is egress
      const manifest = { ...doc, contracts: doc.contracts.map(({ crowdBoxes: _c, ...c }) => c) }
      const snap = {
        leader: cur.settings.crewName || 'Leader',
        ship,
        installedModules: cur.settings.installedModules[ship] ?? [],
        manifest,
        boxes: [],
        gap: cur.settings.spaceDeliveryPiles,
        markup: shipMarkup(ship),
        loadingIdx: cur.loadingActive ? cur.loadingIdx : null,
        appVersion: cur.appVersion,
        gridFacesHash: cur.gridFacesSyncedAt
      }
      // worker answers in order, so revs stay in order
      void planForCrew(cur).then(async (full) => {
        if (get().crew.role !== 'leader') return
        // only the half the grid shows right now
        const plan = full && (cur.loadingActive ? (full.pack ? { ...full, plan: [] } : full) : { ...full, pack: null })
        const ok = await window.supercargo.publishCrew({ ...snap, plan })
        set((p) => ({ crew: { ...p.crew, connected: ok, lastAt: ok ? Date.now() : p.crew.lastAt } }))
      })
    }, 400)
  }

  // overlay has no crew link of its own
  const mirrorOverlay = (member: boolean): void => {
    if (isCompactWindow) return
    const st = get()
    const ship = st.settings.activeShip
    window.supercargo.mirrorCrew({ doc: manifestDoc(), ship, installedModules: st.settings.installedModules[ship] ?? [], member, bound: member && leaderRoute })
    window.supercargo.setLoadingState({ active: st.loadingActive, idx: st.loadingIdx })
  }

  const applyDoc = (doc: ManifestDoc): void => {
    set({
      runId: doc.runId,
      contracts: doc.contracts,
      order: doc.order,
      stopOrder: doc.stopOrder ?? [],
      startLocation: doc.startLocation ?? '',
      gameStart: doc.gameStart ?? '',
      currentLocation: doc.currentLocation ?? '',
      isRouteAuto: doc.isRouteAuto ?? true,
      looseBoxes: doc.loose ?? [],
      looseSpots: doc.looseSpots ?? {},
      looseAt: doc.looseAt ?? {},
      deferredObjectives: doc.deferred ?? [],
      grabbedObjectives: doc.grabbed ?? [],
      visitPins: doc.pins ?? {},
      autoBeforeMerge: doc.pinsAuto ?? false,
      storAlls: doc.storAlls ?? {},
      dismissedMissions: doc.dismissed ?? [],
      loadedPins: doc.loadedPins ?? {},
      loadingSteps: doc.loadingSteps ?? null,
      loadingBoxes: doc.loadingBoxes ?? null,
      layout: doc.layout ?? null,
      ...(doc.route ? { route: doc.route, routeSig: doc.routeSig ?? '' } : {})
    })
  }

  const manifestDoc = (): ManifestDoc => {
    const { runId, contracts, order, stopOrder, layout, startLocation, gameStart, currentLocation, isRouteAuto, loadedPins, loadingActive, loadingIdx, loadingSteps, loadingBoxes, looseBoxes, looseSpots, looseAt, deferredObjectives, grabbedObjectives, visitPins, autoBeforeMerge, dismissedMissions, storAlls, route, routeSig } = get()
    return { runId, contracts, order, stopOrder, layout: layout ?? undefined, startLocation, gameStart, currentLocation, isRouteAuto, loadedPins, loadingActive, loadingIdx, loadingSteps, loadingBoxes, loose: looseBoxes, looseSpots, looseAt, deferred: deferredObjectives, grabbed: grabbedObjectives, pins: visitPins, pinsAuto: autoBeforeMerge, dismissed: dismissedMissions, storAlls, route: route ?? undefined, routeSig }
  }

  const holdGrids = (): CargoGrid[] => {
    const { settings } = get()
    return gridsFor(settings.activeShip, settings.installedModules[settings.activeShip] ?? [])
  }

  const commit = (next: HaulingContract[], order?: string[]): void => {
    if (get().crew.role === 'member') return
    // rebuilt lines get the crowd answer back
    const pinned = new Set(Object.keys(get().loadedPins).map((k) => k.split('#')[0]))
    const contracts = next.map((c) => fillCrowd(c, pinned))
    const nextOrd = nextOrder(contracts, order ?? get().order)
    // sync locked layout, no re-flow
    let layout = get().layout
    if (!contracts.length) layout = null
    else if (layout?.locked) layout = reconcileLayout(contracts, layout, holdGrids())
    set({ contracts, order: nextOrd, layout })
    // empty manifest ends the walk, else stale stops linger on the grid + overlay
    if (!contracts.length && get().loadingSteps) {
      set({ loadingActive: false, loadingSteps: null, loadingBoxes: null, loadingIdx: 0, loadedPins: {} })
    }
    persist()
  }

  // only main owns route ordering
  const isCompactWindow =
    typeof window !== 'undefined' && window.location.hash.replace('#', '') === 'compact'

  // once per contract; main caches each type for hours
  const askCrowd = (c: HaulingContract): void => {
    if (isCompactWindow || !c.gameVersion || !c.contractName || c.crowdBoxes) return
    void window.supercargo.crowdBoxes(c.gameVersion, c.contractName).then((answers) => {
      const s = get()
      if (!Object.keys(answers).length || s.crew.role === 'member' || !s.contracts.some((x) => x.id === c.id)) return
      commit(s.contracts.map((x) => (x.id === c.id ? { ...x, crowdBoxes: answers } : x)))
      scheduleReroute(get().stopOrder)
    })
  }

  // cargoless escorts never replace the hauler
  const applyGame = (): void => {
    const s = get()
    if (isCompactWindow || s.crew.role === 'member') return
    if (s.settings.shipAutoDetect) {
      const ship = gameShip(s.game, s.ships)
      if (ship && ship !== s.settings.activeShip) void s.updateSettings({ activeShip: ship })
    }
    const moved = s.loadingActive || Object.keys(s.visitPins).length > 0 || s.contracts.some((c) => c.objectives.some((o) => o.pickedUpAt?.length))
    if (moved) return
    const at = s.game.feed === 'off' ? '' : gamePlace(s.game, s.locations)
    if (at === null || at === s.gameStart) return
    set({ gameStart: at })
    persist()
    if (!s.startLocation) scheduleReroute()
  }

  let rerouteTimer: ReturnType<typeof setTimeout> | null = null
  let forceNext = false
  // stop baseline from before it joined (objectives arrive later)
  let notifyAdd: { id: string; baseStops: number } | null = null
  const announce = (id: string): void => {
    notifyAdd = { id, baseStops: get().route?.stopKeys.length ?? 0 }
  }
  const noticeFor = (c: HaulingContract): { pickups: number; deliveries: number } => ({
    pickups: new Set(c.objectives.flatMap((o) => (o.pickups?.length ? o.pickups : [c.pickup]))).size,
    deliveries: new Set(c.objectives.map((o) => o.destination)).size
  })
  // aboard cargo: plan its delivery, never re-pickup
  const aboardNow = (active: HaulingContract[]): Set<string> => {
    const aboard = new Set<string>()
    for (const c of active)
      for (const o of c.objectives)
        if ((o.pickedUpAt?.length ?? 0) > 0 && !o.delivered && o.turnedInScu === undefined) aboard.add(o.id)
    return aboard
  }
  const startOf = (s: StoreState): string => s.startLocation || s.gameStart
  const routeArgs = (s: StoreState, stops: string[] | undefined, pins: Record<string, number>): RouteArgs => {
    const { contracts, locations, settings, currentLocation, deferredObjectives, grabbedObjectives, looseBoxes, looseAt, storAlls } = s
    const installed = settings.installedModules[settings.activeShip] ?? []
    const crates = storAlls[settings.activeShip]
    const active = contracts.filter((c) => !c.pendingOcr)
    const aboard = aboardNow(active)
    return [
      active,
      locations,
      gridCapacity(settings.activeShip, installed),
      startOf(s),
      loadableGrids(settings.activeShip, installed),
      stops,
      deferredObjectives,
      aboard.size ? aboard : undefined,
      currentLocation || undefined,
      crates?.length ? fixtureMap(crates) : undefined,
      grabbedObjectives.length ? new Set(grabbedObjectives) : undefined,
      looseBoxes.length ? new Map(looseBoxes.map((k) => [k, looseAt[k] ?? ''])) : undefined,
      Object.keys(pins).length ? new Map(Object.entries(pins)) : undefined,
      settings.spaceDeliveryPiles ? 1 : 0
    ]
  }
  const routeKeys = new WeakMap<RoutePlan, number>()
  let routeKeyN = 0
  const mergeAsk = (nodeKey: string, at: number, anchors: string[]): MergeAsk | null => {
    const s = get()
    if (!s.route) return null
    let routeKey = routeKeys.get(s.route)
    if (routeKey === undefined) routeKeys.set(s.route, (routeKey = ++routeKeyN))
    const ship = s.settings.activeShip
    const crates = s.storAlls[ship]
    const pad = offGridFor(ship)
    const scuOf = new Map<string, number>()
    for (const c of s.contracts) for (const o of c.objectives) boxList(o.boxes).forEach((z, i) => scuOf.set(`${o.id}#${i}`, z))
    const stashed = s.looseBoxes.reduce((a, k) => a + (scuOf.get(k) ?? 0), 0)
    return {
      route: s.route,
      routeKey,
      stopOrder: s.stopOrder,
      pins: s.visitPins,
      nodeKey,
      at,
      anchors,
      args: routeArgs(s, s.stopOrder, s.visitPins),
      fit: {
        contracts: s.contracts,
        order: s.order,
        grids: holdGrids(),
        opts: {
          loose: s.looseBoxes,
          fixtures: crates?.length ? fixtureMap(crates) : undefined,
          gap: s.settings.spaceDeliveryPiles ? 1 : 0,
          aboard: aboardNow(s.contracts.filter((c) => !c.pendingOcr))
        }
      },
      stash: pad ? Math.max(0, pad.w * pad.l * pad.h - stashed) : 0
    }
  }
  const mergeEdit = (nodeKey: string, at: number, objectiveIds: string[]): ReturnType<typeof mergeOrder> => {
    const { route, stopOrder, visitPins } = get()
    return route ? mergeOrder(route, stopOrder, visitPins, nodeKey, at, objectiveIds) : null
  }
  // solves and merge checks stay off the ui thread
  let routeWorker: Worker | null = null
  let routeSeq = 0
  let askSeq = 0
  const askWorker = <T>(make: (id: number) => WorkerAsk): Promise<T> =>
    new Promise((resolve, reject) => {
      let worker: Worker
      try {
        worker = routeWorker ??= new RouteWorker()
      } catch (e) {
        return reject(e)
      }
      const id = ++askSeq
      const done = (): void => {
        worker.removeEventListener('message', onMessage)
        worker.removeEventListener('error', onError)
      }
      const onMessage = (e: MessageEvent<{ id: number; result?: T; error?: string }>): void => {
        if (e.data.id !== id) return
        done()
        if (e.data.error !== undefined) reject(new Error(e.data.error))
        else resolve(e.data.result as T)
      }
      // a worker that never loads only says so here
      const onError = (e: ErrorEvent): void => {
        done()
        if (routeWorker === worker) routeWorker = null
        reject(new Error(e.message || 'route worker failed to load'))
      }
      worker.addEventListener('message', onMessage)
      worker.addEventListener('error', onError)
      worker.postMessage(make(id))
    })
  const routeInputs = (s: StoreState): unknown[] => [
    s.contracts, s.locations, s.settings.activeShip, (s.settings.installedModules[s.settings.activeShip] ?? []).join(),
    startOf(s), s.currentLocation, s.isRouteAuto, s.stopOrder, s.visitPins, s.deferredObjectives,
    s.grabbedObjectives, s.looseBoxes, s.looseAt, s.storAlls
  ]
  // ticks, turn-ins, position, stashes and data syncs leave the route alone
  const routeSig = (s: StoreState): string => {
    const ship = s.settings.activeShip
    const installed = s.settings.installedModules[ship] ?? []
    const contracts = s.contracts.map((c) => [
      c.id, c.status, c.pickup, !!c.pendingOcr,
      c.objectives.map((o) => [o.id, o.scuAmount, o.destination, o.boxes, o.pickups, o.pickupScu, !!o.delivered])
    ])
    return JSON.stringify([
      s.appVersion, ship, installed, loadableGrids(ship, installed), s.storAlls[ship] ?? [], startOf(s),
      s.isRouteAuto, s.isRouteAuto ? [] : s.stopOrder, s.visitPins, s.deferredObjectives, s.grabbedObjectives, contracts
    ])
  }
  const doReroute = async (seed?: string[], force = false): Promise<void> => {
    const asked = get()
    // members show the leader's route
    if (asked.crew.role === 'member' && leaderRoute) return
    const sig = routeSig(asked)
    // gate before the bump, or a data sync cancels a forced solve in flight
    if (!force && asked.route && asked.routeSig === sig) return
    const id = ++routeSeq
    const { contracts, isRouteAuto, stopOrder, visitPins } = asked
    let plan: RoutePlan | null
    try {
      // seed (restore) pins order; else manual keeps, auto re-solves
      const args = routeArgs(asked, seed !== undefined ? seed : isRouteAuto ? undefined : stopOrder, visitPins)
      plan = await askWorker<RoutePlan | null>((ask) => ({ id: ask, args }))
    } catch (e) {
      console.error('[route] solve failed:', e instanceof Error ? e.message : e)
      return
    }
    // a newer or queued solve wins
    if (id !== routeSeq || rerouteTimer) {
      if (force && rerouteTimer) forceNext = true
      return
    }
    // inputs moved mid-solve; a stale order would clobber them
    const was = routeInputs(asked)
    if (routeInputs(get()).some((v, i) => v !== was[i])) return doReroute(seed === undefined ? undefined : get().stopOrder, force)
    set({ route: plan, routeSig: sig })
    if (notifyAdd && !isCompactWindow) {
      const c = contracts.find((x) => x.id === notifyAdd!.id)
      // objectives arrive after the accept; wait, don't announce 0/0
      if (!c) {
        notifyAdd = null
      } else if (c.objectives.length) {
        const { pickups, deliveries } = noticeFor(c)
        const added = Math.max(0, (plan?.stopKeys.length ?? 0) - notifyAdd.baseStops)
        notifyAdd = null
        const plur = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
        set({ notice: `New contract: ${plur(pickups, 'pickup')}, ${plur(deliveries, 'delivery', 'deliveries')}, ${plur(added, 'stop')} added to your route.` })
      }
    }
    // compact only displays the route
    if (!plan || isCompactWindow) return
    const cur = get()
    const patch: Partial<StoreState> = {}
    const order = nextOrder(cur.contracts, plan.destOrder)
    if (order.length !== cur.order.length || order.some((d, i) => d !== cur.order[i])) patch.order = order
    // auto adopts distinct stops, the walker places return visits
    const keys = [...new Set(plan.stopKeys)]
    if (isRouteAuto && (keys.length !== cur.stopOrder.length || keys.some((k, i) => k !== cur.stopOrder[i])))
      patch.stopOrder = keys
    if (Object.keys(patch).length) set(patch)
    persist()
  }
  const scheduleReroute = (seed?: string[], force = false): void => {
    if (rerouteTimer) clearTimeout(rerouteTimer)
    forceNext ||= force
    rerouteTimer = setTimeout(() => {
      rerouteTimer = null
      const f = forceNext
      forceNext = false
      void doReroute(seed, f)
    }, 250)
  }

  // share events that beat the accept wait here for the contract
  const pendingShare = new Map<string, ShareEvent[]>()
  const applyShare = (c: HaulingContract, e: ShareEvent): HaulingContract => {
    // a fresh share push means the sharer is (back) on it
    if (e.kind === 'shared') {
      return c.sharedWithMe && !c.sharerLeft ? c : { ...c, sharedWithMe: true, sharerLeft: undefined }
    }
    let out = c
    // someone ELSE left a contract shared to us: the mission survives, the split doesn't
    if (e.kind === 'left' && e.isLocal === false && c.sharedWithMe && !c.sharerLeft) {
      out = { ...out, sharerLeft: true }
    }
    const ids = new Set(out.sharedWith ?? [])
    const before = ids.size
    if (e.kind === 'joined') ids.add(e.actorId)
    else ids.delete(e.actorId)
    if (ids.size !== before) {
      const next = [...ids]
      out = { ...out, sharedWith: next.length ? next : undefined }
    }
    return out
  }
  const onShare = (e: ShareEvent): void => {
    const contracts = get().contracts
    const idx = contracts.findIndex((c) => c.id === e.missionId)
    if (idx < 0) {
      pendingShare.set(e.missionId, [...(pendingShare.get(e.missionId) ?? []), e])
      return
    }
    const updated = applyShare(contracts[idx], e)
    if (updated !== contracts[idx]) commit(contracts.map((c, i) => (i === idx ? updated : c)))
  }
  const drainShare = (missionId: string): void => {
    const events = pendingShare.get(missionId)
    if (!events?.length) return
    pendingShare.delete(missionId)
    const contracts = get().contracts
    const idx = contracts.findIndex((c) => c.id === missionId)
    if (idx < 0) return
    let c = contracts[idx]
    for (const e of events) c = applyShare(c, e)
    if (c !== contracts[idx]) commit(contracts.map((x, i) => (i === idx ? c : x)))
  }

  const persistHistory = (entries: HistoryEntry[]): void => {
    void window.supercargo.saveHistory({ entries })
  }

  // bake soft turn-ins into delivery
  const finalizeDelivery = (contract: HaulingContract): HaulingContract => ({
    ...contract,
    objectives: contract.objectives.map((o) =>
      o.turnedInScu !== undefined
        ? { ...o, delivered: true, deliveredScu: o.turnedInScu }
        : { ...o, delivered: true }
    )
  })

  // newest first, deduped by id
  const archive = (contract: HaulingContract, status: HistoryStatus): void => {
    voteBoxes(contract, status)
    // abandons stay out of history: rerolling contracts for a better offer is normal play
    if (status === 'abandoned') return
    const s = get()
    const entry = toHistoryEntry(contract, status, s.runId, new Date().toISOString())
    // snapshot inputs for replay
    entry.replay = {
      ship: s.settings.activeShip,
      installedModules: s.settings.installedModules[s.settings.activeShip] ?? [],
      startLocation: s.startLocation,
      order: s.order,
      stopOrder: s.stopOrder,
      contract: {
        ...contract,
        status: 'active',
        objectives: contract.objectives.map((o) => ({
          ...o,
          delivered: false,
          deliveredScu: undefined,
          turnedInScu: undefined,
          pickedUpAt: undefined
        }))
      }
    }
    const history = [entry, ...s.history.filter((h) => h.id !== entry.id)]
    set({ history })
    persistHistory(history)
  }

  // only archive a lone end
  let abandonTimer: ReturnType<typeof setTimeout> | null = null
  const pendingEnds = new Map<string, HistoryStatus>()
  const ABANDON_COALESCE_MS = 2500
  const flushEnds = (): void => {
    abandonTimer = null
    const pending = [...pendingEnds]
    pendingEnds.clear()
    if (pending.length !== 1) {
      if (pending.length > 1)
        console.info(`[abandon] ${pending.length} ended together, looks like a disconnect, keeping them`)
      return
    }
    const [id, status] = pending[0]
    const { contracts } = get()
    const contract = contracts.find((c) => c.id === id)
    if (!contract) return
    archive(contract, status)
    commit(contracts.filter((c) => c.id !== id))
    // its stops drop out, the rest keep their order
    scheduleReroute(get().stopOrder)
  }
  const queueEnd = (missionId: string, status: HistoryStatus): void => {
    pendingEnds.set(missionId, status)
    if (abandonTimer) clearTimeout(abandonTimer)
    abandonTimer = setTimeout(flushEnds, ABANDON_COALESCE_MS)
  }

  // fires only if OCR never returns; a real result cancels it so review isn't rushed
  let captureNetTimer: ReturnType<typeof setTimeout> | null = null
  const clearCaptureNet = (): void => {
    if (captureNetTimer) clearTimeout(captureNetTimer)
    captureNetTimer = null
  }
  const armCaptureNet = (missionId: string): void => {
    clearCaptureNet()
    captureNetTimer = setTimeout(() => resolvePending(missionId), 45000)
  }

  // release pending-ocr holds
  const resolvePending = (missionId?: string): void => {
    const { contracts } = get()
    let changed = false
    let resolvedId: string | null = null
    const next = contracts.map((c) => {
      if (c.pendingOcr && (!missionId || c.id === missionId)) {
        changed = true
        if (missionId) resolvedId = c.id
        return { ...c, pendingOcr: false }
      }
      return c
    })
    if (changed) {
      commit(next)
      // a single held contract just cleared capture and joins the route now
      if (resolvedId) announce(resolvedId)
      scheduleReroute()
    }
  }

  const dropScanItem = (missionId: string): void => {
    const queue = get().scanQueue.filter((s) => s.accepted.missionId !== missionId)
    set({ scanQueue: queue })
    if (!queue.length) set({ scanReviewOpen: false })
  }

  // move a reviewed scan item into the live manifest, mirroring a fresh log accept
  const commitScanContract = (
    item: ScannedContract,
    opts: { maxBoxSize?: number; boxSizeConfirmed?: boolean; pendingOcr?: boolean }
  ): void => {
    const { contracts, runId, history } = get()
    if (contracts.some((c) => c.id === item.accepted.missionId)) return
    // first contract of an empty manifest starts a new trip
    if (contracts.length === 0) {
      set({ runId: newRunId([runId, ...history.map((h) => h.runId)]), loadingActive: false, loadingIdx: 0 })
    }
    const contract = makeLogContract(item.accepted, contracts.length)
    if (opts.maxBoxSize != null) contract.maxBoxSize = opts.maxBoxSize
    if (opts.boxSizeConfirmed != null) contract.boxSizeConfirmed = opts.boxSizeConfirmed
    contract.objectives = item.objectives.map((o) => {
      const commodity = commodityName(o.commodity, get().commodities)
      return makeObjective(
        { commodity, scuAmount: o.scuAmount, destination: resolveLogLocation(o.destination, get().locations) },
        objectiveBoxSize(contract, commodity)
      )
    })
    contract.objectives = applyMarkerBackfill([contract], get().locations)[0].objectives
    // non-pending scan = final set; pending settles after OCR
    if (!opts.pendingOcr) contract.objectivesSettled = true
    commit([...contracts, opts.pendingOcr ? { ...contract, pendingOcr: true } : contract])
    if (!opts.pendingOcr) announce(contract.id)
    scheduleReroute()
    drainShare(contract.id)
    askCrowd(contract)
  }

  return crewLock({
    ready: false,
    view: 'manifest',
    groupBy: 'destination',
    showBoxMath: true,
    settings: DEFAULT_SETTINGS,
    watcher: { connected: false, path: null, pollIntervalMs: 200, channel: null },
    game: { feed: 'off' },
    gameStart: '',
    runId: '',
    contracts: [],
    order: [],
    stopOrder: [],
    startLocation: '',
    currentLocation: '',
    layout: null,
    route: null,
    routeSig: '',
    isRouteAuto: true,
    looseBoxes: [],
    looseSpots: {},
    looseAt: {},
    deferredObjectives: [],
    grabbedObjectives: [],
    visitPins: {},
    autoBeforeMerge: false,
    storAlls: {},
    dismissedMissions: [],
    scanQueue: [],
    scanReviewOpen: false,
    crew: NO_CREW,
    leaderPlan: null,
    crewSeenAt: 0,
    history: [],
    appVersion: '',
    update: null,
    ships: ROSTER_SHIPS,
    shipsSyncedAt: '',
    locations: [],
    locationsSyncedAt: '',
    commodities: [],
    gridFacesSyncedAt: '',
    gridFacesRev: 0,
    ocrStatus: 'idle',
    ocrResult: null,
    ocrWait: null,
    ocrEngine: null,
    captureOpen: false,
    captureTargetId: null,
    compactOpen: false,
    notice: null,
    loadingActive: false,
    loadedPins: {},
    loadingIdx: 0,
    loadingSteps: null,
    loadingBoxes: null,

    init: async () => {
      const [
        settings,
        manifest,
        historyDoc,
        watcher,
        appVersion,
        roster,
        locRoster,
        comRoster,
        faceRoster
      ] = await Promise.all([
        window.supercargo.getSettings(),
        window.supercargo.loadManifest(),
        window.supercargo.loadHistory(),
        window.supercargo.getWatcherStatus(),
        window.supercargo.getAppVersion(),
        window.supercargo.getUexShips(),
        window.supercargo.getUexLocations(),
        window.supercargo.getUexCommodities(),
        window.supercargo.getUexGridFaces()
      ])
      // faces before grids for reconcile
      if (faceRoster?.gridFaces) {
        setGridFaces(faceRoster.gridFaces)
        facesSeen = JSON.stringify(faceRoster.gridFaces)
      }

      const active = manifest.contracts
        .filter((c) => c.status === 'active')
        .map((c) => (c.pendingOcr ? { ...c, pendingOcr: false } : c))
        .map(uncollapsePickups)
        // settle already-resolved legacy contracts (no bare "X System" dest left)
        .map((c) =>
          c.objectivesSettled == null && c.objectives.length > 0 && !c.objectives.some((o) => isSystemDestination(o.destination))
            ? { ...c, objectivesSettled: true }
            : c
        )
      // markers name stops the collapse dropped
      const restored = applyMarkerBackfill(active, locRoster?.locations ?? [])
      const ended = manifest.contracts.filter((c) => c.status !== 'active')
      // one-time sweep of entries recorded before abandons stopped counting
      let history = historyDoc.entries.filter((h) => h.status !== 'abandoned')
      const purged = history.length !== historyDoc.entries.length
      if (purged) persistHistory(history)
      if (ended.length) {
        const seen = new Set(history.map((h) => h.id))
        const migrated = ended
          .filter((c) => !seen.has(c.id) && c.status !== 'abandoned')
          .map((c) => toHistoryEntry(c, c.status as HistoryStatus, manifest.runId, c.acceptedAt))
        history = [...migrated, ...history]
        persistHistory(history)
        // keep the rest; only contracts moved
        void window.supercargo.saveManifest({
          ...manifest,
          contracts: restored,
          order: nextOrder(restored, manifest.order)
        })
      }

      const grids = gridsFor(settings.activeShip, settings.installedModules[settings.activeShip] ?? [])
      const layout =
        active.length && manifest.layout ? reconcileLayout(active, manifest.layout, grids) : null

      set({
        settings,
        runId: manifest.runId,
        contracts: restored,
        order: nextOrder(restored, manifest.order),
        stopOrder: manifest.stopOrder ?? [],
        startLocation: manifest.startLocation ?? '',
        gameStart: manifest.gameStart ?? '',
        currentLocation: manifest.currentLocation ?? '',
        isRouteAuto: manifest.isRouteAuto ?? true,
        looseBoxes: manifest.loose ?? [],
        looseSpots: manifest.looseSpots ?? {},
        looseAt: manifest.looseAt ?? {},
        deferredObjectives: manifest.deferred ?? [],
        grabbedObjectives: manifest.grabbed ?? [],
        visitPins: manifest.pins ?? {},
        autoBeforeMerge: manifest.pinsAuto ?? false,
        storAlls: manifest.storAlls ?? {},
        dismissedMissions: manifest.dismissed ?? [],
        loadedPins: manifest.loadedPins ?? {},
        // restore the exact frozen plan so aboard cargo keeps its load steps
        loadingActive: active.length ? (manifest.loadingActive ?? false) : false,
        loadingIdx: manifest.loadingIdx ?? 0,
        loadingSteps: active.length ? (manifest.loadingSteps ?? null) : null,
        loadingBoxes: active.length ? (manifest.loadingBoxes ?? null) : null,
        route: manifest.route ?? null,
        routeSig: manifest.routeSig ?? '',
        layout,
        history,
        watcher,
        appVersion,
        ships: roster && roster.ships.length ? roster.ships : ROSTER_SHIPS,
        shipsSyncedAt: roster?.syncedAt ?? '',
        locations: locRoster?.locations ?? [],
        locationsSyncedAt: locRoster?.syncedAt ?? '',
        commodities: comRoster?.commodities ?? [],
        gridFacesSyncedAt: faceRoster?.syncedAt ?? '',
        ready: true
      })
      // rebuild in the saved order, don't re-optimize
      void doReroute(get().stopOrder)

      // bind once; a remount calls init again
      if (listenersBound) return
      listenersBound = true

      track(window.supercargo.onShips((r) => {
        if (r.ships.length) set({ ships: r.ships, shipsSyncedAt: r.syncedAt })
      }))
      track(window.supercargo.onLocations((r) => {
        set({ locations: r.locations, locationsSyncedAt: r.syncedAt })
        // markers may have arrived before the roster; recover any bare-system drops now
        const cur = get().contracts
        const bf = applyMarkerBackfill(cur, r.locations)
        if (bf !== cur) commit(bf)
        // new coords alone aren't a wrench; a recovered drop is
        scheduleReroute(bf !== cur ? undefined : get().stopOrder)
      }))
      track(window.supercargo.onCommodities((r) => {
        set({ commodities: r.commodities })
      }))
      track(window.supercargo.onContractShare((e) => get().crew.role !== 'member' && onShare(e)))
      track(window.supercargo.onGridFaces((r) => {
        const seen = JSON.stringify(r.gridFaces)
        if (seen === facesSeen) return
        facesSeen = seen
        applyFaces(r.gridFaces, r.syncedAt)
      }))

      track(window.supercargo.onWatcherStatus((s) => set({ watcher: s })))
      const onGame = (g: GameState): void => {
        set({ game: g })
        applyGame()
      }
      track(window.supercargo.onGameState(onGame))
      void window.supercargo.getGameState().then(onGame)
      track(window.supercargo.onUpdate((u) => set({ update: u })))
      track(window.supercargo.onContractAccepted((e: ContractAcceptedEvent) => {
        // a member's own log can't touch the leader's run
        if (get().crew.role === 'member') return
        const { contracts, dismissedMissions } = get()
        // dedup relog re-emits
        if (contracts.some((c) => c.id === e.missionId)) return
        // the user dismissed this one; the log keeps re-offering it, so keep ignoring
        if (dismissedMissions.includes(e.missionId)) return
        // empty manifest = fresh trip
        if (contracts.length === 0) {
          const { runId, history } = get()
          set({ runId: newRunId([runId, ...history.map((h) => h.runId)]), loadingActive: false, loadingIdx: 0 })
        }
        const contract = makeLogContract(e, contracts.length)
        const willOcr = get().settings.ocrAutoCapture && contractNeedsOcr(contract)
        // hold until capture resolves
        commit([...contracts, willOcr ? { ...contract, pendingOcr: true } : contract])
        // OCR-held contracts announce themselves when they resolve, not now
        if (!willOcr) announce(contract.id)
        scheduleReroute()
        askCrowd(contract)
        // share then accept: not on the contract screen yet
        const sharedAccept = (pendingShare.get(e.missionId) ?? []).some((s) => s.kind === 'shared')
        // a MissionShared/PlayerJoined that beat the accept applies now
        drainShare(contract.id)
        if (willOcr) {
          // open capture so the wait shows
          set({ captureOpen: true, captureTargetId: e.missionId, ocrResult: null, ocrStatus: 'recognizing' })
          window.supercargo.requestOcrCapture(
            e.missionId,
            sharedAccept
              ? {
                  title: contract.title || undefined,
                  contractor: contractParty(contract.generator) || undefined,
                  rank: contract.rank || undefined,
                  pickup: contract.pickup || undefined
                }
              : undefined
          )
          armCaptureNet(e.missionId)
        }
      }))
      track(window.supercargo.onObjective((e: ObjectiveEvent) => {
        if (get().crew.role === 'member') return
        const { contracts } = get()
        const idx = contracts.findIndex((c) => c.id === e.missionId)
        if (idx < 0) return
        const c = contracts[idx]
        // once settled, ignore re-logged objectives (cross-system ones dupe)
        if (c.objectivesSettled) return
        const { locations, commodities } = get()
        const destination = resolveLogLocation(e.destination, locations)
        const commodity = commodityName(e.commodity, commodities)
        // key on scu too, so same commodity+dest can register twice (#27); exact re-emits still dedup
        // resolve stored ones too, else a re-emit against an old verbose row dupes
        const ek = `${commodity.toLowerCase()}|${destination.toLowerCase()}|${e.scuAmount}`
        const exists = c.objectives.some(
          (o) =>
            `${commodityName(o.commodity, commodities).toLowerCase()}|${resolveLogLocation(o.destination, locations).toLowerCase()}|${o.scuAmount}` === ek
        )
        if (exists) return
        const objectives = [
          ...c.objectives,
          makeObjective({ commodity, scuAmount: e.scuAmount, destination }, objectiveBoxSize(c, commodity))
        ]
        // a bare-system drop can often be recovered from the dropoff marker coords, no screenshot needed
        const withCoords = applyMarkerBackfill([{ ...c, objectives }], get().locations)[0]
        const newDest = withCoords.objectives[withCoords.objectives.length - 1].destination
        // cross-system deliveries log only the system name; OCR reads the real station off the contract screen
        const wantsOcr = get().settings.ocrAutoCapture && isSystemDestination(newDest) && !c.pendingOcr
        const updated = [...contracts]
        updated[idx] = { ...withCoords, pendingOcr: c.pendingOcr || wantsOcr }
        commit(updated)
        scheduleReroute()
        if (wantsOcr) {
          set({ captureOpen: true, captureTargetId: e.missionId, ocrResult: null, ocrStatus: 'recognizing' })
          window.supercargo.requestOcrCapture(e.missionId)
          armCaptureNet(e.missionId)
        }
      }))
      track(window.supercargo.onContractEnded((e: ContractEndedEvent) => {
        if (get().crew.role === 'member') return
        const { contracts } = get()
        const contract = contracts.find((c) => c.id === e.missionId)
        if (!contract) return
        if (e.completion === 'Complete') {
          pendingEnds.delete(e.missionId)
          archive(finalizeDelivery(contract), 'completed')
          commit(contracts.filter((c) => c.id !== e.missionId))
          // the plan worked, keep its order
          scheduleReroute(get().stopOrder)
          return
        }
        // coalesce against a disconnect wipe
        if (e.completion === 'Abandon' || e.completion === 'Fail') {
          queueEnd(e.missionId, e.completion === 'Fail' ? 'failed' : 'abandoned')
        }
      }))
      track(window.supercargo.onContractPaid((e: ContractPaidEvent) => {
        const history = get().history.map((h) =>
          h.id === e.missionId ? { ...h, actualPayout: e.amount } : h
        )
        set({ history })
        persistHistory(history)
      }))
      track(window.supercargo.onOpenCapture(() => get().crew.role !== 'member' && set({ captureOpen: true, captureTargetId: null })))

      // never touches disk
      track(window.supercargo.onCrewSnapshot((snap: CrewSnapshot) => {
        const doc = snap.manifest
        const plan = planSig(doc)
        const pins = doc.loadedPins ?? {}
        const changed = plan !== crewPlan || pinsMoved(crewPins, pins)
        const lastLeaderIdx = leaderIdx
        crewPlan = plan
        crewPins = pins
        leaderIdx = snap.loadingIdx
        leaderRoute = snap.markup !== undefined
        if (snap.markup && pinShipMarkup(snap.markup)) set((p) => ({ gridFacesRev: p.gridFacesRev + 1 }))
        // leader's ship is newer than our data
        if (!gridsFor(snap.ship).length && !askedFor.has(snap.ship)) {
          askedFor.add(snap.ship)
          void window.supercargo.refreshData()
        }
        set((st) => ({
          runId: doc.runId,
          contracts: doc.contracts,
          order: doc.order,
          stopOrder: doc.stopOrder ?? [],
          startLocation: doc.startLocation ?? '',
          gameStart: doc.gameStart ?? '',
          currentLocation: doc.currentLocation ?? '',
          isRouteAuto: doc.isRouteAuto ?? true,
          looseBoxes: doc.loose ?? [],
          looseSpots: doc.looseSpots ?? {},
          looseAt: doc.looseAt ?? {},
          deferredObjectives: doc.deferred ?? [],
          grabbedObjectives: doc.grabbed ?? [],
          visitPins: doc.pins ?? {},
          autoBeforeMerge: doc.pinsAuto ?? false,
          storAlls: doc.storAlls ?? {},
          loadedPins: doc.loadedPins ?? {},
          loadingSteps: doc.loadingSteps ?? null,
          loadingBoxes: doc.loadingBoxes ?? null,
          loadingActive: snap.loadingIdx !== null,
          // off-step members stay put unless the plan changed
          loadingIdx:
            changed || st.loadingIdx === lastLeaderIdx
              ? snap.loadingIdx ?? 0
              : Math.min(st.loadingIdx, Math.max(0, (doc.loadingSteps?.length ?? 1) - 1)),
          ...(leaderRoute ? { route: doc.route ?? null, routeSig: '' } : {}),
          leaderPlan: snap.plan ? fromWire(snap.plan) : null,
          // their ship; nothing persists in a crew
          settings: {
            ...st.settings,
            activeShip: snap.ship,
            installedModules: { ...st.settings.installedModules, [snap.ship]: snap.installedModules },
            ...(snap.gap !== undefined ? { spaceDeliveryPiles: snap.gap } : {})
          },
          crewSeenAt: Date.now(),
          crew: { ...st.crew, connected: true, lastAt: Date.now() }
        }))
        if (!leaderRoute) scheduleReroute(doc.stopOrder ?? [])
        mirrorOverlay(true)
      }))
      track(window.supercargo.onCrewStatus((s) => {
        set((st) => ({ crew: { ...st.crew, connected: s.up, error: s.error } }))
      }))
      track(window.supercargo.onCrewMembers((m: CrewMember[]) => {
        set((st) => ({ crew: { ...st.crew, members: m } }))
      }))

      // apply without persisting, avoids ping-pong
      track(window.supercargo.onManifestChanged((doc) => {
        if (get().crew.role === 'member') return
        applyDoc(doc)
        // mirror main's order, don't re-optimize
        scheduleReroute(doc.stopOrder ?? [])
      }))
      track(window.supercargo.onCrewMirror((m: CrewMirror) => {
        leaderRoute = !!m.bound
        applyDoc(m.doc)
        set((st) => ({
          // a left crew's route must not linger
          route: m.doc.route ?? null,
          routeSig: m.doc.routeSig ?? '',
          crew: m.member ? { ...NO_CREW, role: 'member' } : NO_CREW,
          settings: {
            ...st.settings,
            activeShip: m.ship,
            installedModules: { ...st.settings.installedModules, [m.ship]: m.installedModules }
          }
        }))
        scheduleReroute(m.doc.stopOrder ?? [])
      }))
      track(window.supercargo.onCompactState((s) => set({ compactOpen: s.open })))
      // overlay reflects opacity/scale changes made in the main window's settings
      track(window.supercargo.onSettings((s) => set((st) => ({ settings: st.crew.role === 'member' ? leaderShip(s, st.settings) : s }))))

      track(window.supercargo.onOcrStatus((s) =>
        set({ ocrStatus: (s as StoreState['ocrStatus']) ?? 'idle' })
      ))
      track(window.supercargo.onOcrWait((w) => set({ ocrWait: w.active ? w : null })))
      track(window.supercargo.onOcrResult((r) => {
        if (get().crew.role === 'member') return
        // capture came back, hold stays until the user acts
        clearCaptureNet()
        const target =
          r.targetMissionId && get().contracts.some((c) => c.id === r.targetMissionId)
            ? r.targetMissionId
            : null
        set({ ocrResult: r, ocrStatus: 'idle', captureOpen: true, captureTargetId: target })
      }))
      track(window.supercargo.onCrewMirrorAsk(() => get().crew.role === 'member' && mirrorOverlay(true)))
      if (isCompactWindow) window.supercargo.askCrewMirror()
      void get().refreshOcrEngine()
      // backfill what the watcher missed
      void get().scanSession()
    },

    setView: (view) => set({ view }),
    setLoadingActive: (v) => {
      set((s) => ({ loadingActive: typeof v === 'function' ? v(s.loadingActive) : v }))
      persist()
    },
    exitLoading: () => {
      set({
        loadingActive: false,
        loadingSteps: null,
        loadingBoxes: null,
        loadingIdx: 0,
        loadedPins: {},
        looseBoxes: [],
        looseSpots: {},
        looseAt: {},
        deferredObjectives: [],
        grabbedObjectives: []
      })
      persist()
    },
    setLoadingIdx: (v) => {
      set((s) => ({ loadingIdx: typeof v === 'function' ? v(s.loadingIdx) : v }))
      persist()
    },
    setLoadingSteps: (v) => {
      const prev = get().loadingSteps
      const next = typeof v === 'function' ? v(prev) : v
      if (next === prev) return
      set({ loadingSteps: next })
      // broadcast so the overlay mirrors it
      persist()
    },
    setLoadingBoxes: (v) => set((s) => ({ loadingBoxes: typeof v === 'function' ? v(s.loadingBoxes) : v })),
    setGroupBy: (groupBy) => set({ groupBy }),
    toggleBoxMath: () => set((s) => ({ showBoxMath: !s.showBoxMath })),
    openCapture: (targetId) => set({ captureOpen: true, captureTargetId: targetId ?? null }),
    rescanContract: (id) => {
      if (!get().contracts.some((c) => c.id === id)) return
      // like a fresh accept: open capture, fire the grab
      set({ captureOpen: true, captureTargetId: id, ocrResult: null, ocrStatus: 'recognizing' })
      window.supercargo.requestOcrCapture(id)
    },
    closeCapture: () => {
      clearCaptureNet()
      // dismiss releases the held contract
      resolvePending()
      set({ captureOpen: false, captureTargetId: null })
    },
    openCompact: () => {
      void window.supercargo.compactShow()
      set({ compactOpen: true })
    },
    closeCompact: () => {
      void window.supercargo.compactHide()
      set({ compactOpen: false })
    },

    updateSettings: async (patch) => {
      if (get().crew.role === 'member') {
        // view prefs only; the hold stays the leader's
        if (patch.activeShip !== undefined || patch.installedModules !== undefined || patch.spaceDeliveryPiles !== undefined) return
        const own = await window.supercargo.setSettings(patch)
        if (preCrew) preCrew = { ...preCrew, settings: own }
        set((st) => ({ settings: leaderShip(own, st.settings) }))
        return
      }
      const prev = get().settings
      const settings = await window.supercargo.setSettings(patch)
      set({ settings })
      if (patch.spaceDeliveryPiles !== undefined) pushCrew()
      // ship/modules set the hold
      const shipChanged = patch.activeShip !== undefined && patch.activeShip !== prev.activeShip
      const modulesChanged =
        patch.installedModules !== undefined &&
        JSON.stringify(patch.installedModules) !== JSON.stringify(prev.installedModules)
      if (shipChanged || modulesChanged) {
        // ship/module swap changes hold capacity; leaving loadingActive on re-froze the old route before reroute landed
        set({
          loadingSteps: null, loadingBoxes: null, loadingIdx: 0, loadingActive: false,
          loadedPins: {}, deferredObjectives: [], grabbedObjectives: [], visitPins: {}, autoBeforeMerge: false,
          looseBoxes: [], looseSpots: {}, looseAt: {}, isRouteAuto: true
        })
        persist()
        get().clearAllPickedUp()
        scheduleReroute()
      }
    },

    startCrew: async () => {
      const code = await window.supercargo.startCrew(get().settings.crewName).catch(() => null)
      if (!code) {
        set({ crew: { ...NO_CREW, error: "Couldn't reach the crew server" } })
        return
      }
      set({ crew: { role: 'leader', code, connected: true, lastAt: Date.now(), members: [] } })
      pushCrew()
    },

    joinCrew: async (code) => {
      crewPlan = ''
      crewPins = {}
      leaderIdx = null
      leaderRoute = false
      // stash before the leader's run lands
      preCrew = {
        doc: manifestDoc(),
        loadingActive: get().loadingActive,
        loadingIdx: get().loadingIdx,
        settings: get().settings
      }
      const res = await window.supercargo
        .joinCrew(code, get().settings.crewName)
        .catch(() => ({ ok: false, error: "Couldn't reach the crew server" }))
      if (!res.ok) {
        preCrew = null
        set({ crew: { ...NO_CREW, error: res.error } })
        return
      }
      set({ crew: { role: 'member', code: code.trim().toUpperCase(), connected: true, lastAt: Date.now(), members: [] } })
    },

    leaveCrew: async () => {
      const { role } = get().crew
      if (role === 'leader') await window.supercargo.endCrew()
      else await window.supercargo.leaveCrew()
      set({ crew: NO_CREW, crewSeenAt: 0 })
      if (preCrew) {
        leaderRoute = false
        if (pinShipMarkup(null)) set((p) => ({ gridFacesRev: p.gridFacesRev + 1 }))
        applyDoc(preCrew.doc)
        set({
          settings: preCrew.settings,
          loadingActive: preCrew.loadingActive,
          loadingIdx: preCrew.loadingIdx,
          route: preCrew.doc.route ?? null,
          routeSig: preCrew.doc.routeSig ?? '',
          leaderPlan: null
        })
        preCrew = null
        scheduleReroute(get().stopOrder)
        mirrorOverlay(false)
      }
    },

    addManualContract: (input) => {
      const { contracts } = get()
      const contract: HaulingContract = {
        id: uid('manual'),
        title: input.title.trim() || `${input.rank || 'Manual'} | ${input.haulType || 'Haul'}`.trim(),
        rank: input.rank.trim(),
        haulType: input.haulType.trim(),
        pickup: input.pickup.trim(),
        reward: input.reward || 0,
        maxBoxSize: input.maxBoxSize,
        boxSizeConfirmed: true, // user entered it
        acceptedAt: new Date().toISOString(),
        status: 'active',
        objectives: input.objectives
          .filter((o) => o.commodity.trim() && o.destination.trim() && o.scuAmount > 0)
          .map((o) => makeObjective({ ...o, commodity: commodityName(o.commodity, get().commodities) }, input.maxBoxSize)),
        dataSource: 'manual',
        ref: contractRef(contracts.length)
      }
      commit([...contracts, contract])
      set({ captureOpen: false, captureTargetId: null, view: 'manifest' })
      announce(contract.id)
      scheduleReroute()
    },

    addObjectivesToContract: (contractId, objectives, maxBoxSize) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        // submitted set replaces existing objectives; carry delivery progress over for rows that survive
        const sig = (commodity: string, destination: string, scu: number): string =>
          `${commodity.trim().toLowerCase()}|${destination.trim().toLowerCase()}|${scu}`
        const prior = new Map<string, DeliveryObjective[]>()
        for (const o of c.objectives) {
          const k = sig(o.commodity, o.destination, o.scuAmount)
          ;(prior.get(k) ?? prior.set(k, []).get(k)!).push(o)
        }
        const rebuilt = objectives
          .filter((o) => o.commodity.trim() && o.destination.trim() && o.scuAmount > 0)
          .map((o) => ({ ...o, commodity: commodityName(o.commodity, get().commodities) }))
          .map((o) => {
            const kept = prior.get(sig(o.commodity, o.destination, o.scuAmount))?.shift()
            const shaped = makeObjective(o, maxBoxSize)
            return kept
              ? {
                  ...shaped,
                  id: kept.id,
                  delivered: kept.delivered,
                  deliveredScu: kept.deliveredScu,
                  turnedInScu: kept.turnedInScu,
                  pickedUpAt: kept.pickedUpAt
                }
              : shaped
          })
        // reflect the side-panel pickup, not the title, when the read is unanimous
        const objPickups = rebuilt.flatMap((o) => o.pickups ?? [])
        const commonPickup =
          objPickups.length && objPickups.every((p) => p.toLowerCase() === objPickups[0].toLowerCase())
            ? objPickups[0]
            : undefined
        // box size confirmed now, release hold and freeze against re-emits
        const next = {
          ...c,
          pickup: commonPickup ?? c.pickup,
          maxBoxSize,
          boxSizeConfirmed: true,
          pendingOcr: false,
          objectivesSettled: true,
          objectives: rebuilt
        }
        return applyMarkerBackfill([next], get().locations)[0]
      })
      clearCaptureNet()
      commit(contracts)
      set({ captureOpen: false, captureTargetId: null, view: 'manifest' })
      scheduleReroute()
    },

    removeContract: (id) => {
      const contracts = get().contracts.filter((c) => c.id !== id)
      commit(contracts)
      scheduleReroute(get().stopOrder)
    },

    // soft turn-in, reversible until Complete
    completeContract: (id) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== id) return c
        return {
          ...c,
          objectives: c.objectives.map((o) =>
            o.turnedInScu === undefined ? { ...o, turnedInScu: o.scuAmount } : o
          )
        }
      })
      commit(contracts)
    },

    abandonContract: (id) => {
      const contract = get().contracts.find((c) => c.id === id)
      if (contract) archive(contract, 'abandoned')
      commit(get().contracts.filter((c) => c.id !== id))
      scheduleReroute(get().stopOrder)
    },

    // file it ourselves when the game's done-event never lands (manual contracts, missed log)
    fileCompleted: (id) => {
      const contract = get().contracts.find((c) => c.id === id)
      if (!contract) return
      archive(finalizeDelivery(contract), 'completed')
      commit(get().contracts.filter((c) => c.id !== id))
      scheduleReroute(get().stopOrder)
    },

    updateHistoryReward: (id, reward) => {
      // editing the reward is an explicit override; drop the logged payout and re-derive from completion %
      const history = get().history.map((h) =>
        h.id === id
          ? { ...h, reward, actualPayout: undefined, payout: estimatePayout(reward, h.completionPct ?? 1, h.shareSplit) }
          : h
      )
      set({ history })
      persistHistory(history)
    },

    clearHistory: () => {
      set({ history: [] })
      persistHistory([])
    },

    deleteRun: (runId) => {
      const history = get().history.filter((h) => (h.runId || '-') !== runId)
      set({ history })
      persistHistory(history)
    },

    setContractStatus: (id, status) => {
      const contracts = get().contracts.map((c) => (c.id === id ? { ...c, status } : c))
      commit(contracts)
    },

    resetRouteToAuto: () => {
      set({ isRouteAuto: true, visitPins: {}, autoBeforeMerge: false })
      scheduleReroute(undefined, true)
    },

    replan: () => scheduleReroute(get().stopOrder, true),
    setCurrentLocation: (nodeKey) => {
      if (nodeKey === get().currentLocation) return
      set({ currentLocation: nodeKey })
      persist()
    },

    startNewRun: () => {
      const { runId, history, contracts } = get()
      // don't lose payouts: file anything already turned in, drop the untouched rest
      contracts
        .filter((c) => c.objectives.some((o) => o.turnedInScu !== undefined))
        .forEach((c) => archive(finalizeDelivery(c), 'completed'))
      set({
        runId: newRunId([runId, ...history.map((h) => h.runId)]),
        contracts: [],
        order: [],
        route: null,
        routeSig: '',
        layout: null,
        loadedPins: {},
        startLocation: '',
        gameStart: '',
        stopOrder: [],
        isRouteAuto: true,
        looseBoxes: [],
        looseSpots: {},
        looseAt: {},
        deferredObjectives: [],
        grabbedObjectives: [],
        visitPins: {},
        autoBeforeMerge: false,
        loadingActive: false,
        loadingIdx: 0
      })
      persist()
      applyGame()
    },

    toggleObjectiveDelivered: (contractId, objectiveId) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        return {
          ...c,
          objectives: c.objectives.map((o) =>
            o.id === objectiveId ? { ...o, delivered: !o.delivered } : o
          )
        }
      })
      commit(contracts)
      scheduleReroute()
    },

    lockLayout: (boxes) => {
      const { contracts, layout } = get()
      if (layout?.locked || !activeContracts(contracts).length) return
      // freeze the plan the grid shows
      set({ layout: { locked: true, boxes } })
      persist()
    },

    unlockLayout: () => {
      if (!get().layout) return
      set({ layout: null })
      persist()
    },

    // soft turn-in, live until Complete
    turnInDestination: (entries) => {
      if (!entries.length) return
      const amounts = new Map(entries.map((e) => [e.objectiveId, e.deliveredScu]))
      const updated = get().contracts.map((c) => {
        if (!c.objectives.some((o) => amounts.has(o.id))) return c
        return {
          ...c,
          objectives: c.objectives.map((o) =>
            amounts.has(o.id)
              ? { ...o, turnedInScu: Math.max(0, Math.min(o.scuAmount, Math.round(amounts.get(o.id) as number))) }
              : o
          )
        }
      })
      // you turned in here, so that's where you are now
      const nk = get().route?.steps.find((s) => s.dropRefs.some((r) => amounts.has(r.objectiveId)))?.nodeKey
      if (nk && nk !== get().currentLocation) set({ currentLocation: nk })
      commit(updated)
    },

    setPickedUp: (contractId, objectiveId, pickupKey, picked) => {
      const updated = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        return {
          ...c,
          objectives: c.objectives.map((o) => {
            if (o.id !== objectiveId) return o
            const cur = o.pickedUpAt ?? []
            const next = picked ? [...new Set([...cur, pickupKey])] : cur.filter((k) => k !== pickupKey)
            return { ...o, pickedUpAt: next }
          })
        }
      })
      // un-ticking keeps the pins, boxes haven't moved
      if (picked) {
        // you're where you loaded; drop the trip suffix ('manual' = no routed stop, position unknown)
        const nk = pickupKey.includes('#') ? pickupKey.slice(0, pickupKey.lastIndexOf('#')) : pickupKey
        if (nk && nk !== 'manual' && nk !== get().currentLocation) set({ currentLocation: nk })
      }
      commit(updated)
      // cargo the plan thought aboard needs its pickup again
      if (!picked && !get().route?.steps.some((s) => s.loadRefs.some((r) => r.objectiveId === objectiveId))) {
        scheduleReroute(get().stopOrder, true)
      }
    },

    addLoadedPins: (pins) => {
      if (!Object.keys(pins).length) return
      set((s) => ({ loadedPins: { ...s.loadedPins, ...pins } }))
      persist()
    },

    clearLoadedPin: (key) => {
      if (!(key in get().loadedPins)) return
      set((s) => {
        const pins = { ...s.loadedPins }
        delete pins[key]
        return { loadedPins: pins }
      })
      persist()
    },

    notify: (text) => set({ notice: text }),

    dismissNotice: () => {
      if (get().notice !== null) set({ notice: null })
    },

    clearAllPickedUp: () => {
      if (Object.keys(get().loadedPins).length) {
        set({ loadedPins: {} })
        persist()
      }
      const updated = get().contracts.map((c) =>
        c.objectives.some((o) => o.pickedUpAt?.length)
          ? { ...c, objectives: c.objectives.map((o) => (o.pickedUpAt?.length ? { ...o, pickedUpAt: [] } : o)) }
          : c
      )
      if (updated.some((c, i) => c !== get().contracts[i])) commit(updated)
    },

    // abandon-while-partied logs nothing, so this needs a hand switch
    setSharerLeft: (id, v) => {
      const updated = get().contracts.map((c) =>
        c.id === id && c.sharedWithMe ? { ...c, sharerLeft: v || undefined } : c
      )
      if (updated.some((c, i) => c !== get().contracts[i])) commit(updated)
    },

    resetRoute: () => {
      // back to just-accepted: no walk, no progress marks, auto order from the start point
      const updated = get().contracts.map((c) =>
        c.objectives.some((o) => o.pickedUpAt?.length || o.turnedInScu !== undefined)
          ? {
              ...c,
              objectives: c.objectives.map((o) =>
                o.pickedUpAt?.length || o.turnedInScu !== undefined ? { ...o, pickedUpAt: [], turnedInScu: undefined } : o
              )
            }
          : c
      )
      set({
        loadingActive: false,
        loadingSteps: null,
        loadingBoxes: null,
        loadingIdx: 0,
        loadedPins: {},
        looseBoxes: [],
        looseSpots: {},
        looseAt: {},
        deferredObjectives: [],
        grabbedObjectives: [],
        visitPins: {},
        autoBeforeMerge: false,
        isRouteAuto: true,
        currentLocation: ''
      })
      commit(updated)
      scheduleReroute(undefined, true)
    },

    unmarkTurnIn: (objectiveIds) => {
      const ids = new Set(objectiveIds)
      if (!ids.size) return
      const updated = get().contracts.map((c) => {
        if (!c.objectives.some((o) => ids.has(o.id) && o.turnedInScu !== undefined)) return c
        return {
          ...c,
          objectives: c.objectives.map((o) =>
            ids.has(o.id) && o.turnedInScu !== undefined ? { ...o, turnedInScu: undefined } : o
          )
        }
      })
      commit(updated)
    },

    editContract: (id, patch) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== id) return c
        const next = { ...c }
        if (patch.title !== undefined) next.title = patch.title.trim()
        if (patch.pickup !== undefined) next.pickup = patch.pickup.trim()
        if (patch.rank !== undefined) next.rank = patch.rank.trim()
        if (patch.contractor !== undefined) next.contractor = patch.contractor.trim() || undefined
        if (patch.reward !== undefined) next.reward = Math.max(0, Math.round(patch.reward))
        if (patch.maxBoxSize !== undefined) {
          const mbs = snapMaxBox(patch.maxBoxSize)
          if (mbs !== c.maxBoxSize) next.originalMaxBoxSize = c.originalMaxBoxSize ?? c.maxBoxSize
          next.maxBoxSize = mbs
          next.boxSizeConfirmed = true
          // a hand-set size beats any per-commodity override
          next.commodityBoxSizes = undefined
          next.objectives = next.objectives.map((o) => ({ ...o, boxes: calculateBoxes(o.scuAmount, mbs) }))
        }
        return next
      })
      commit(contracts)
      scheduleReroute()
    },

    editObjective: (contractId, objectiveId, patch) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        return {
          ...c,
          objectives: c.objectives.map((o) => {
            if (o.id !== objectiveId) return o
            const next = { ...o }
            if (patch.commodity !== undefined) next.commodity = patch.commodity.trim()
            if (patch.destination !== undefined) next.destination = patch.destination.trim()
            if (patch.pickups !== undefined) {
              const ps = patch.pickups.map((p) => p.trim()).filter(Boolean)
              next.pickups = ps.length ? ps : undefined
            }
            return next
          })
        }
      })
      commit(contracts)
      scheduleReroute()
    },

    deleteObjective: (contractId, objectiveId) => {
      const contracts = get().contracts.map((c) =>
        c.id === contractId
          ? { ...c, objectives: c.objectives.filter((o) => o.id !== objectiveId) }
          : c
      )
      commit(contracts)
      scheduleReroute()
    },

    setObjectiveScu: (contractId, objectiveId, scuAmount) => {
      if (!Number.isFinite(scuAmount) || scuAmount <= 0) return
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        let changed = false
        const objectives = c.objectives.map((o) => {
          if (o.id !== objectiveId || o.scuAmount === scuAmount) return o
          changed = true
          return { ...o, scuAmount, boxes: calculateBoxes(scuAmount, objectiveBoxSize(c, o.commodity)) }
        })
        return changed ? { ...c, objectives } : c
      })
      commit(contracts)
      scheduleReroute()
    },

    setObjectiveBoxes: (contractId, objectiveId, boxes) => {
      const clean = boxes.filter((b) => b.count > 0 && b.scuSize > 0)
      const total = clean.reduce((a, b) => a + b.count * b.scuSize, 0)
      if (total <= 0) return
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        return {
          ...c,
          objectives: c.objectives.map((o) => {
            if (o.id !== objectiveId) return o
            const changed = boxBreakdown(clean) !== boxBreakdown(o.boxes)
            return {
              ...o,
              boxes: clean,
              scuAmount: total,
              originalBoxes: changed ? o.originalBoxes ?? o.boxes : o.originalBoxes
            }
          })
        }
      })
      commit(contracts)
      // old pins point at the pre-edit box positions; drop them so this cargo re-seats fresh
      const pins = get().loadedPins
      const kept = Object.fromEntries(Object.entries(pins).filter(([k]) => !k.startsWith(objectiveId + '#')))
      if (Object.keys(kept).length !== Object.keys(pins).length) set({ loadedPins: kept })
      // box sizes don't change the stops
      scheduleReroute(get().stopOrder)
    },

    setPickupScu: (contractId, objectiveId, index, scu) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        return {
          ...c,
          objectives: c.objectives.map((o) => {
            if (o.id !== objectiveId || !o.pickups?.length) return o
            const next = Array.from({ length: o.pickups.length }, (_, i) => o.pickupScu?.[i] ?? null)
            next[index] = scu === null ? null : Math.max(0, Math.min(o.scuAmount, Math.round(scu)))
            return { ...o, pickupScu: next }
          })
        }
      })
      commit(contracts)
      // count changes capacity, not stop order
      scheduleReroute(get().stopOrder)
    },

    setObjectiveDeliveredScu: (contractId, objectiveId, deliveredScu) => {
      const contracts = get().contracts.map((c) => {
        if (c.id !== contractId) return c
        let changed = false
        const objectives = c.objectives.map((o) => {
          if (o.id !== objectiveId) return o
          const clamped = Math.max(0, Math.min(o.scuAmount, Math.round(deliveredScu)))
          if (o.deliveredScu === clamped) return o
          changed = true
          return { ...o, deliveredScu: clamped }
        })
        return changed ? { ...c, objectives } : c
      })
      commit(contracts)
    },

    setContractReward: (contractId, reward) => {
      const next = Math.max(0, Math.round(reward))
      const contracts = get().contracts.map((c) =>
        c.id === contractId && c.reward !== next ? { ...c, reward: next } : c
      )
      commit(contracts)
    },

    setObjectivesDelivered: (refs, delivered) => {
      const byContract = new Map<string, Set<string>>()
      for (const r of refs) {
        const s = byContract.get(r.contractId) ?? new Set<string>()
        s.add(r.objectiveId)
        byContract.set(r.contractId, s)
      }
      const contracts = get().contracts.map((c) => {
        const ids = byContract.get(c.id)
        if (!ids) return c
        return {
          ...c,
          objectives: c.objectives.map((o) => (ids.has(o.id) ? { ...o, delivered } : o))
        }
      })
      commit(contracts)
      scheduleReroute()
    },

    reorderStops: (from, to) => {
      const { route, visitPins } = get()
      if (!route || !from.length || !to.length || from.some((i) => to.includes(i))) return
      const moved = new Set(from)
      const rest = route.stopKeys.map((_, i) => i).filter((i) => !moved.has(i))
      // down lands after the target, up before
      const down = from[0] < to[0]
      const at = rest.indexOf(down ? to[to.length - 1] : to[0]) + (down ? 1 : 0)
      const seq = [...rest.slice(0, at), ...from, ...rest.slice(at)]
      const { stopOrder, pins } = reseat(route, get().stopOrder, visitPins, seq)
      set({ stopOrder, visitPins: pins, isRouteAuto: false, autoBeforeMerge: false })
      persist()
      scheduleReroute(stopOrder)
    },

    probeMerge: async (nodeKey, at, ids, anchors) => {
      const merge = mergeAsk(nodeKey, at, anchors)
      if (!merge) return null
      try {
        return await askWorker<MergeProbe | null>((id) => ({ id, merge, ids, pick: false }))
      } catch (e) {
        console.error('[merge] check failed:', e instanceof Error ? e.message : e)
        return null
      }
    },

    planMerge: async (nodeKey, at, ids, anchors) => {
      const merge = mergeAsk(nodeKey, at, anchors)
      if (!merge) return null
      try {
        return await askWorker<MergePick>((id) => ({ id, merge, ids, pick: true }))
      } catch (e) {
        console.error('[merge] check failed:', e instanceof Error ? e.message : e)
        return null
      }
    },

    mergePickups: (nodeKey, at, objectiveIds) => {
      const edit = mergeEdit(nodeKey, at, objectiveIds)
      if (!edit) return
      const { isRouteAuto, visitPins, autoBeforeMerge } = get()
      set({ stopOrder: edit.stopOrder, visitPins: edit.pins, isRouteAuto: false, autoBeforeMerge: Object.keys(visitPins).length ? autoBeforeMerge : isRouteAuto })
      persist()
      scheduleReroute(edit.stopOrder)
    },

    splitPickups: (keys) => {
      const pins = { ...get().visitPins }
      let hit = false
      for (const k of keys)
        if (k in pins) {
          delete pins[k]
          hit = true
        }
      if (!hit) return
      // last merge undone, back to auto
      if (!Object.keys(pins).length && get().autoBeforeMerge) {
        set({ visitPins: pins, isRouteAuto: true, autoBeforeMerge: false })
        persist()
        return scheduleReroute()
      }
      set({ visitPins: pins })
      persist()
      scheduleReroute(get().stopOrder)
    },

    setStartLocation: (loc) => {
      if (loc === get().startLocation) return
      // explicit start overrides last position
      set({ startLocation: loc, currentLocation: '', isRouteAuto: true, visitPins: {}, autoBeforeMerge: false })
      persist()
      scheduleReroute()
    },

    pickShip: (name) => {
      if (name === get().settings.activeShip) return
      void get().updateSettings({ activeShip: name, shipAutoDetect: false })
    },

    setShipAutoDetect: (on) => {
      void get().updateSettings({ shipAutoDetect: on }).then(applyGame)
    },

    setBoxLoose: (key, loose, at) => {
      const cur = get().looseBoxes
      const has = cur.includes(key)
      if (loose === has) return
      const looseBoxes = loose ? [...cur, key] : cur.filter((k) => k !== key)
      // pulling a box back off the pane drops its parked spot + its step stamp
      let looseSpots = get().looseSpots
      let looseAt = get().looseAt
      if (loose) {
        if (at !== undefined) looseAt = { ...looseAt, [key]: at }
      } else {
        if (key in looseSpots) {
          looseSpots = { ...looseSpots }
          delete looseSpots[key]
        }
        if (key in looseAt) {
          looseAt = { ...looseAt }
          delete looseAt[key]
        }
      }
      set({ looseBoxes, looseSpots, looseAt })
      persist()
    },

    setLooseSpot: (key, placement) => {
      set((s) => ({ looseSpots: { ...s.looseSpots, [key]: placement } }))
      persist()
    },

    addStorAll: (crate) => {
      const ship = get().settings.activeShip
      set((s) => ({ storAlls: { ...s.storAlls, [ship]: [...(s.storAlls[ship] ?? []), crate] } }))
      persist()
      scheduleReroute()
    },

    moveStorAll: (id, crate) => {
      const ship = get().settings.activeShip
      set((s) => ({
        storAlls: { ...s.storAlls, [ship]: (s.storAlls[ship] ?? []).map((c) => (c.id === id ? crate : c)) }
      }))
      persist()
      scheduleReroute()
    },

    removeStorAll: (id) => {
      const ship = get().settings.activeShip
      set((s) => ({ storAlls: { ...s.storAlls, [ship]: (s.storAlls[ship] ?? []).filter((c) => c.id !== id) } }))
      persist()
      scheduleReroute()
    },

    setObjectiveGrabbed: (objectiveId, grabbed) => {
      const cur = get().grabbedObjectives
      const has = cur.includes(objectiveId)
      if (grabbed === has) return
      set({ grabbedObjectives: grabbed ? [...cur, objectiveId] : cur.filter((id) => id !== objectiveId) })
      persist()
      // the manifest drops or restores the return trip too
      scheduleReroute(get().stopOrder)
    },

    setObjectiveDeferred: (objectiveId, deferred) => {
      const cur = get().deferredObjectives
      const has = cur.includes(objectiveId)
      if (deferred === has) return
      set({ deferredObjectives: deferred ? [...cur, objectiveId] : cur.filter((id) => id !== objectiveId) })
      persist()
      scheduleReroute()
    },

    resetWalkDecisions: () => {
      const { deferredObjectives, looseBoxes, grabbedObjectives, loadedPins } = get()
      if (!deferredObjectives.length && !looseBoxes.length && !grabbedObjectives.length && !Object.keys(loadedPins).length)
        return
      set({ deferredObjectives: [], looseBoxes: [], looseSpots: {}, looseAt: {}, grabbedObjectives: [], loadedPins: {} })
      persist()
      scheduleReroute(undefined, true)
    },

    checkForUpdates: async () => {
      set({ update: { kind: 'checking' } })
      await window.supercargo.checkForUpdates()
    },

    scanSession: async () => {
      const { contracts: scanned, shares } = await window.supercargo.scanSession()
      if (!scanned.length && !shares.length) return 0
      const key = (o: { commodity: string; destination: string }): string =>
        `${o.commodity.trim().toLowerCase()}|${o.destination.trim().toLowerCase()}`
      const byId = new Map(scanned.map((s) => [s.accepted.missionId, s]))
      const shareById = new Map(shares.map((s) => [s.missionId, s]))
      const arrEq = (a: string[] | undefined, b: string[] | undefined): boolean =>
        (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((x) => b?.includes(x))
      // backfill missed objectives + rebuild sharing on held contracts
      let objsChanged = 0
      let touched = false
      const contracts = get().contracts.map((c) => {
        let next = c
        // already curated, skip its re-logs
        const s = c.objectivesSettled ? undefined : byId.get(c.id)
        if (s) {
          const seen = new Set(c.objectives.map(key))
          const missing = s.objectives.filter((o) => !seen.has(key(o)))
          if (missing.length) {
            objsChanged += missing.length
            next = {
              ...next,
              objectives: [
                ...next.objectives,
                ...missing.map((o) =>
                  makeObjective({ commodity: o.commodity, scuAmount: o.scuAmount, destination: o.destination }, c.maxBoxSize)
                )
              ]
            }
          }
        }
        const sh = shareById.get(c.id)
        if (sh) {
          const sw = sh.sharedWith.length ? sh.sharedWith : undefined
          // additive only: accepted shares don't re-push after a relog, so the log's silence proves nothing
          const swm = (sh.sharedWithMe || next.sharedWithMe) || undefined
          const sl = ((sh.ownerLeft && swm) || next.sharerLeft) || undefined
          if (!arrEq(next.sharedWith, sw) || !!next.sharedWithMe !== !!swm || !!next.sharerLeft !== !!sl) {
            next = { ...next, sharedWith: sw, sharedWithMe: swm, sharerLeft: sl }
          }
        }
        if (next !== c) touched = true
        return next
      })
      if (touched) commit(contracts)
      if (objsChanged > 0) scheduleReroute()
      // log can't give box size + re-emits accepts without objectives; user reviews each one before it lands
      const { dismissedMissions } = get()
      const have = new Set(get().contracts.map((c) => c.id))
      const queued = scanned.filter(
        (s) => !have.has(s.accepted.missionId) && !dismissedMissions.includes(s.accepted.missionId)
      )
      set({ scanQueue: queued })
      return queued.length
    },

    openScanReview: () => {
      if (get().scanQueue.length) set({ scanReviewOpen: true })
    },
    closeScanReview: () => set({ scanReviewOpen: false }),

    addScanItem: (missionId, maxBoxSize) => {
      const item = get().scanQueue.find((s) => s.accepted.missionId === missionId)
      if (item) {
        commitScanContract(item, { maxBoxSize, boxSizeConfirmed: true })
      }
      dropScanItem(missionId)
    },

    scanItemDetails: (missionId) => {
      const item = get().scanQueue.find((s) => s.accepted.missionId === missionId)
      dropScanItem(missionId)
      if (!item) return
      // hold it hidden until capture resolves, same as a live accept. leave scanReviewOpen alone:
      // the capture modal masks the review while it's up, and it returns for the rest of the queue after
      commitScanContract(item, { pendingOcr: true })
      set({ captureOpen: true, captureTargetId: missionId, ocrResult: null, ocrStatus: 'idle' })
    },

    skipScanItem: (missionId) => dropScanItem(missionId),

    dismissScanItem: (missionId) => {
      const cur = get().dismissedMissions
      if (!cur.includes(missionId)) {
        set({ dismissedMissions: [...cur, missionId] })
        persist()
      }
      dropScanItem(missionId)
    },

    runOcr: async () => {
      set({ ocrStatus: 'recognizing', ocrResult: null })
      try {
        const r = await window.supercargo.ocrRun()
        set({ ocrResult: r, ocrStatus: 'idle' })
      } catch (e) {
        set({
          ocrResult: {
            ok: false,
            engine: get().settings.ocrEngine,
            ms: 0,
            confidence: 0,
            rawText: '',
            objectives: [],
            error: e instanceof Error ? e.message : String(e)
          },
          ocrStatus: 'idle'
        })
      }
    },

    clearOcr: () => set({ ocrResult: null }),

    refreshOcrEngine: async () => {
      try {
        const info = await window.supercargo.ocrEngineInfo()
        set({ ocrEngine: info })
      } catch {
        /* engine info is best-effort */
      }
    }
  }, get)
})
