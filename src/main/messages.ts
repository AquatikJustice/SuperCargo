// notes published to data/messages.json on main; matched here, nothing leaves the machine

import * as fs from 'node:fs'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import { app } from 'electron'
import type { AppMessage, AppSettings } from '@shared/types'

const SOURCE = 'https://raw.githubusercontent.com/AquatikJustice/SuperCargo/main/data/messages.json'
const FETCH_TIMEOUT_MS = 12000
const LISTS = ['devices', 'versions', 'apps', 'platforms', 'screens', 'gameRes', 'ships', 'engines'] as const

type Target = Partial<Record<(typeof LISTS)[number], string[]>> & {
  settings?: Record<string, string | number | boolean>
}

interface Published extends AppMessage {
  from?: string
  until?: string
  target?: Target
}

export interface Install {
  clientId: string
  version: string
  exe: string
  platform: string
  screen: string
  gameRes: string
  ships: string[]
  engine: string
  settings: AppSettings
}

let published: Published[] = []

const cachePath = (): string => path.join(app.getPath('userData'), 'messages.json')
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const isTime = (v: unknown): boolean => v === undefined || (typeof v === 'string' && !Number.isNaN(Date.parse(v)))

function isHttps(v: unknown): boolean {
  if (typeof v !== 'string') return false
  try {
    return new URL(v).protocol === 'https:'
  } catch {
    return false
  }
}

// a target key this build doesn't know means the message isn't for it
function isTarget(v: unknown): v is Target {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  for (const [key, value] of Object.entries(v)) {
    if (key === 'settings') {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
      if (!Object.values(value).every((x) => ['string', 'number', 'boolean'].includes(typeof x))) return false
    } else if (!(LISTS as readonly string[]).includes(key) || !isStrings(value)) {
      return false
    }
  }
  return true
}

function isPublished(m: unknown): m is Published {
  if (typeof m !== 'object' || m === null) return false
  const o = m as Record<string, unknown>
  return (
    typeof o.id === 'string' &&
    /^[a-z0-9-]{1,64}$/.test(o.id) &&
    isText(o.title, 120) &&
    isText(o.body, 4000) &&
    (o.link === undefined || isHttps(o.link)) &&
    (o.linkLabel === undefined || isText(o.linkLabel, 40)) &&
    isTime(o.from) &&
    isTime(o.until) &&
    (o.target === undefined || isTarget(o.target))
  )
}

// null when the file is missing or not ours, so the last good copy stays
function parse(text: string): Published[] | null {
  try {
    const doc = JSON.parse(text)
    if (doc?.version !== 1 || !Array.isArray(doc.messages)) return null
    return doc.messages.filter(isPublished)
  } catch {
    return null
  }
}

async function read(source: string): Promise<string | null> {
  if (!/^https?:\/\//i.test(source)) {
    try {
      return fs.readFileSync(source, 'utf8')
    } catch {
      return null
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(source, { signal: controller.signal, headers: { Accept: 'application/json' } })
    return res.ok ? await res.text() : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export function loadCachedMessages(): void {
  try {
    published = parse(fs.readFileSync(cachePath(), 'utf8')) ?? []
  } catch {
    published = []
  }
}

// true when the list was replaced, an empty list included
export async function refreshMessages(): Promise<boolean> {
  const text = await read(process.env.SC_MESSAGES_URL || SOURCE)
  const fresh = text === null ? null : parse(text)
  if (!fresh) return false
  published = fresh
  try {
    fs.writeFileSync(cachePath(), JSON.stringify({ version: 1, messages: fresh }))
  } catch (e) {
    console.warn('[messages] cache write failed:', (e as Error).message)
  }
  return true
}

export function publishedIds(): string[] {
  return published.map((m) => m.id)
}

function glob(pattern: string, value: string): boolean {
  const re = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${re}$`, 'i').test(value)
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
// "SuperCargo Beta.exe" on windows is supercargo-beta on linux
const build = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, '-')

function matches(m: Published, who: Install, now: number): boolean {
  if (m.from && Date.parse(m.from) > now) return false
  if (m.until && Date.parse(m.until) <= now) return false
  const t = m.target
  if (!t) return true
  // salted per message so ids never show up in the public file
  const device = crypto.createHash('sha256').update(`${m.id}:${who.clientId}`, 'utf8').digest('hex').slice(0, 16)
  if (t.devices && !t.devices.some((d) => same(d, device))) return false
  if (t.versions && !t.versions.some((p) => glob(p, who.version))) return false
  // forks keep the package name, only the exe name tells them apart
  if (t.apps && !t.apps.some((a) => build(a) === build(who.exe))) return false
  if (t.platforms && !t.platforms.some((p) => same(p, who.platform))) return false
  if (t.screens && !t.screens.some((s) => same(s, who.screen))) return false
  if (t.gameRes && !t.gameRes.some((s) => same(s, who.gameRes))) return false
  if (t.ships && !t.ships.some((s) => who.ships.some((mine) => same(s, mine)))) return false
  if (t.engines && !t.engines.some((e) => same(e, who.engine))) return false
  if (t.settings) {
    const mine = who.settings as unknown as Record<string, unknown>
    if (!Object.entries(t.settings).every(([key, value]) => mine[key] === value)) return false
  }
  return true
}

export function messagesFor(who: Install, read: string[]): AppMessage[] {
  const now = Date.now()
  return published
    .filter((m) => !read.includes(m.id) && matches(m, who, now))
    .map(({ id, title, body, link, linkLabel }) => ({ id, title, body, link, linkLabel }))
}
