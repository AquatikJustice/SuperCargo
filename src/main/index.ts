import { app, BrowserWindow, ipcMain, dialog, shell, session, globalShortcut, screen } from 'electron'
import * as path from 'node:path'
import * as fs from 'node:fs'
import { IPC } from '@shared/channels'
import type { AppSettings, AppMessage, ManifestDoc, HistoryDoc, OcrEditTally, OcrResult, OcrWaitState, CrowdVote, CrewSnapshot, CrewMember, CrewMirror, DataSyncResult } from '@shared/types'
import { loadSettings, saveSettings, forcedSettings, loadManifest, saveManifest, loadHistory, saveHistory, loadWindowState, saveWindowState } from './store'
import { detectInstalls, orderChannels, channelFromPath } from './installDetect'
import { LogWatcher } from './logWatcher'
import { GameInfo } from './gameState'
import { initUpdater, checkForUpdates, quitAndInstall } from './updater'
import { loadCachedRoster, loadCachedLocations, loadCachedCommodities, loadCachedGridFaces, loadCachedContractOverrides, workingTreeData } from './uex'
import { seedCacheIfNeeded, refreshFromRepo } from './dataSync'
import { loadCachedMessages, refreshMessages, messagesFor, publishedIds, type Install } from './messages'
import { scanSessionLog } from './scanLog'
import { randomUUID } from 'node:crypto'
import { listDisplays } from './capture'
import { engineInfo, capturePreview, runOcr, saveSample, releaseEngine } from './ocr'
import { seedOcrModelIfNeeded } from './ocr/ocrAssets'
import { prunePending } from './ocr/samples'
import * as contractData from './contractData'
import * as telemetry from './telemetry'
import * as usageStats from './usageStats'
import * as crowdBoxes from './crowdBoxes'
import * as crew from './crew'
import appIcon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null
let compactWindow: BrowserWindow | null = null
let watcher: LogWatcher | null = null
const game = new GameInfo()
let settings: AppSettings = loadSettings()

function isExternalUrl(url: string): boolean {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (dev && url.startsWith(dev)) return false
  return /^https?:\/\//i.test(url)
}

function applyAlwaysOnTop(value: boolean): void {
  if (!mainWindow) return
  mainWindow.setAlwaysOnTop(value, 'screen-saver')
}

