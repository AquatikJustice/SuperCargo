// other players' box breakdowns, asked once per contract type every few hours
import * as fs from 'node:fs'
import * as path from 'node:path'
import { app } from 'electron'
import type { AppSettings, CrowdVote } from '@shared/types'
import { SUPABASE_URL, SUPABASE_KEY } from './telemetry'
import { crowdConfig } from './uex'

const FRESH_MS = 6 * 60 * 60 * 1000

interface Cache {
  /** keyed "game|contract" */
  asked: Record<string, { at: number; answers: Record<string, string> }>
  /** the player's own fixes, they beat the crowd */
  own: Record<string, Record<string, string>>
}

let cache: Cache | null = null
const inflight = new Map<string, Promise<Record<string, string>>>()
// archive can re-fire on lifecycle quirks
const voted = new Set<string>()

const cacheFile = (): string => path.join(app.getPath('userData'), 'crowd-boxes.json')

function load(): Cache {
  if (cache) return cache
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile(), 'utf8')) as Cache
    cache = { asked: c.asked ?? {}, own: c.own ?? {} }
  } catch {
    cache = { asked: {}, own: {} }
  }
  return cache
}

function save(c: Cache): void {
  const now = Date.now()
  for (const [k, v] of Object.entries(c.asked)) if (now - v.at > FRESH_MS) delete c.asked[k]
  try {
    fs.writeFileSync(cacheFile(), JSON.stringify(c))
  } catch (e) {
    console.warn('[crowd] cache write failed:', (e as Error).message)
  }
}

function rpc(fn: string, body: unknown): Promise<Response> {
  return fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  })
}

// the edge cache first; Supabase only if it's down or turns the name away
async function ask(game: string, contract: string, lookupUrl: string): Promise<Response> {
  if (lookupUrl) {
    try {
      const q = `game=${encodeURIComponent(game)}&contract=${encodeURIComponent(contract)}`
      const res = await fetch(`${lookupUrl}/box?${q}`, { signal: AbortSignal.timeout(8000) })
      // an unmarked 429 is the account's daily quota, not this caller
      if (res.ok || (res.status === 429 && res.headers.has('x-box-limit'))) return res
    } catch (e) {
      console.warn('[crowd] edge lookup failed:', (e as Error).message)
    }
  }
  return rpc('box_lookup', { game, contract })
}

export function lookup(game: string, contract: string): Promise<Record<string, string>> {
  const key = `${game}|${contract}`
  const c = load()
  const merged = (): Record<string, string> => ({ ...c.asked[key]?.answers, ...c.own[key] })
  const hit = c.asked[key]
  const cfg = crowdConfig()
  if ((hit && Date.now() - hit.at < FRESH_MS) || !cfg.on) return Promise.resolve(merged())
  let p = inflight.get(key)
  if (!p) {
    p = (async () => {
      try {
        const res = await ask(game, contract, cfg.lookupUrl)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const answers = (await res.json()) as unknown
        if (answers && typeof answers === 'object' && !Array.isArray(answers)) {
          c.asked[key] = { at: Date.now(), answers: answers as Record<string, string> }
          save(c)
        }
      } catch (e) {
        console.warn('[crowd] lookup failed:', (e as Error).message)
      } finally {
        inflight.delete(key)
      }
      return merged()
    })()
    inflight.set(key, p)
  }
  return p
}

export function vote(settings: AppSettings, appVersion: string, v: CrowdVote): void {
  if (!v.lines.length || voted.has(v.missionId)) return
  voted.add(v.missionId)
  const c = load()
  const key = `${v.game}|${v.contract}`
  // other game versions spawn differently
  for (const k of Object.keys(c.own)) if (!k.startsWith(`${v.game}|`)) delete c.own[k]
  const own = (c.own[key] ??= {})
  for (const l of v.lines) own[`${l.commodity}|${l.scu}`] = l.boxes
  save(c)
  if (!settings.telemetryClientId || !crowdConfig().on) return
  rpc('box_vote', {
    client: settings.telemetryClientId,
    app: appVersion,
    game: v.game,
    contract: v.contract,
    mission: v.missionId,
    outcome: v.status,
    votes: v.lines
  })
    .then((res) => {
      if (!res.ok) console.error('[crowd] vote rejected:', res.status)
    })
    .catch((e) => console.error('[crowd] vote failed:', e))
}
