import type { HaulingContract, Location, MarkerPoint } from './types'
import { isSystemDestination } from './contract'
import { normalize } from './fuzzy'
import { sameSystemGateway } from './logLocation'

export interface ResolvedDropoff {
  index: number
  z: number
  location: string | null
  /** >1 means ambiguous (Pyro gates) */
  candidates: string[]
}

// marker z matches exactly; x/y don't join
const Z_EPSILON = 1

// cities share a point with spaceports
export function placeOf<T extends Location | null>(loc: T, locations: Location[]): T {
  if (!loc || typeof loc.z !== 'number') return loc
  const here = locations.filter((l) => l.x === loc.x && l.y === loc.y && l.z === loc.z)
  if (here.length < 2) return loc
  return (here.find((l) => /spaceport/i.test(l.name)) ?? here[0]) as T
}

export function locationByZ(z: number, locations: Location[]): { location: string | null; candidates: string[] } {
  const hits = locations.filter((l) => typeof l.z === 'number' && Math.abs(l.z - z) < Z_EPSILON)
  const places = new Set(hits.map((l) => placeOf(l, locations).name))
  return { location: places.size === 1 ? [...places][0] : null, candidates: hits.map((l) => l.name) }
}

export function resolveDropoffs(dropoffs: MarkerPoint[], locations: Location[]): ResolvedDropoff[] {
  return dropoffs.map((d) => {
    const { location, candidates } = locationByZ(d.z, locations)
    return { index: d.index, z: d.z, location, candidates }
  })
}

const unresolved = (dest: string): boolean => !dest || isSystemDestination(dest)

// only fills when unambiguous, else abstains
export function backfillDestinations(
  destinations: string[],
  dropoffs: MarkerPoint[],
  locations: Location[]
): (string | null)[] {
  const out: (string | null)[] = destinations.map(() => null)
  if (!dropoffs.length || !locations.length) return out

  const resolved = resolveDropoffs(dropoffs, locations)
  const marked = [...new Set(resolved.map((r) => r.location).filter((n): n is string => !!n))]
  const place = (n: string): string => {
    const l = locations.find((x) => normalize(x.name) === normalize(n))
    return normalize(l ? placeOf(l, locations).name : n)
  }
  const taken = new Set(destinations.filter((d) => !unresolved(d)).map(place))
  const leftover = marked.filter((n) => !taken.has(place(n)))
  const holes = destinations.map((d, i) => (unresolved(d) ? i : -1)).filter((i) => i >= 0)

  if (holes.length === 1 && leftover.length === 1) out[holes[0]] = leftover[0]
  return out
}

// Pyro gates share a z
export function resolvePickups(pickups: MarkerPoint[], locations: Location[]): (string | null)[] {
  if (!locations.length) return pickups.map(() => null)
  return [...pickups]
    .sort((a, b) => a.index - b.index)
    .map((p) => locationByZ(p.z, locations).location)
}

// marker slots are per contract
function pickupFill(c: HaulingContract, locations: Location[]): string[] | null {
  if (!c.markerPickups?.length || c.objectives.length !== 1 || c.objectives[0].pickups?.length) return null
  const names = resolvePickups(c.markerPickups, locations)
  return names.every((n): n is string => !!n) ? names : null
}

// bare systems and untagged gateways
export function applyMarkerBackfill(contracts: HaulingContract[], locations: Location[]): HaulingContract[] {
  if (!locations.length) return contracts
  let changed = false
  const next = contracts.map((c) => {
    if (!c.objectives.length) return c
    let objectives = c.objectives
    if (c.markerDropoffs?.length) {
      const fills = backfillDestinations(objectives.map((o) => o.destination), c.markerDropoffs, locations)
      if (fills.some((f) => f !== null)) {
        objectives = objectives.map((o, i) => (fills[i] ? { ...o, destination: fills[i] as string } : o))
      }
    }
    const pickups = pickupFill({ ...c, objectives }, locations)
    if (pickups) objectives = [{ ...objectives[0], pickups }]
    let pickup = pickups?.length === 1 && !c.pickup ? pickups[0] : c.pickup
    const stops = [pickup, ...objectives.flatMap((o) => [o.destination, ...(o.pickups ?? [])])]
    const gate = (n: string): string => sameSystemGateway(n, stops, locations)
    const aligned = objectives.map((o) => {
      const destination = gate(o.destination)
      const ps = o.pickups?.map(gate)
      const moved = destination !== o.destination || ps?.some((p, i) => p !== o.pickups?.[i])
      return moved ? { ...o, destination, pickups: ps } : o
    })
    if (aligned.some((o, i) => o !== objectives[i])) objectives = aligned
    if (pickup) pickup = gate(pickup)
    if (objectives === c.objectives && pickup === c.pickup) return c
    changed = true
    return { ...c, objectives, pickup }
  })
  return changed ? next : contracts
}