function createWindow(): void {
  const ws = loadWindowState()
  mainWindow = new BrowserWindow({
    width: ws.width,
    height: ws.height,
    x: ws.x,
    y: ws.y,
    // below ~960 the contracts/history tables crowd and wrap; compact overlay is the skinny one
    minWidth: 960,
    minHeight: 560,
    show: false,
    frame: false,
    backgroundColor: '#000000',
    icon: appIcon,
    alwaysOnTop: settings.alwaysOnTop,
    title: 'SuperCargo',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  if (ws.maximized) mainWindow.maximize()

  // restored bounds even while maximized
  const rememberBounds = (): void => {
    if (!mainWindow) return
    const b = mainWindow.getNormalBounds()
    saveWindowState({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: mainWindow.isMaximized() })
  }
  let saveTimer: NodeJS.Timeout | null = null
  const queueSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(rememberBounds, 400)
  }
  mainWindow.on('resize', queueSave)
  mainWindow.on('move', queueSave)
  mainWindow.on('close', rememberBounds)

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
    if (settings.alwaysOnTop) applyAlwaysOnTop(true)
  })

  const sendMaxState = (): void => send(IPC.evtWindowState, { maximized: !!mainWindow?.isMaximized() })
  mainWindow.on('maximize', sendMaxState)
  mainWindow.on('unmaximize', sendMaxState)

  // else window-all-closed never fires
  mainWindow.on('closed', () => {
    if (compactWindow && !compactWindow.isDestroyed()) compactWindow.destroy()
    compactWindow = null
    mainWindow = null
  })

  // dev adds vite's inline hmr; blob: is troika's label workers
  const script = app.isPackaged ? "script-src 'self' blob:" : "script-src 'self' 'unsafe-inline' blob:"
  session.defaultSession.webRequest.onHeadersReceived((details, done) => {
    done({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; worker-src 'self' blob:; ${script}`
        ]
      }
    })
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (isExternalUrl(url)) {
      e.preventDefault()
      void shell.openExternal(url)
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

const COMPACT_W = 332
const COMPACT_H = 432
let compactHeight = COMPACT_H

function positionCompact(): void {
  if (!compactWindow) return
  // bounds not workArea, overlaps taskbar
  const { bounds } = screen.getPrimaryDisplay()
  const margin = 10
  const scale = settings.overlayScale || 1
  const width = Math.round(COMPACT_W * scale)
  // already scaled by the renderer, don't scale again
  const height = Math.max(120, Math.min(compactHeight, bounds.height - margin * 2))
  const corner = settings.overlayCorner || 'tr'
  const onLeft = corner === 'tl' || corner === 'bl'
  const onTop = corner === 'tl' || corner === 'tr'
  compactWindow.setBounds({
    x: onLeft ? bounds.x + margin : bounds.x + bounds.width - width - margin,
    y: onTop ? bounds.y + margin : bounds.y + bounds.height - height - margin,
    width,
    height
  })
}

// safe to call anytime
function applyOverlay(): void {
  if (!compactWindow || compactWindow.isDestroyed()) return
  const width = Math.round(COMPACT_W * (settings.overlayScale || 1))
  compactWindow.setMinimumSize(width, 120)
  compactWindow.setMaximumSize(width, 100000)
  compactWindow.setIgnoreMouseEvents(!!settings.overlayClickThrough, { forward: true })
  positionCompact()
}

function createCompactWindow(): void {
  compactWindow = new BrowserWindow({
    width: COMPACT_W,
    height: COMPACT_H,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // resizable so setBounds sets height
    resizable: true,
    movable: false,
    minimizable: false,
    maximizable: false,
    minWidth: COMPACT_W,
    maxWidth: COMPACT_W,
    minHeight: 120,
    skipTaskbar: true,
    focusable: true,
    alwaysOnTop: true,
    title: 'SuperCargo · Next Stop',
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  compactWindow.setAlwaysOnTop(true, 'screen-saver')
  compactWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  compactWindow.webContents.on('will-navigate', (e, url) => {
    if (isExternalUrl(url)) {
      e.preventDefault()
      void shell.openExternal(url)
    }
  })
  compactWindow.on('closed', () => {
    compactWindow = null
    broadcast(IPC.evtCompactState, { open: false })
  })
  // compact card via url hash
  if (process.env['ELECTRON_RENDERER_URL']) {
    compactWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#compact`)
  } else {
    compactWindow.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: 'compact' })
  }
}

function showCompact(): void {
  if (!compactWindow || compactWindow.isDestroyed()) createCompactWindow()
  applyOverlay()
  compactWindow?.showInactive()
  compactWindow?.setAlwaysOnTop(true, 'screen-saver')
  broadcast(IPC.evtCompactState, { open: true })
}

function hideCompact(): void {
  if (compactWindow && !compactWindow.isDestroyed()) compactWindow.hide()
  broadcast(IPC.evtCompactState, { open: false })
}

function send(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function broadcast(channel: string, payload: unknown, exceptId?: number): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue
    if (exceptId !== undefined && w.webContents.id === exceptId) continue
    w.webContents.send(channel, payload)
  }
}

// overlay and crew mirror need them too
function pushRosters(): void {
  const ships = loadCachedRoster()
  if (ships) broadcast(IPC.evtShips, ships)
  const locations = loadCachedLocations()
  if (locations) broadcast(IPC.evtLocations, locations)
  const commodities = loadCachedCommodities()
  if (commodities) broadcast(IPC.evtCommodities, commodities)
  const gridFaces = loadCachedGridFaces()
  if (gridFaces) broadcast(IPC.evtGridFaces, gridFaces)
}

function install(): Install {
  return {
    clientId: settings.telemetryClientId,
    version: app.getVersion(),
    exe: path.basename(process.execPath).replace(/\.exe$/i, ''),
    platform: process.platform,
    screen: usageStats.primaryRes(),
    gameRes: settings.ocrGameRes ?? '',
    ships: usageStats.completedShips(loadHistory().entries),
    engine: settings.ocrEngine,
    settings
  }
}

function currentMessages(): AppMessage[] {
  return messagesFor(install(), settings.readMessages)
}

