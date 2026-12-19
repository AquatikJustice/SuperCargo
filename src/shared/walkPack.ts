import type { CargoGrid } from './cargoGrids'
import { BOX_DIMS } from './boxGeometry'
import type { LoadEvent, Placement, PackBox } from './packer'
import type { LoadSnap } from './loadout'

const FIXTURE = -2 // crates, nothing stacks on them

interface Bay {
  grid: CargoGrid
  occ: Uint8Array
  owner: Int16Array
  slice: Int16Array
  size: Int16Array
  wallHigh: boolean
  used: number
}

const idx = (g: CargoGrid, x: number, y: number, z: number): number => x + z * g.w + y * (g.w * g.l)

// hug the wall, not the aisle
function wallHigh(grid: CargoGrid): boolean {
  const f = grid.faces
  if (!f) return false
  return f['x+'] === 'wall' || f['x-'] === 'aisle'
}

function makeBay(grid: CargoGrid): Bay {
  const n = grid.w * grid.l * grid.h
  return { grid, occ: new Uint8Array(n), owner: new Int16Array(n).fill(-1), slice: new Int16Array(grid.l).fill(-1), size: new Int16Array(n), wallHigh: wallHigh(grid), used: 0 }
}

function canPlace(s: Bay, x: number, y: number, z: number, fw: number, fl: number, fh: number, stop: number): boolean {
  const g = s.grid
  if (x + fw > g.w || z + fl > g.l || y + fh > g.h) return false
  // one destination per depth slice
  for (let dz = 0; dz < fl; dz++) if (s.slice[z + dz] !== -1 && s.slice[z + dz] !== stop) return false
  for (let dy = 0; dy < fh; dy++)
    for (let dz = 0; dz < fl; dz++)
      for (let dx = 0; dx < fw; dx++) if (s.occ[idx(g, x + dx, y + dy, z + dz)]) return false
  // no float, no peel
  if (y > 0) {
    for (let dz = 0; dz < fl; dz++)
      for (let dx = 0; dx < fw; dx++) {
        const b = idx(g, x + dx, y - 1, z + dz)
        if (!s.occ[b] || s.owner[b] !== stop) return false
      }
  }
  return true
}

function fill(s: Bay, p: Placement, owner: number): void {
  const g = s.grid
  for (let dy = 0; dy < p.h; dy++)
    for (let dz = 0; dz < p.l; dz++)
      for (let dx = 0; dx < p.w; dx++) {
        const i = idx(g, p.x + dx, p.y + dy, p.z + dz)
        if (i < 0 || i >= s.occ.length) continue
        s.occ[i] = 1
        s.owner[i] = owner
        s.size[i] = p.box.size
      }
  // crates don't claim slices
  if (owner >= 0) for (let dz = 0; dz < p.l; dz++) if (p.z + dz < g.l) s.slice[p.z + dz] = owner
  s.used += p.w * p.l * p.h
}

type Spot = { x: number; y: number; z: number; fw: number; fl: number }

// columns stack before moving across
function firstFit(s: Bay, fw: number, fl: number, h: number, minZ: number, stop: number): Spot | null {
  const g = s.grid
  for (let z = Math.max(0, minZ); z + fl <= g.l; z++)
    for (let xi = 0; xi < g.w; xi++) {
      const x = s.wallHigh ? g.w - 1 - xi : xi
      for (let y = 0; y + h <= g.h; y++) if (canPlace(s, x, y, z, fw, fl, h, stop)) return { x, y, z, fw, fl }
    }
  return null
}

// no towers of same-size boxes
function supportBigger(s: Bay, x: number, y: number, z: number, fw: number, fl: number, mySize: number): boolean {
  const g = s.grid
  for (let dz = 0; dz < fl; dz++)
    for (let dx = 0; dx < fw; dx++) if (s.size[idx(g, x + dx, y - 1, z + dz)] <= mySize) return false
  return true
}

