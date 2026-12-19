import type { CargoGrid } from './cargoGrids'
import { packInto, type LoadEvent, type Placement, type PackBox, type Occupied } from './packer'

export interface LoadSnap {
  placements: Placement[]
  unplaced: PackBox[]
  /** off-grid by choice, unlike unplaced */
  loose: PackBox[]
}

export interface LooseGroup {
  commodity: string
  dest: string
  size: number
  count: number
}

export interface LooseSummary {
  groups: LooseGroup[]
  count: number
  scu: number
}

export function looseSummary(boxes: PackBox[]): LooseSummary {
  const by = new Map<string, LooseGroup>()
  for (const b of boxes) {
    const commodity = b.commodity ?? 'Cargo'
    const key = `${commodity}|${b.dest}|${b.size}`
    const g = by.get(key) ?? { commodity, dest: b.dest, size: b.size, count: 0 }
    g.count++
    by.set(key, g)
  }
  const groups = [...by.values()].sort((a, b) => a.dest.localeCompare(b.dest) || b.size - a.size)
  return { groups, count: boxes.length, scu: boxes.reduce((a, b) => a + b.size, 0) }
}

const DEFAULT_EXIT = { axis: 'z' as const, dir: -1 as const }
export const BIG = 24

export interface SetAside {
  count: number
  scu: number
  big: number
  /** movers, lifted out of the way */
  boxes: PackBox[]
  blocked: PackBox[]
}

type Axis = 'x' | 'y' | 'z'
type Way = { axis: Axis; dir: -1 | 1 }

// doors, plus aisles off the floor's axis
function waysOut(g: CargoGrid): Way[] {
  const floorAxis = (g.floor ?? 'y-')[0]
  const ways: Way[] = []
  for (const [face, kind] of Object.entries(g.faces ?? {}))
    if ((kind === 'exit' || kind === 'aisle') && face[0] !== floorAxis)
      ways.push({ axis: face[0] as Axis, dir: face[1] === '+' ? 1 : -1 })
  return ways.length ? ways : [g.exit ?? DEFAULT_EXIT]
}

const span = (p: Placement, axis: Axis): [number, number] =>
  axis === 'x' ? [p.x, p.x + p.w] : axis === 'y' ? [p.y, p.y + p.h] : [p.z, p.z + p.l]

// q blocks p's lane toward w
function inPath(w: Way, p: Placement, q: Placement): boolean {
  for (const a of ['x', 'y', 'z'] as Axis[]) {
    if (a === w.axis) continue
    const [p0, p1] = span(p, a)
    const [q0, q1] = span(q, a)
    if (!(p0 < q1 && q0 < p1)) return false
  }
  return w.dir === -1 ? span(q, w.axis)[0] < span(p, w.axis)[0] : span(q, w.axis)[0] > span(p, w.axis)[0]
}

// counts movers, not the trapped boxes
export function setAsideToUnload(grids: CargoGrid[], placements: Placement[]): SetAside {
  const byGrid = new Map<string, Placement[]>()
  for (const p of placements) (byGrid.get(p.gridId) ?? byGrid.set(p.gridId, []).get(p.gridId)!).push(p)
  const movers = new Map<string, PackBox>()
  const blocked = new Map<string, PackBox>()
  for (const g of grids) {
    const ps = byGrid.get(g.id)
    if (!ps) continue
    const ways = waysOut(g)
    for (const p of ps) {
      let dig: Placement[] | null = null
      for (const w of ways) {
        const path = ps.filter((q) => q !== p && q.box.stopIdx > p.box.stopIdx && inPath(w, p, q))
        if (!dig || path.length < dig.length) dig = path
        if (!dig.length) break
      }
      if (!dig?.length) continue
      blocked.set(p.box.id, p.box)
      for (const q of dig) movers.set(q.box.id, q.box)
    }
  }
  const boxes = [...movers.values()]
  return {
    count: boxes.length,
    scu: boxes.reduce((a, b) => a + b.size, 0),
    big: boxes.filter((b) => b.size >= BIG).length,
    boxes,
    blocked: [...blocked.values()]
  }
}

export interface BucketDecision {
  kind: 'none' | 'digout' | 'overload'
  overloadBoxes: PackBox[]
  digBoxes: PackBox[]
}

// per bucket, never a whole-hold tally
export function bucketDecision(
  setAside: SetAside,
  unplaced: PackBox[],
  loadIds: ReadonlySet<string>
): BucketDecision {
  const overloadBoxes = unplaced.filter((b) => b.objectiveId != null && loadIds.has(b.objectiveId))
  if (overloadBoxes.length) return { kind: 'overload', overloadBoxes, digBoxes: [] }
  const digBoxes = setAside.boxes.filter((b) => b.objectiveId != null && loadIds.has(b.objectiveId))
  return { kind: digBoxes.length ? 'digout' : 'none', overloadBoxes: [], digBoxes }
}

const toOcc = (p: Placement, stopIdx: number): Occupied => ({
  gridId: p.gridId, x: p.x, y: p.y, z: p.z, w: p.w, l: p.l, h: p.h, stopIdx
})

function farDepth(g: CargoGrid, p: Placement): number {
  const e = g.exit ?? DEFAULT_EXIT
  return e.axis === 'z' ? (e.dir === -1 ? p.z + p.l : g.l - p.z) : e.dir === -1 ? p.x + p.w : g.w - p.x
}