function pushMessages(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.evtMessages, currentMessages())
}

async function syncMessages(): Promise<void> {
  if (!(await refreshMessages())) return
  // forget messages that were taken down
  const ids = publishedIds()
  const read = settings.readMessages.filter((id) => ids.includes(id))
  if (read.length !== settings.readMessages.length) {
    settings = { ...settings, readMessages: read }
    saveSettings(settings)
  }
  pushMessages()
}

let dataSyncing: Promise<DataSyncResult> | null = null
function syncData(): Promise<DataSyncResult> {
  dataSyncing ??= refreshFromRepo()
    .then((res) => {
      if (res.changed) {
        contractData.setOverrides(loadCachedContractOverrides())
        pushRosters()
      }
      return res
    })
    .finally(() => {
      dataSyncing = null
    })
  return dataSyncing
}

// watch dir, survives atomic rewrite
let facesWatcher: fs.FSWatcher | null = null
function watchGridFacesDev(): void {
  if (app.isPackaged || facesWatcher) return
  const file = workingTreeData('grid-faces.json')
  if (!file) return
  const name = path.basename(file)
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    facesWatcher = fs.watch(path.dirname(file), (_e, changed) => {
      if (changed && changed !== name) return
      if (timer) clearTimeout(timer)
      // a save fires several events
      timer = setTimeout(() => {
        const faces = loadCachedGridFaces()
        if (faces) {
          broadcast(IPC.evtGridFaces, faces)
          console.info('[dev] grid-faces saved, pushed live')
        }
      }, 150)
    })
    console.info('[dev] watching grid-faces.json for live markup updates')
  } catch (e) {
    console.warn('[dev] grid-faces watch failed:', (e as Error).message)
  }
}

let ocrBusy = false

// is main window actually on the display being captured
function captureDisplayMatches(win: BrowserWindow): boolean {
  const id = settings.ocrDisplayId
  const target = id
    ? screen.getAllDisplays().find((d) => String(d.id) === id) ?? screen.getPrimaryDisplay()
    : screen.getPrimaryDisplay()
  return screen.getDisplayMatching(win.getBounds()).id === target.id
}

// hide own windows for the grab then restore; main only needs it on the captured display
async function withWindowsHidden<T>(fn: () => Promise<T>): Promise<T> {
  const restore: Array<() => void> = []

  if (compactWindow && !compactWindow.isDestroyed() && compactWindow.isVisible()) {
    compactWindow.hide()
    restore.push(() => {
      if (compactWindow && !compactWindow.isDestroyed()) {
        compactWindow.showInactive()
        compactWindow.setAlwaysOnTop(true, 'screen-saver')
      }
    })
  }

  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized() &&
    captureDisplayMatches(mainWindow)
  ) {
    // if the game had focus (auto-capture), don't yank it back; if the app did, keep it
    const wasFocused = mainWindow.isFocused()
    mainWindow.hide()
    restore.push(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (wasFocused) mainWindow.show()
        else mainWindow.showInactive()
      }
    })
  }

  if (!restore.length) return fn()
  await new Promise((r) => setTimeout(r, 150)) // let the compositor drop the frame
  try {
    return await fn()
  } finally {
    for (const r of restore) r()
  }
}

// remembers the game resolution for the usage snapshot
async function runOcrTracked(): Promise<OcrResult> {
  const result = await runOcr(settings, withWindowsHidden)
  if (result.captureRes && result.captureRes !== settings.ocrGameRes) {
    settings = { ...settings, ocrGameRes: result.captureRes }
    saveSettings(settings)
  }
  return result
}

// pushed back over ipc so the renderer can merge it in
async function runOcrAndPush(targetMissionId?: string): Promise<void> {
  if (ocrBusy) return
  // hotkey mid-wait: screen's up, snap now
  if (!targetMissionId && waitCapture) {
    waitCapture.snapNow()
    return
  }
  ocrBusy = true
  send(IPC.evtOcrStatus, 'recognizing')
  try {
    const result = await runOcrTracked()
    send(IPC.evtOcrResult, { ...result, targetMissionId })
  } catch (e) {
    send(IPC.evtOcrResult, {
      ok: false,
      engine: settings.ocrEngine,
      ms: 0,
      confidence: 0,
      rawText: '',
      objectives: [],
      error: e instanceof Error ? e.message : String(e),
      targetMissionId
    })
  } finally {
    ocrBusy = false
    send(IPC.evtOcrStatus, 'idle')
  }
}