// lowest layer first keeps tops flat
function firstFitOnTop(s: Bay, fw: number, fl: number, h: number, minZ: number, stop: number, maxZ: number, mySize: number): Spot | null {
  const g = s.grid
  const lim = Math.min(g.l, maxZ)
  for (let y = 1; y + h <= g.h; y++)
    for (let z = Math.max(0, minZ); z + fl <= lim; z++)
      for (let xi = 0; xi < g.w; xi++) {
        const x = s.wallHigh ? g.w - 1 - xi : xi
        if (canPlace(s, x, y, z, fw, fl, h, stop) && supportBigger(s, x, y, z, fw, fl, mySize)) return { x, y, z, fw, fl }
      }
  return null
}

function firstFitBounded(s: Bay, fw: number, fl: number, h: number, minZ: number, stop: number, maxZ: number): Spot | null {
  const g = s.grid
  const lim = Math.min(g.l, maxZ)
  for (let z = Math.max(0, minZ); z + fl <= lim; z++)
    for (let xi = 0; xi < g.w; xi++) {
      const x = s.wallHigh ? g.w - 1 - xi : xi
      for (let y = 0; y + h <= g.h; y++) if (canPlace(s, x, y, z, fw, fl, h, stop)) return { x, y, z, fw, fl }
    }
  return null
}

// wall side packed floor to ceiling
function aisleFlush(s: Bay, spot: { x: number; z: number; fw: number; fl: number }, stop: number): boolean {
  const g = s.grid
  const from = s.wallHigh ? spot.x + spot.fw : 0
  const to = s.wallHigh ? g.w : spot.x
  if (from >= to) return false
  for (let x = from; x < to; x++)
    for (let z = spot.z; z < spot.z + spot.fl; z++)
      for (let y = 0; y < g.h; y++) {
        const i = idx(g, x, y, z)
        if (!s.occ[i] || s.owner[i] !== stop) return false
      }
  return true
}

// wall side fills before the aisle
function findSpot(
  s: Bay,
  w: number,
  l: number,
  h: number,
  minZ: number,
  stop: number,
  size: number
): { x: number; y: number; z: number; fw: number; fl: number; rotated: boolean } | null {
  const g = s.grid
  let blockZ = 0
  for (let z = 0; z < g.l; z++) if (s.slice[z] === stop) blockZ = z + 1

  const onTop = firstFitOnTop(s, w, l, h, minZ, stop, blockZ > 0 ? blockZ : g.l, size)
  if (onTop) return { ...onTop, rotated: false }
  // small fillers don't open fresh floor
  if (w * l <= 4 && blockZ > 0) {
    const inside = firstFitBounded(s, w, l, h, minZ, stop, blockZ)
    if (inside) return { ...inside, rotated: false }
  }

  if (w === l) { const sq = firstFit(s, w, l, h, minZ, stop); return sq ? { ...sq, rotated: false } : null }

  const flat = firstFit(s, l, w, h, minZ, stop)
  const narrow = firstFit(s, w, l, h, minZ, stop)
  if (narrow && aisleFlush(s, narrow, stop)) return { ...narrow, rotated: false }
  if (flat) return { ...flat, rotated: true }
  return narrow ? { ...narrow, rotated: false } : null
}

export interface RunOpts {
  gap?: number
  pins?: ReadonlyMap<string, Placement>
  fixtures?: ReadonlyMap<string, Placement>
}

