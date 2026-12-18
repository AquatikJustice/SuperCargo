// one row per crew, leader writes, members watch

import * as fs from 'node:fs'
import * as path from 'node:path'
import { app } from 'electron'
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import WebSocket from 'ws'
import type { CrewSnapshot, CrewMember, CrewRole } from '@shared/types'
import { SUPABASE_URL, SUPABASE_KEY } from './telemetry'

const TABLE = 'crews'
// no lookalikes, for anyone retyping it
const ALPHABET = 'BCDFGHJKLMNPQRSTVWXYZ23456789'
const CODE_LEN = 8

let client: SupabaseClient | null = null
let channel: RealtimeChannel | null = null
let code = ''
let rev = 0
let onSnapshot: ((s: CrewSnapshot) => void) | null = null
let onStatus: ((up: boolean, error?: string) => void) | null = null
let onMembers: ((m: CrewMember[]) => void) | null = null

// one anonymous sign-in per install
const authFile = (): string => path.join(app.getPath('userData'), 'crew-auth.json')

function readAuth(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(authFile(), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

function writeAuth(all: Record<string, string>): void {
  try {
    fs.writeFileSync(authFile(), JSON.stringify(all))
  } catch (e) {
    console.warn('[crew] sign-in not saved:', (e as Error).message)
  }
}

const authStore = {
  getItem: (k: string): string | null => readAuth()[k] ?? null,
  setItem: (k: string, v: string): void => writeAuth({ ...readAuth(), [k]: v }),
  removeItem: (k: string): void => {
    const { [k]: _gone, ...rest } = readAuth()
    writeAuth(rest)
  }
}

function db(): SupabaseClient {
  // electron's node 20 has no global WebSocket
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storage: authStore },
      realtime: { transport: WebSocket as unknown as typeof globalThis.WebSocket }
    })
  }
  return client
}

// the tables only answer a signed-in crew
async function signIn(): Promise<boolean> {
  const { data } = await db().auth.getSession()
  if (data.session) return true
  const { error } = await db().auth.signInAnonymously()
  if (error) console.error('[crew] sign-in failed:', error.message)
  return !error
}

function newCode(): string {
  let out = ''
  for (let i = 0; i < CODE_LEN; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
  return out
}

// who's actually connected
function watchPresence(ch: RealtimeChannel): void {
  ch.on('presence', { event: 'sync' }, () => {
    const seen = ch.presenceState<{ name: string; role: CrewRole }>()
    const out: CrewMember[] = []
    for (const [id, entries] of Object.entries(seen)) {
      const e = entries[0]
      if (e) out.push({ id, name: e.name, role: e.role })
    }
    out.sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'leader' ? -1 : 1))
    onMembers?.(out)
  })
}

async function announce(ch: RealtimeChannel, name: string, role: CrewRole): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false
    ch.subscribe((state) => {
      onStatus?.(state === 'SUBSCRIBED', state === 'SUBSCRIBED' ? undefined : String(state))
      if (state === 'SUBSCRIBED') void ch.track({ name: name || (role === 'leader' ? 'Leader' : 'Crew'), role })
      if (!settled && (state === 'SUBSCRIBED' || state === 'CHANNEL_ERROR' || state === 'TIMED_OUT')) {
        settled = true
        resolve()
      }
    })
  })
}

/** null = server unreachable */
export async function startCrew(
  name: string,
  handlers: { members: (m: CrewMember[]) => void; status: (up: boolean, error?: string) => void }
): Promise<string | null> {
  await leaveCrew()
  onMembers = handlers.members
  onStatus = handlers.status
  if (!(await signIn())) return null
  for (let tries = 0; tries < 5; tries++) {
    const candidate = newCode()
    const { error } = await db().from(TABLE).insert({ code: candidate, rev: 0, payload: null })
    if (!error) {
      code = candidate
      rev = 0
      channel = db().channel(`crew:${code}`, { config: { presence: { key: '' } } })
      watchPresence(channel)
      await announce(channel, name, 'leader')
      return code
    }
    // 23505 = code taken, reroll
    if (error.code !== '23505') return null
  }
  return null
}

export async function publish(snapshot: Omit<CrewSnapshot, 'rev'>): Promise<boolean> {
  if (!code) return false
  rev += 1
  const { error } = await db()
    .from(TABLE)
    .update({ rev, payload: { ...snapshot, rev }, updated_at: new Date().toISOString() })
    .eq('code', code)
  onStatus?.(!error, error?.message)
  return !error
}

export async function joinCrew(
  joining: string,
  name: string,
  handlers: {
    snapshot: (s: CrewSnapshot) => void
    status: (up: boolean, error?: string) => void
    members: (m: CrewMember[]) => void
  }
): Promise<{ ok: boolean; error?: string }> {
  await leaveCrew()
  code = joining.trim().toUpperCase()
  onSnapshot = handlers.snapshot
  onStatus = handlers.status
  onMembers = handlers.members

  // membership first, the row's read rule checks it
  const joined = (await signIn()) ? await db().rpc('crew_join', { crew: code }) : null
  if (!joined || joined.error || !joined.data) {
    await leaveCrew()
    return { ok: false, error: joined && !joined.error ? "That crew code doesn't exist" : "Couldn't reach the crew server" }
  }

  // subscribe first or updates slip through the gap
  channel = db()
    .channel(`crew:${code}`, { config: { presence: { key: '' } } })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: TABLE, filter: `code=eq.${code}` }, (msg) => {
      const row = msg.new as { rev?: number; payload?: CrewSnapshot | null }
      if (row.payload) take(row.payload)
      // past realtime's 1 MB cap the payload is dropped, read the row
      else if ((row.rev ?? Infinity) > rev) void readRow()
    })
  watchPresence(channel)
  await announce(channel, name, 'member')

  // catch up; rev check dedupes
  const error = await readRow()
  if (error) {
    await leaveCrew()
    return { ok: false, error }
  }
  return { ok: true }
}

// stale push, ignore
function take(s: CrewSnapshot): void {
  if (s.rev <= rev) return
  rev = s.rev
  onSnapshot?.(s)
}

async function readRow(): Promise<string | null> {
  const { data, error } = await db().from(TABLE).select('payload').eq('code', code).maybeSingle()
  if (error || !data) return error?.message ?? "That crew code doesn't exist"
  if (data.payload) take(data.payload as CrewSnapshot)
  return null
}

export async function leaveCrew(): Promise<void> {
  if (channel) {
    await db().removeChannel(channel)
    channel = null
  }
  code = ''
  rev = 0
  onSnapshot = null
  onStatus = null
  onMembers = null
}

// kills the code for everyone
export async function endCrew(): Promise<void> {
  if (code) await db().from(TABLE).delete().eq('code', code)
  await leaveCrew()
}