// shared accept fires before mobiGlas is open
let waitCapture: {
  missionId: string
  timer: ReturnType<typeof setTimeout> | null
  cancelled: boolean
  snapNow: () => void
} | null = null

const WAIT_RETRY_MS = 3000
const WAIT_DEADLINE_MS = 40000 // renderer's capture net gives up at 45s, stay under it

function stopWaitCapture(): void {
  if (!waitCapture) return
  waitCapture.cancelled = true
  if (waitCapture.timer) clearTimeout(waitCapture.timer)
  waitCapture = null
  broadcast(IPC.evtOcrWait, { active: false })
}

function startWaitCapture(missionId: string, info: Omit<OcrWaitState, 'active' | 'missionId'>): void {
  stopWaitCapture()
  const state: NonNullable<typeof waitCapture> = {
    missionId,
    timer: null,
    cancelled: false,
    snapNow: () => {}
  }
  waitCapture = state
  broadcast(IPC.evtOcrWait, { ...info, active: true, missionId })
  send(IPC.evtOcrStatus, 'recognizing')
  const deadline = Date.now() + WAIT_DEADLINE_MS
  const attempt = async (force = false): Promise<void> => {
    if (state.cancelled) return
    if (ocrBusy) {
      state.timer = setTimeout(() => void attempt(force), 1000)
      return
    }
    ocrBusy = true
    let result: OcrResult | null = null
    try {
      result = await runOcrTracked()
    } catch {
      // stays null
    } finally {
      ocrBusy = false
    }
    if (state.cancelled) return
    const onScreen = !!result?.ok && result.objectives.length > 0
    if (onScreen || force || Date.now() >= deadline) {
      stopWaitCapture()
      send(IPC.evtOcrResult, {
        ...(result ?? {
          ok: false,
          engine: settings.ocrEngine,
          ms: 0,
          confidence: 0,
          rawText: '',
          objectives: [],
          error: 'screen capture failed'
        }),
        targetMissionId: missionId
      })
      send(IPC.evtOcrStatus, 'idle')
      return
    }
    state.timer = setTimeout(() => void attempt(), WAIT_RETRY_MS)
  }
  state.snapNow = () => {
    if (state.timer) clearTimeout(state.timer)
    void attempt(true)
  }
  state.timer = setTimeout(() => void attempt(), WAIT_RETRY_MS)
}

// let contract panel render first
function scheduleAutoCapture(targetMissionId?: string): void {
  if (!settings.ocrAutoCapture) return
  const delayMs = Math.max(0, settings.ocrCaptureDelay) * 1000
  setTimeout(() => void runOcrAndPush(targetMissionId), delayMs)
}

function registerHotkey(): void {
  globalShortcut.unregisterAll()
  const hotkey = settings.ocrHotkey
  if (!hotkey) return
  try {
    const ok = globalShortcut.register(hotkey, () => void runOcrAndPush())
    if (!ok) console.warn('[ocr] failed to register hotkey:', hotkey)
  } catch (e) {
    console.warn('[ocr] invalid hotkey:', hotkey, e)
  }
}

function startWatcher(): void {
  if (watcher) {
    watcher.stop()
    watcher = null
  }
  const logPath = settings.gameLogPath
  if (!logPath) {
    send(IPC.evtWatcherStatus, {
      connected: false,
      path: null,
      pollIntervalMs: 200,
      channel: settings.gameChannel,
      error: 'No Game.log path configured'
    })
    return
  }

  const channel = channelFromPath(logPath)
  watcher = new LogWatcher(logPath, channel)
  watcher.on('status', (s) => send(IPC.evtWatcherStatus, s))
  watcher.on('accepted', (e, isHauling) => {
    if (isHauling) send(IPC.evtContractAccepted, contractData.enrichAccepted(e))

    // hauling fires from renderer instead
    if (!isHauling && settings.contributeTrainingData) {
      scheduleAutoCapture(undefined)
    }
  })
  watcher.on('objective', (e) => send(IPC.evtObjective, e))
  watcher.on('ended', (e) => send(IPC.evtContractEnded, e))
  watcher.on('paid', (e) => send(IPC.evtContractPaid, e))
  watcher.on('share', (e) => send(IPC.evtContractShare, e))
  watcher.on('game', (e) => game.onLog(e))
  watcher.start()
}

