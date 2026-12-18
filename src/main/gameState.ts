// nothing unless the player turned the feed on; Game.log only fills its gaps

import { EventEmitter } from 'node:events'
import { GameFeed } from './gameFeed'
import type { LogGameEvent } from './logParser'
import type { GamePlace, GameState } from '@shared/types'

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

export class GameInfo extends EventEmitter {
  readonly feed = new GameFeed()
  // a site from the log holds until the next sector_/cluster_ line takes you out of it
  private site?: GamePlace & { at: number }
  private ship?: { cls: string; at: number }
  private shard?: string
  private sent = ''

  constructor() {
    super()
    this.feed.on('change', () => this.changed())
  }

  onLog(e: LogGameEvent): void {
    switch (e.kind) {
      case 'zone':
        this.site = e.site ? { id: e.id, name: e.name, at: e.at } : undefined
        break
      case 'shard':
        this.shard = e.id
        break
      case 'pilotLeft':
        this.ship = { cls: e.cls, at: e.at }
        break
      case 'quit':
        this.site = undefined
        this.ship = undefined
        this.shard = undefined
        break
    }
    this.changed()
  }

  state(): GameState {
    const live = this.feed.status === 'live'
    const f = live ? this.feed.snap : {}
    const s: GameState = { feed: this.feed.status }
    if (s.feed === 'off') return s

    if (f.path?.length) {
      const path = [...f.path]
      const site = this.site
      // feed stops at the planet for outposts, a later log site nests under it
      if (site && site.at >= (f.pathAt ?? 0) && !path.some((p) => p.id === site.id || norm(p.name) === norm(site.name))) {
        path.push({ id: site.id, name: site.name })
      }
      s.location = { path, source: 'feed' }
    } else if (this.site) {
      s.location = { path: [{ id: this.site.id, name: this.site.name }], source: 'log' }
    }

    if (f.ship) s.ship = { cls: f.ship.cls, name: f.ship.name || undefined, source: 'feed' }
    else if (this.ship) s.ship = { cls: this.ship.cls, source: 'log' }

    if (live) {
      s.seated = f.seated
      s.landed = f.landed
      s.qt = f.qt
    }

    const id = f.shard?.id ?? this.shard
    if (id) s.shard = { id, name: f.shard?.id === id ? f.shard.name : undefined }
    return s
  }

  private changed(): void {
    const s = this.state()
    const key = JSON.stringify(s)
    if (key === this.sent) return
    this.sent = key
    this.emit('change', s)
  }
}
