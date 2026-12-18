// game names to the app's rosters; no match = no fill

import type { GameState, Location } from './types'
import type { Ship } from './ships'

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** a roster ship that carries cargo, or null */
export function gameShip(g: GameState, ships: Ship[]): string | null {
  if (!g.ship) return null
  const cls = g.ship.cls.toLowerCase()
  const name = norm(g.ship.name ?? '')
  // class first: editions carry their own names
  const hit = ships.find((s) => s.classes?.some((c) => c.toLowerCase() === cls)) ?? (name ? ships.find((s) => norm(s.name) === name) : undefined)
  return hit && hit.scu > 0 ? hit.name : null
}

const untag = (s: string): string => s.replace(/\s*\([^)]*\)\s*$/, '')
// log ids like Nyx_Levski carry the system up front
const SYSTEM_PREFIX = /^(stanton|pyro|nyx|terra|magnus)\s+/i

/** the deepest place on the path that's in the roster; exact names only */
export function gamePlace(g: GameState, locations: Location[]): string | null {
  const path = g.location?.path ?? []
  for (let i = path.length - 1; i >= 0; i--) {
    for (const raw of [path[i].name, path[i].name.replace(SYSTEM_PREFIX, '')]) {
      const n = norm(raw)
      const hit =
        locations.find((l) => norm(l.name) === n) ??
        locations.find((l) => l.aliases?.some((a) => norm(a) === n)) ??
        locations.find((l) => norm(untag(l.name)) === n)
      if (hit) return hit.name
    }
  }
  return null
}

// pub_use1b_13165946_350 reads "US 350" in chat
export function shardLabel(id: string): string {
  const m = /^[a-z]+_([a-z]+)\d*[a-z]?_\d+_(\d+)$/i.exec(id)
  if (!m) return id
  const r = m[1].toLowerCase()
  const region = r.startsWith('us') ? 'US' : r.startsWith('eu') ? 'EU' : r.startsWith('apse') ? 'APSE' : r.startsWith('ap') ? 'APE' : r.toUpperCase()
  return `${region} ${m[2]}`
}