function autoDetectLogPath(): void {
  if (settings.gameLogPath) return
  const installs = detectInstalls()
  const channels = orderChannels(Object.keys(installs))
  if (channels.length === 0) return
  const preferred =
    channels.find((c) => c === settings.gameChannel) ?? channels[0]
  settings = { ...settings, gameLogPath: installs[preferred], gameChannel: preferred }
  saveSettings(settings)
}

function registerIpc(): void {
  ipcMain.handle(IPC.settingsGet, () => settings)

  ipcMain.handle(IPC.settingsSet, (e, patch: Partial<AppSettings>) => {
    const prev = settings
    settings = { ...settings, ...patch, ...forcedSettings() }
    saveSettings(settings)

    if (patch.alwaysOnTop !== undefined && mainWindow) {
      applyAlwaysOnTop(!!patch.alwaysOnTop)
    }
    if (
      patch.overlayScale !== undefined ||
      patch.overlayCorner !== undefined ||
      patch.overlayClickThrough !== undefined
    ) {
      applyOverlay()
    }
    // opacity + scale are drawn in the overlay's own window, so push the new settings there
    if (patch.overlayOpacity !== undefined || patch.overlayScale !== undefined) {
      broadcast(IPC.evtSettings, settings, e.sender.id)
    }
    if (
      patch.gameLogPath !== undefined &&
      patch.gameLogPath !== prev.gameLogPath
    ) {
      startWatcher()
    }
    if (patch.ocrHotkey !== undefined && patch.ocrHotkey !== prev.ocrHotkey) {
      registerHotkey()
    }
    if (patch.gameFeedPassphrase !== undefined) game.feed.setPassphrase(settings.gameFeedPassphrase)
    if (patch.ocrLowMemory !== undefined && patch.ocrLowMemory !== prev.ocrLowMemory) {
      releaseEngine()
    }
    if (
      (patch.gameLogPath !== undefined && patch.gameLogPath !== prev.gameLogPath) ||
      (patch.contractsDataPath !== undefined && patch.contractsDataPath !== prev.contractsDataPath)
    ) {
      contractData.rebuild(settings)
    }
    return settings
  })

  ipcMain.handle(IPC.detectInstalls, () => {
    const installs = detectInstalls()
    return { installs, ordered: orderChannels(Object.keys(installs)) }
  })

  ipcMain.handle(IPC.pickLogFile, async () => {
    if (!mainWindow) return null
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Game.log',
      properties: ['openFile'],
      filters: [{ name: 'Game log', extensions: ['log'] }]
    })
    if (picked.canceled || picked.filePaths.length === 0) return null
    return picked.filePaths[0]
  })

  ipcMain.handle(IPC.exportRunFile, async (_e, payload: { defaultName: string; json: string }) => {
    if (!mainWindow) return null
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: 'Export run',
      defaultPath: payload.defaultName,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (picked.canceled || !picked.filePath) return null
    fs.writeFileSync(picked.filePath, payload.json, 'utf8')
    return picked.filePath
  })

  ipcMain.handle(IPC.manifestLoad, () => loadManifest())
  ipcMain.handle(IPC.manifestSave, (e, doc: ManifestDoc) => {
    saveManifest(doc)
    // sync without looping save back
    broadcast(IPC.evtManifestChanged, doc, e.sender.id)
    return true
  })

  const crewHandlers = {
    status: (up: boolean, error?: string) => send(IPC.evtCrewStatus, { up, error }),
    members: (m: CrewMember[]) => send(IPC.evtCrewMembers, m)
  }
  ipcMain.handle(IPC.crewStart, (_e, name: string) => crew.startCrew(name, crewHandlers))
  ipcMain.handle(IPC.crewJoin, (_e, p: { code: string; name: string }) =>
    crew.joinCrew(p.code, p.name, {
      ...crewHandlers,
      snapshot: (snap: CrewSnapshot) => send(IPC.evtCrewSnapshot, snap)
    })
  )
  ipcMain.handle(IPC.crewLeave, () => crew.leaveCrew())
  ipcMain.handle(IPC.crewEnd, () => crew.endCrew())
  ipcMain.handle(IPC.crewPublish, (_e, snap: Omit<CrewSnapshot, 'rev'>) => crew.publish(snap))

  ipcMain.handle(IPC.compactShow, () => showCompact())
  ipcMain.handle(IPC.compactHide, () => hideCompact())
  ipcMain.handle(IPC.compactResize, (_e, height: number) => {
    compactHeight = Math.round(height)
    positionCompact()
  })
  // mirror loading walkthrough to overlay
  ipcMain.on(IPC.crewMirror, (e, m: CrewMirror) => broadcast(IPC.evtCrewMirror, m, e.sender.id))
  ipcMain.on(IPC.crewMirrorAsk, (e) => broadcast(IPC.evtCrewMirrorAsk, null, e.sender.id))
  ipcMain.on(IPC.loadingStateSet, (e, s: { active: boolean; idx: number }) => {
    broadcast(IPC.evtLoadingState, s, e.sender.id)
  })

  ipcMain.handle(IPC.historyLoad, () => loadHistory())
  ipcMain.handle(IPC.historySave, (_e, doc: HistoryDoc) => {
    saveHistory(doc)
    return true
  })

  ipcMain.handle(IPC.uexGetShips, () => loadCachedRoster())
  ipcMain.handle(IPC.uexGetLocations, () => loadCachedLocations())
  ipcMain.handle(IPC.uexGetCommodities, () => loadCachedCommodities())
  ipcMain.handle(IPC.uexGetGridFaces, () => loadCachedGridFaces())

  ipcMain.handle(IPC.scanSession, () => {
    if (!settings.gameLogPath) return { contracts: [], shares: [] }
    const { contracts, shares } = scanSessionLog(settings.gameLogPath)
    return {
      contracts: contracts.map((c) => ({ ...c, accepted: contractData.enrichAccepted(c.accepted) })),
      shares
    }
  })

  ipcMain.handle(IPC.contractDataStatus, () => contractData.status())
  ipcMain.handle(IPC.contractDataRescan, () => contractData.rebuild(settings))

  ipcMain.handle(IPC.dataRefresh, async () => {
    seedCacheIfNeeded()
    const res = await syncData()
    // seed can move without a repo change
    if (!res.changed) {
      contractData.setOverrides(loadCachedContractOverrides())
      pushRosters()
    }
    return res
  })

  ipcMain.handle(IPC.telemetryStatus, () => telemetry.status())

  ipcMain.handle(IPC.crowdBoxes, (_e, game: string, contract: string) => crowdBoxes.lookup(game, contract))
  ipcMain.on(IPC.crowdVote, (_e, v: CrowdVote) => crowdBoxes.vote(settings, app.getVersion(), v))

  ipcMain.handle(IPC.gameState, () => game.state())

  ipcMain.handle(IPC.watcherStatus, () =>
    watcher ? watcher.status() : {
      connected: false,
      path: settings.gameLogPath || null,
      pollIntervalMs: 200,
      channel: settings.gameChannel,
      error: settings.gameLogPath ? undefined : 'No Game.log path configured'
    }
  )
  ipcMain.handle(IPC.watcherRestart, () => {
    startWatcher()
    return true
  })

  ipcMain.handle(IPC.windowControl, (_e, action: 'minimize' | 'maximize' | 'close') => {
    if (!mainWindow) return
    if (action === 'minimize') mainWindow.minimize()
    else if (action === 'maximize')
      mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()
    else if (action === 'close') mainWindow.close()
  })

  ipcMain.handle(IPC.windowIsMaximized, () => !!mainWindow?.isMaximized())

  ipcMain.handle(IPC.setAlwaysOnTop, (_e, value: boolean) => {
    settings = { ...settings, alwaysOnTop: value }
    saveSettings(settings)
    applyAlwaysOnTop(value)
    return value
  })

  ipcMain.handle(IPC.ocrListDisplays, () => listDisplays())
  ipcMain.handle(IPC.ocrEngineInfo, () => engineInfo(settings))
  ipcMain.handle(IPC.ocrPreview, () => capturePreview(settings))
  ipcMain.handle(IPC.ocrRun, () => runOcrTracked())
  // only for genuinely-new hauling contracts
  ipcMain.on(IPC.ocrRequestCapture, (_e, missionId: unknown, wait: unknown) => {
    const id = typeof missionId === 'string' ? missionId : undefined
    // recapture cancels the wait
    stopWaitCapture()
    if (id && wait && typeof wait === 'object') {
      startWaitCapture(id, wait as Omit<OcrWaitState, 'active' | 'missionId'>)
    } else {
      scheduleAutoCapture(id)
    }
  })
  ipcMain.handle(
    IPC.ocrSaveSample,
    (_e, payload: { sampleId: string; text: string; fields?: Record<string, unknown> }) =>
      saveSample(settings, payload.sampleId, { text: payload.text, fields: payload.fields })
  )

  ipcMain.on(
    IPC.ocrReportAccuracy,
    (_e, p: { attempted: number; edited: number; byField: OcrEditTally }) => {
      if (!p.attempted) return
      const edits = { ...settings.ocrEdits }
      for (const [k, v] of Object.entries(p.byField)) {
        edits[k as keyof OcrEditTally] = (edits[k as keyof OcrEditTally] ?? 0) + v
      }
      settings = {
        ...settings,
        ocrFieldsTotal: (settings.ocrFieldsTotal ?? 0) + p.attempted,
        ocrFieldsEdited: (settings.ocrFieldsEdited ?? 0) + p.edited,
        ocrEdits: edits
      }
      saveSettings(settings)
    }
  )

  ipcMain.handle(IPC.appVersion, () => app.getVersion())

  ipcMain.handle(IPC.messagesGet, () => currentMessages())
  ipcMain.handle(IPC.messageRead, (_e, id: string) => {
    if (typeof id === 'string' && !settings.readMessages.includes(id)) {
      settings = { ...settings, readMessages: [...settings.readMessages, id] }
      saveSettings(settings)
    }
    pushMessages()
  })
  ipcMain.handle(IPC.updaterCheck, async () => {
    await checkForUpdates()
    return true
  })
  ipcMain.handle(IPC.updaterQuitAndInstall, () => {
    quitAndInstall()
    return true
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    loadCachedMessages()
    registerIpc()
    autoDetectLogPath()
    createWindow()
    game.on('change', (s) => broadcast(IPC.evtGameState, s))
    startWatcher()
    game.feed.setPassphrase(settings.gameFeedPassphrase)
    registerHotkey()
    prunePending()

    // stable id, groups uploads by client
    if (!settings.telemetryClientId) {
      settings = { ...settings, telemetryClientId: randomUUID() }
      saveSettings(settings)
    }
    telemetry.init()
    const ships = usageStats.completedShips(loadHistory().entries)
    void usageStats.maybePing(settings, app.getVersion(), ships).then((sentAt) => {
      if (sentAt) {
        settings = { ...settings, lastUsagePingAt: sentAt }
        saveSettings(settings)
      }
    })
    try {
      const data = contractData.rebuild(settings)
      if (data.active) console.log(`[contractData] ${data.titles} contracts, ${data.blueprintContracts} with blueprints`)
    } catch (e) {
      console.warn('[contractData] index build failed:', e)
    }

    // seed bundled, refresh in background
    seedCacheIfNeeded()
    seedOcrModelIfNeeded()
    contractData.setOverrides(loadCachedContractOverrides())
    pushRosters()
    watchGridFacesDev()
    void syncData()
    void syncMessages()
    // new ships land mid-session, no relaunch
    setInterval(() => {
      void syncData()
      void syncMessages()
    }, 1000 * 60 * 15)

    initUpdater(() => mainWindow)
    if (app.isPackaged) {
      // recheck hourly during long sessions
      const RECHECK_MS = 1000 * 60 * 60
      if (settings.autoCheckUpdates) setTimeout(() => void checkForUpdates(), 4000)
      setInterval(() => {
        if (settings.autoCheckUpdates) void checkForUpdates()
      }, RECHECK_MS)
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
  })

  app.on('window-all-closed', () => {
    watcher?.stop()
    game.feed.stop()
    if (process.platform !== 'darwin') app.quit()
  })
}
