// tails Game.log, resets on rotation

import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import { parseGameLine, parseLine, type LogGameEvent, type MarkerEntry } from './logParser'
import type {
  ContractAcceptedEvent,
  ObjectiveEvent,
  ContractEndedEvent,
  ContractPaidEvent,
  ShareEvent,
  WatcherStatus
} from '@shared/types'

export const POLL_INTERVAL_MS = 200

export interface LogWatcherEvents {
  status: (s: WatcherStatus) => void
  accepted: (e: ContractAcceptedEvent, isHauling: boolean) => void
  objective: (e: ObjectiveEvent) => void
  ended: (e: ContractEndedEvent) => void
  paid: (e: ContractPaidEvent) => void
  share: (e: ShareEvent) => void
  game: (e: LogGameEvent) => void
}

export class LogWatcher extends EventEmitter {
  private path: string
  private channel: string | null
  private timer: NodeJS.Timeout | null = null
  private fd: number | null = null
  private position = 0
  private lastSize = 0
  private lastIno: number | null = null
  private firstOpen = true
  private buffer = ''
  private markers = new Map<string, MarkerEntry>()
  private lastCompleteId = ''
  private connected = false
  private localGeid = ''
  private gameVersion = ''

  constructor(path: string, channel: string | null) {
    super()
    this.path = path
    this.channel = channel
  }

  start(): void {
    this.stop()
    this.tick()
    this.timer = setInterval(() => this.tick(), POLL_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.closeFd()
    this.connected = false
  }

  status(): WatcherStatus {
    return {
      connected: this.connected,
      path: this.path || null,
      pollIntervalMs: POLL_INTERVAL_MS,
      channel: this.channel
    }
  }

  private closeFd(): void {
    if (this.fd !== null) {
      try {
        fs.closeSync(this.fd)
      } catch {
        /* ignore */
      }
      this.fd = null
    }
  }

  private emitStatus(error?: string): void {
    const s = this.status()
    if (error) s.error = error
    this.emit('status', s)
  }

  private setConnected(connected: boolean, error?: string): void {
    if (connected !== this.connected) {
      this.connected = connected
      this.emitStatus(error)
    } else if (error) {
      this.emitStatus(error)
    }
  }

  private tick(): void {
    let st: fs.Stats
    try {
      st = fs.statSync(this.path)
    } catch {
      if (this.fd !== null) {
        this.closeFd()
        this.markers.clear()
        this.lastCompleteId = ''
      }
      this.setConnected(false, 'Game.log not found')
      return
    }

    const rotated =
      this.fd === null ||
      (this.lastIno !== null && st.ino !== 0 && st.ino !== this.lastIno) ||
      st.size < this.lastSize

    if (rotated) {
      if (this.fd !== null) {
        // rotated mid-session, reset parser state
        this.closeFd()
        this.markers.clear()
        this.lastCompleteId = ''
      }
      try {
        this.fd = fs.openSync(this.path, 'r')
      } catch (e) {
        this.setConnected(false, `cannot open Game.log: ${(e as Error).message}`)
        return
      }
      this.lastIno = st.ino || null
      this.buffer = ''
      if (this.firstOpen) {
        // skip existing content, but the login identity sits at the top and left-events need it
        this.primeIdentity(st.size)
        this.primeGame(st.size)
        this.position = st.size
        this.lastSize = st.size
        this.firstOpen = false
      } else {
        this.position = 0
        this.lastSize = 0
      }
    }

    if (st.size > this.position) {
      const length = st.size - this.position
      const chunk = Buffer.alloc(length)
      try {
        const read = fs.readSync(this.fd!, chunk, 0, length, this.position)
        this.position += read
        this.buffer += chunk.subarray(0, read).toString('utf8')
        this.drainBuffer()
      } catch (e) {
        this.setConnected(false, `read failed: ${(e as Error).message}`)
        return
      }
    }

    this.lastSize = st.size
    this.setConnected(true)
  }

  private drainBuffer(): void {
    const nl = this.buffer.lastIndexOf('\n')
    if (nl < 0) return
    const block = this.buffer.slice(0, nl + 1)
    this.buffer = this.buffer.slice(nl + 1)
    for (const raw of block.split(/\r?\n/)) {
      if (!raw) continue
      this.processLine(raw)
    }
  }

  // the tail starts at EOF, so the login block is never replayed; grab the geid from the head once
  private primeIdentity(size: number): void {
    if (this.fd === null) return
    try {
      const head = Buffer.alloc(Math.min(size, 262144))
      const read = fs.readSync(this.fd, head, 0, head.length, 0)
      for (const raw of head.subarray(0, read).toString('utf8').split(/\r?\n/)) {
        const parsed = parseLine(raw, this.markers)
        if (parsed?.kind === 'version') this.gameVersion = parsed.version
        if (parsed?.kind === 'identity') {
          this.localGeid = parsed.geid
          return
        }
      }
    } catch {
      /* left-events fall back to undefined isLocal */
    }
  }

  // where you are and what you flew sit earlier in the log than the tail starts
  private primeGame(size: number): void {
    if (this.fd === null) return
    const chunk = Buffer.alloc(4 << 20)
    let pos = 0
    let rest = ''
    try {
      while (pos < size) {
        const read = fs.readSync(this.fd, chunk, 0, Math.min(chunk.length, size - pos), pos)
        if (!read) break
        pos += read
        const lines = (rest + chunk.subarray(0, read).toString('utf8')).split(/\r?\n/)
        rest = lines.pop() ?? ''
        for (const raw of lines) {
          const parsed = parseGameLine(raw)
          if (parsed?.kind === 'game') this.emit('game', parsed.event)
        }
      }
    } catch {
      /* the live tail fills it in */
    }
  }

  private processLine(line: string): void {
    const parsed = parseLine(line, this.markers)
    if (!parsed) return
    switch (parsed.kind) {
      case 'version':
        this.gameVersion = parsed.version
        break
      case 'accepted':
        this.emit('accepted', { ...parsed.event, gameVersion: this.gameVersion || undefined }, parsed.isHauling)
        break
      case 'objective':
        this.emit('objective', parsed.event)
        break
      case 'ended':
        this.emit('ended', parsed.event)
        break
      case 'completeNotice':
        this.lastCompleteId = parsed.missionId
        break
      case 'awarded':
        if (this.lastCompleteId) {
          this.emit('paid', { missionId: this.lastCompleteId, amount: parsed.amount })
          this.lastCompleteId = ''
        }
        break
      case 'identity':
        this.localGeid = parsed.geid
        break
      case 'game':
        this.emit('game', parsed.event)
        break
      case 'share': {
        const e = parsed.event
        if (e.kind === 'left' && this.localGeid) {
          this.emit('share', { ...e, isLocal: e.actorId === this.localGeid })
        } else {
          this.emit('share', e)
        }
        break
      }
    }
  }
}

export interface LogWatcher {
  on<K extends keyof LogWatcherEvents>(event: K, listener: LogWatcherEvents[K]): this
  emit<K extends keyof LogWatcherEvents>(
    event: K,
    ...args: Parameters<LogWatcherEvents[K]>
  ): boolean
}