function laneShadow(g: CargoGrid, p: Placement): Occupied | null {
  const e = g.exit ?? DEFAULT_EXIT
  const D = Math.min(farDepth(g, p), e.axis === 'z' ? g.l : g.w)
  if (D <= 0) return null
  const base = { gridId: g.id, y: 0, h: g.h, stopIdx: -1 }
  if (e.axis === 'z')
    return e.dir === -1
      ? { ...base, x: p.x, z: 0, w: p.w, l: D }
      : { ...base, x: p.x, z: g.l - D, w: p.w, l: D }
  return e.dir === -1
    ? { ...base, x: 0, z: p.z, w: D, l: p.l }
    : { ...base, x: g.w - D, z: p.z, w: D, l: p.l }
}

export interface ScheduleOpts {
  loose?: ReadonlySet<string>
  pins?: ReadonlyMap<string, Placement>
}

export function packSchedule(grids: CargoGrid[], events: LoadEvent[], opts: ScheduleOpts = {}): LoadSnap[] {
  const { loose, pins } = opts
  const gridById = new Map(grids.map((g) => [g.id, g]))

  const boxOf = new Map<string, PackBox>()
  for (const ev of events) for (const b of ev.load) boxOf.set(b.id, b)

  // aboard window is [load, drop)
  const loadAt = new Map<string, number>()
  const dropAt = new Map<string, number>()
  events.forEach((ev, i) => {
    for (const b of ev.load) if (!loadAt.has(b.id)) loadAt.set(b.id, i)
    for (const id of ev.drop) if (loadAt.has(id) && !dropAt.has(id)) dropAt.set(id, i)
  })
  const loadOf = (id: string): number => loadAt.get(id) ?? 0
  const dropOf = (id: string): number => dropAt.get(id) ?? events.length
  const overlap = (a: string, b: string): boolean =>
    loadOf(a) < dropOf(b) && loadOf(b) < dropOf(a)
  // same stop alone isn't enough
  const contains = (a: string, b: string): boolean => loadOf(a) <= loadOf(b) && dropOf(a) >= dropOf(b)

  const assigned = new Map<string, Placement>()
  if (pins) for (const [id, p] of pins) { const b = boxOf.get(id); if (b) assigned.set(id, { ...p, box: b }) }

  // each unit packs as one block
  const units = new Map<string, PackBox[]>()
  for (const b of boxOf.values()) {
    if (loose?.has(b.id) || pins?.has(b.id)) continue
    const key = `${b.stopIdx}@${loadOf(b.id)}`
    ;(units.get(key) ?? units.set(key, []).get(key)!).push(b)
  }
  const ordered = [...units.values()].sort(
    (a, b) => a[0].stopIdx - b[0].stopIdx || loadOf(a[0].id) - loadOf(b[0].id)
  )

  const seedFor = (bays: CargoGrid[], rep: string, stopIdx: number): Occupied[] => {
    const inBay = new Set(bays.map((g) => g.id))
    const concurrent = [...assigned.values()].filter((p) => inBay.has(p.gridId) && overlap(p.box.id, rep))
    const seed = concurrent.map((p) => toOcc(p, contains(p.box.id, rep) ? stopIdx : -1))
    // keep earlier drops reachable
    for (const p of concurrent) {
      if (p.box.stopIdx >= stopIdx) continue
      const g = gridById.get(p.gridId)
      if (g) { const block = laneShadow(g, p); if (block) seed.push(block) }
    }
    return seed
  }

  const openable = grids.filter((g) => g.autoLoad !== false)
  const open: CargoGrid[] = []
  const fits = (bays: CargoGrid[], rep: string, stopIdx: number, unit: PackBox[]): Placement[] | null => {
    const res = packInto(bays, seedFor(bays, rep, stopIdx), unit)
    return res.unplaced.length ? null : res.placements
  }
  for (const unit of ordered) {
    const rep = unit[0].id
    const stopIdx = unit[0].stopIdx
    // fewest bays, spill across them last
    let placed: Placement[] | null = null
    for (const b of open) if ((placed = fits([b], rep, stopIdx, unit))) break
    if (!placed) {
      const next = openable.find((g) => !open.includes(g))
      if (next) { open.push(next); placed = fits([next], rep, stopIdx, unit) }
    }
    if (!placed) {
      if (!open.length && openable.length) open.push(openable[0])
      for (;;) {
        const res = packInto(open, seedFor(open, rep, stopIdx), unit)
        placed = res.placements
        if (!res.unplaced.length) break
        const next = openable.find((g) => !open.includes(g))
        if (!next) break
        open.push(next)
      }
    }
    for (const p of placed ?? []) assigned.set(p.box.id, p)
  }

  const snaps: LoadSnap[] = []
  for (let i = 0; i < events.length; i++) {
    const placements: Placement[] = []
    const unplaced: PackBox[] = []
    const looseNow: PackBox[] = []
    for (const box of boxOf.values()) {
      if (loadOf(box.id) > i || dropOf(box.id) <= i) continue
      if (loose?.has(box.id)) looseNow.push(box)
      else {
        const p = assigned.get(box.id)
        if (p) placements.push(p)
        else unplaced.push(box)
      }
    }
    snaps.push({ placements, unplaced, loose: looseNow })
  }
  return snaps
}
