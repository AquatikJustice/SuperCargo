// shared between main and preload

export const IPC = {
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  detectInstalls: 'installs:detect',
  pickLogFile: 'dialog:pickLogFile',
  exportRunFile: 'dialog:exportRunFile',

  manifestLoad: 'manifest:load',
  manifestSave: 'manifest:save',

  historyLoad: 'history:load',
  historySave: 'history:save',

  uexGetShips: 'uex:getShips',
  uexGetLocations: 'uex:getLocations',
  uexGetCommodities: 'uex:getCommodities',
  uexGetGridFaces: 'uex:getGridFaces',

  watcherStatus: 'watcher:status',
  watcherRestart: 'watcher:restart',
  gameState: 'game:state',
  scanSession: 'watcher:scanSession',

  windowControl: 'window:control',
  setAlwaysOnTop: 'window:setAlwaysOnTop',
  windowIsMaximized: 'window:isMaximized',

  compactShow: 'compact:show',
  compactHide: 'compact:hide',
  compactResize: 'compact:resize',
  loadingStateSet: 'loading:set',
  crewMirror: 'crew:mirror',
  crewMirrorAsk: 'crew:mirrorAsk',

  ocrListDisplays: 'ocr:listDisplays',
  ocrEngineInfo: 'ocr:engineInfo',
  ocrPreview: 'ocr:preview',
  ocrRun: 'ocr:run',
  ocrSaveSample: 'ocr:saveSample',
  ocrReportAccuracy: 'ocr:reportAccuracy',
  ocrRequestCapture: 'ocr:requestCapture',

  contractDataStatus: 'contractData:status',
  contractDataRescan: 'contractData:rescan',

  dataRefresh: 'data:refresh',

  telemetryStatus: 'telemetry:status',
  crowdBoxes: 'crowd:boxes',
  crowdVote: 'crowd:vote',

  updaterCheck: 'updater:check',
  updaterQuitAndInstall: 'updater:quitAndInstall',

  appVersion: 'app:version',

  messagesGet: 'messages:get',
  messageRead: 'messages:read',

  // push events (main -> renderer)
  evtWatcherStatus: 'evt:watcher:status',
  evtGameState: 'evt:game:state',
  evtContractAccepted: 'evt:contract:accepted',
  evtObjective: 'evt:objective',
  evtContractEnded: 'evt:contract:ended',
  evtContractPaid: 'evt:contract:paid',
  evtContractShare: 'evt:contract:share',
  evtUpdate: 'evt:update',
  evtMessages: 'evt:messages',
  evtOpenCapture: 'evt:openCapture',
  evtShips: 'evt:ships',
  evtLocations: 'evt:locations',
  evtCommodities: 'evt:commodities',
  evtGridFaces: 'evt:gridFaces',
  evtWindowState: 'evt:window:state',
  evtOcrResult: 'evt:ocr:result',
  evtOcrStatus: 'evt:ocr:status',
  evtOcrWait: 'evt:ocr:wait', // shared-accept capture waiting for the contract screen
  crewStart: 'crew:start',
  crewJoin: 'crew:join',
  crewLeave: 'crew:leave',
  crewEnd: 'crew:end',
  crewPublish: 'crew:publish',

  evtManifestChanged: 'evt:manifest:changed', // saved by another window
  evtCompactState: 'evt:compact:state',
  evtLoadingState: 'evt:loading:state', // main window's loading-mode step
  evtCrewMirror: 'evt:crew:mirror', // what a crew member's main window shows
  evtCrewMirrorAsk: 'evt:crew:mirrorAsk', // overlay just opened
  evtCrewSnapshot: 'evt:crew:snapshot', // leader's run, for a crew member to render
  evtCrewStatus: 'evt:crew:status', // crew link up/down
  evtCrewMembers: 'evt:crew:members', // who's actually on the channel
  evtSettings: 'evt:settings' // settings changed, keep the overlay in sync
} as const
