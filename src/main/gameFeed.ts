// the game's local telemetry feed; nothing here leaves the PC

import { EventEmitter } from 'node:events'
import * as grpc from '@grpc/grpc-js'
import { fromJSON } from '@grpc/proto-loader'
import schema from './gamefeed/schema.json'
import type { GamePlace, GameState } from '@shared/types'

const ADDRESS = '127.0.0.1:2942'
const RETRY_MS = 5000
// the game locks every caller out for a second after a burst of bad passphrases
const LOCKOUT_MS = 2000
const ETA_SLACK_MS = 2000

export type FeedStatus = GameState['feed']

export interface FeedSnapshot {
  path?: GamePlace[]
  /** when path last changed, so a later log zone can sit under it */
  pathAt?: number
  ship?: { cls: string; name: string }
  seated?: boolean
  landed?: boolean
  qt?: { state: string; dest?: GamePlace; arriveAt?: number }
  shard?: { id: string; name?: string }
}

interface Place {
  id?: string
  display_name?: string
}

interface Frame {
  game?: { debug?: { shard_id?: string; shard_name?: string } }
  actor?: { state?: { locomotion?: string; location?: { hierarchy?: Place[] } } }
  vehicle?: {
    state?: {
      name?: string
      class_name?: string
      flight?: { state?: { is_landed?: boolean } }
      quantum_travel?: { state?: string; destination?: Place; eta_seconds?: number }
    }
  }
}

type Stream = grpc.ClientReadableStream<Frame>
type ServiceClient = grpc.Client & { TelemetryStream: (req: object, meta: grpc.Metadata) => Stream }

const place = (p: Place): GamePlace => ({ id: p.id ?? '', name: p.display_name || p.id || '' })

function serviceClient(): ServiceClient {
  const def = fromJSON(schema as unknown as Parameters<typeof fromJSON>[0], { keepCase: true, longs: String, enums: String, defaults: false, oneofs: false })
  const pkg = grpc.loadPackageDefinition(def) as unknown as {
    sc: { game: { telemetry: { v1: { GameTelemetryService: new (addr: string, creds: grpc.ChannelCredentials) => ServiceClient } } } }
  }
  return new pkg.sc.game.telemetry.v1.GameTelemetryService(ADDRESS, grpc.credentials.createInsecure())
}

export class GameFeed extends EventEmitter {
  status: FeedStatus = 'off'
  snap: FeedSnapshot = {}
  private pass = ''
  private client: ServiceClient | null = null
  private call: Stream | null = null
  private timer: NodeJS.Timeout | null = null
  private sent = ''

  setPassphrase(pass: string): void {
    const p = pass.trim()
    if (p === this.pass && this.status !== 'off') return
    this.pass = p
    this.stop()
    if (p) this.connect()
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const call = this.call
    this.call = null
    call?.cancel()
    this.setStatus('off')
  }

  private setStatus(s: FeedStatus): void {
    if (s === this.status) return
    this.status = s
    this.emit('change')
  }

  private later(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.connect()
    }, ms)
  }

  private connect(): void {
    if (!this.pass || this.call) return
    this.client ??= serviceClient()
    const meta = new grpc.Metadata()
    meta.add('authorization', `Bearer ${this.pass}`)
    const call = this.client.TelemetryStream({}, meta)
    this.call = call
    if (this.status === 'off') this.setStatus('waiting')
    call.on('data', (f: Frame) => {
      if (call !== this.call) return
      this.setStatus('live')
      this.frame(f)
    })
    call.on('error', (e: grpc.ServiceError) => {
      if (call !== this.call) return
      this.call = null
      if (e.code === grpc.status.CANCELLED) return
      if (e.code === grpc.status.UNAUTHENTICATED) {
        // retrying a stale passphrase would lock out the player's other tools too
        this.setStatus('badPassphrase')
        return
      }
      this.setStatus('waiting')
      this.later(e.code === grpc.status.RESOURCE_EXHAUSTED ? LOCKOUT_MS : RETRY_MS)
    })
    call.on('end', () => {
      if (call !== this.call) return
      this.call = null
      this.setStatus('waiting')
      this.later(RETRY_MS)
    })
  }

  private frame(f: Frame): void {
    const next: FeedSnapshot = { ...this.snap }
    const a = f.actor?.state
    if (a) {
      next.seated = a.locomotion === 'ACTOR_LOCOMOTION_STATE_SEATED'
      if (a.location) {
        const path = (a.location.hierarchy ?? []).map(place)
        if (JSON.stringify(path) !== JSON.stringify(this.snap.path ?? [])) next.pathAt = Date.now()
        next.path = path
      }
    }
    // the vehicle section only comes while you control one; the ship stays known after
    const v = f.vehicle?.state
    if (v?.class_name) next.ship = { cls: v.class_name, name: v.name ?? '' }
    next.landed = v ? !!v.flight?.state?.is_landed : undefined
    const q = v?.quantum_travel
    next.qt = q
      ? {
          state: q.state ?? '',
          dest: q.destination ? place(q.destination) : undefined,
          arriveAt: q.eta_seconds != null ? Date.now() + q.eta_seconds * 1000 : undefined
        }
      : undefined
    const d = f.game?.debug
    if (d?.shard_id) next.shard = { id: d.shard_id, name: d.shard_name || undefined }

    // a countdown only needs re-sending when it drifts
    const prevAt = this.snap.qt?.arriveAt
    if (next.qt?.arriveAt && prevAt && Math.abs(next.qt.arriveAt - prevAt) < ETA_SLACK_MS) next.qt.arriveAt = prevAt
    this.snap = next
    const key = JSON.stringify(next)
    if (key === this.sent) return
    this.sent = key
    this.emit('change')
  }
}