export function packRun(grids: CargoGrid[], boxes: PackBox[], opts: RunOpts = {}): { homes: Map<string, Placement>; unplaced: PackBox[] } {
  const gap = opts.gap ?? 0
  const bays = grids.filter((g) => g.autoLoad !== false).map(makeBay)
  const byId = new Map(bays.map((b) => [b.grid.id, b]))

  if (opts.fixtures) for (const f of opts.fixtures.values()) { const b = byId.get(f.gridId); if (b) fill(b, f, FIXTURE) }

  const giOf = (gridId: string): number => bays.findIndex((b) => b.grid.id === gridId)
  const homes = new Map<string, Placement>()

  // pins claim their slices first
  const pinnedIds = new Set<string>()
  if (opts.pins)
    for (const [id, p] of opts.pins) {
      const b = byId.get(p.gridId)
      if (!b) continue
      fill(b, p, p.box.stopIdx)
      homes.set(id, p)
      pinnedIds.add(id)
    }

  const byStop = new Map<number, PackBox[]>()
  for (const b of boxes) (byStop.get(b.stopIdx) ?? byStop.set(b.stopIdx, []).get(b.stopIdx)!).push(b)
  const stops = [...byStop.keys()].sort((a, b) => a - b)

  const unplaced: PackBox[] = []
  let frontGi = 0
  let frontZ = 0

  for (const stop of stops) {
    const stopBoxes = byStop.get(stop)!.sort((a, b) => b.size - a.size)
    let endGi = frontGi
    let endZ = frontZ
    const reach = (gi: number, z: number): void => {
      if (gi > endGi || (gi === endGi && z > endZ)) { endGi = gi; endZ = z }
    }

    for (const box of stopBoxes) {
      // already seated, just extend the block
      if (pinnedIds.has(box.id)) {
        const p = homes.get(box.id)!
        reach(giOf(p.gridId), p.z + p.l)
        continue
      }
      const dims = BOX_DIMS[box.size]
      if (!dims) { unplaced.push(box); continue }
      let done = false
      for (let gi = frontGi; gi < bays.length; gi++) {
        const s = bays[gi]
        if (s.grid.maxSize && box.size > s.grid.maxSize) continue
        const minZ = gi === frontGi ? frontZ : 0
        const spot = findSpot(s, dims.w, dims.l, dims.h, minZ, stop, box.size)
        if (!spot) continue
        const p: Placement = { box, gridId: s.grid.id, x: spot.x, y: spot.y, z: spot.z, w: spot.fw, l: spot.fl, h: dims.h, rotated: spot.rotated }
        fill(s, p, stop)
        homes.set(box.id, p)
        reach(gi, spot.z + spot.fl)
        done = true
        break
      }
      if (!done) unplaced.push(box)
    }

    if (endZ + gap < (bays[endGi]?.grid.l ?? 0)) { frontGi = endGi; frontZ = endZ + gap }
    else { frontGi = endGi + 1; frontZ = 0 }
  }

  return { homes, unplaced }
}

export interface WalkOpts {
  loose?: ReadonlySet<string>
  pins?: ReadonlyMap<string, Placement>
  fixtures?: ReadonlyMap<string, Placement>
  gap?: number
}

// drops free room for later pickups
export function walkPack(grids: CargoGrid[], events: LoadEvent[], opts: WalkOpts = {}): { snaps: LoadSnap[]; concessions: never[] } {
  const loose = opts.loose ?? new Set<string>()
  const boxOf = new Map<string, PackBox>()
  for (const ev of events) for (const b of ev.load) if (!boxOf.has(b.id)) boxOf.set(b.id, b)

  const aboard = new Set<string>()
  const snaps: LoadSnap[] = []
  for (const ev of events) {
    for (const id of ev.drop) aboard.delete(id)
    for (const b of ev.load) aboard.add(b.id)
    const onGrid: PackBox[] = []
    const stepLoose: PackBox[] = []
    for (const id of aboard) {
      const box = boxOf.get(id)!
      if (loose.has(id)) stepLoose.push(box)
      else onGrid.push(box)
    }
    const pins = opts.pins && [...opts.pins.keys()].some((id) => aboard.has(id))
      ? new Map([...opts.pins].filter(([id]) => aboard.has(id)))
      : undefined
    const { homes, unplaced } = packRun(grids, onGrid, { gap: opts.gap, pins, fixtures: opts.fixtures })
    const placements: Placement[] = []
    for (const b of onGrid) { const p = homes.get(b.id); if (p) placements.push(p) }
    snaps.push({ placements, unplaced, loose: stepLoose })
  }

  return { snaps, concessions: [] }
}
