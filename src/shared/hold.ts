// one hold model for feasibility, grid, and walk; boxes only contend when aboard windows overlap

import type { CargoGrid } from './cargoGrids'
import type { BayDir } from './types'
import { BOX_DIMS } from './boxGeometry'
import type { PackBox, Placement, LoadEvent } from './packer'
import type { LoadSnap } from './loadout'

const NEVER = 1 << 29

export interface Frame {
  exit: { axis: 'x' | 'z'; dir: -1 | 1 }
  /** face cargo rests on; stacking grows away from it. Default 'y-' */
  floor?: 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'
}

export interface HoldOpts {
  loose?: ReadonlySet<string>
  pins?: ReadonlyMap<string, Placement>
  /** permanent crates: aboard the whole run, packer never stacks on them */
  fixtures?: ReadonlyMap<string, Placement>
  /** prev plan's placements; a box that still fits its old spot keeps it, no re-deal on re-plan */
  prev?: ReadonlyMap<string, Placement>
  /** empty cells kept between different-stop blocks while space allows */
  gap?: number
  frames?: ReadonlyMap<string, Frame>
  /** harness hook: called with a reason each time a prev-keep fails */
  debug?: (msg: string) => void
}

export interface UnitVerdict {
  stop: number
  load: number
  ok: boolean
  boxes: PackBox[]
  reason?: 'space'
}

export interface Concession {
  boxId: string
  /** peel = out of drop order, needs lift-outs; flank = pins a neighbor (game bug); build = buried, dig-out */
  kind: 'peel' | 'flank' | 'build'
}

export interface HoldProofs {
  floatOk: boolean
  buildOk: boolean
  extractOk: boolean
  issues: string[]
}

export interface HoldPlan {
  snaps: LoadSnap[]
  verdicts: UnitVerdict[]
  concessions: Concession[]
  proofs: HoldProofs
}

type Axis = 'x' | 'y' | 'z'

// bay-local frame: d exit-inward, c across, y off the floor face; each maps to a grid axis, optional flip
interface BayCtx {
  idx: number
  grid: CargoGrid
  cw: number
  dl: number
  h: number
  cross: Axis
  /** c measured from the axis plus face */
  crossFlip: boolean
  depth: Axis
  /** exit sits at the axis plus face */
  depthFlip: boolean
  up: Axis
  /** floor sits at the axis plus face, so up runs minus */
  upFlip: boolean
  /** stacks hug the high side of the cross axis */
  wallHigh: boolean
  /** aisle or side door on the low/high side */
  openLo: boolean
  openHi: boolean
  /** second door at the far end */
  openFar: boolean
  /** alone in its hold group */
  solo?: boolean
}

function markSolo(bays: BayCtx[]): void {
  for (const b of bays) b.solo = !bays.some((o) => o !== b && (o.grid.group ?? -1) === (b.grid.group ?? -1))
}

const axisLen = (g: CargoGrid, a: Axis): number => (a === 'x' ? g.w : a === 'y' ? g.h : g.l)

function wallIsHigh(grid: CargoGrid, cross: Axis): boolean {
  const f = grid.faces
  if (!f) return false
  const hi = f[`${cross}+` as keyof typeof f]
  const lo = f[`${cross}-` as keyof typeof f]
  return hi === 'wall' || lo === 'aisle'
}

interface Slot {
  box: PackBox
  bay: number
  c: number
  d: number
  y: number
  cw: number
  dl: number
  h: number
  load: number
  drop: number
  stop: number
  anchor: boolean
  /** placed by the user's hand: physics binds it, zoning aesthetics don't */
  pinned?: boolean
  /** permanent crate: blocks like an anchor but its top is never support */
  fixture?: boolean
}

function bayCtx(grid: CargoGrid, idx: number, frame?: Frame): BayCtx {
  const exit = frame?.exit ?? grid.exit ?? { axis: 'z' as const, dir: -1 as const }
  const floor = frame?.floor ?? grid.floor ?? 'y-'
  let up = floor[0] as Axis
  let upFlip = floor[1] === '+'
  // exit through the floor axis can't carry a horizontal peel; keep the default deck
  if (exit.axis === up) {
    up = 'y'
    upFlip = false
  }
  const depth = exit.axis
  const cross = (['x', 'y', 'z'] as Axis[]).find((a) => a !== up && a !== depth)!
  const open = (face: BayDir): boolean => grid.faces?.[face] === 'aisle' || grid.faces?.[face] === 'exit'
  return {
    idx,
    grid,
    cw: axisLen(grid, cross),
    dl: axisLen(grid, depth),
    h: axisLen(grid, up),
    cross,
    crossFlip: false,
    depth,
    depthFlip: exit.dir === 1,
    up,
    upFlip,
    wallHigh: wallIsHigh(grid, cross),
    openLo: open(`${cross}-`),
    openHi: open(`${cross}+`),
    openFar: open(`${depth}${exit.dir === 1 ? '-' : '+'}`)
  }
}

// canonical (c,d,y) <-> grid (x,y,z): each writes one grid axis, flipped when its face sits on the plus side
function toPlacement(b: BayCtx, s: Slot): Placement {
  const dims = BOX_DIMS[s.box.size]
  const pos = { x: 0, y: 0, z: 0 }
  const ext = { x: 0, y: 0, z: 0 }
  const put = (axis: Axis, at: number, size: number, flip: boolean): void => {
    pos[axis] = flip ? axisLen(b.grid, axis) - (at + size) : at
    ext[axis] = size
  }
  put(b.cross, s.c, s.cw, b.crossFlip)
  put(b.depth, s.d, s.dl, b.depthFlip)
  put(b.up, s.y, s.h, b.upFlip)
  return {
    box: s.box,
    gridId: b.grid.id,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    w: ext.x,
    l: ext.z,
    h: ext.y,
    rotated: !!dims && ext.x !== dims.w
  }
}

function fromPlacement(b: BayCtx, p: Placement, load: number, drop: number, anchor: boolean): Slot {
  const pos = { x: p.x, y: p.y, z: p.z }
  const ext = { x: p.w, y: p.h, z: p.l }
  const get = (axis: Axis, flip: boolean): { at: number; size: number } => ({
    at: flip ? axisLen(b.grid, axis) - (pos[axis] + ext[axis]) : pos[axis],
    size: ext[axis]
  })
  const c = get(b.cross, b.crossFlip)
  const d = get(b.depth, b.depthFlip)
  const y = get(b.up, b.upFlip)
  return {
    box: p.box,
    bay: b.idx,
    c: c.at,
    d: d.at,
    y: y.at,
    cw: c.size,
    dl: d.size,
    h: y.size,
    load,
    drop,
    stop: anchor ? -1 : p.box.stopIdx,
    anchor
  }
}

const spans = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1
const cellsClash = (a: Slot, b: Slot): boolean =>
  spans(a.c, a.c + a.cw, b.c, b.c + b.cw) && spans(a.d, a.d + a.dl, b.d, b.d + b.dl) && spans(a.y, a.y + a.h, b.y, b.y + b.h)
const laneClash = (a: Slot, b: Slot): boolean =>
  spans(a.c, a.c + a.cw, b.c, b.c + b.cw) && spans(a.y, a.y + a.h, b.y, b.y + b.h)
const windowsOverlap = (a: Slot, b: Slot): boolean => a.load < b.drop && b.load < a.drop
const containsWindow = (a: Slot, b: Slot): boolean => a.load <= b.load && a.drop >= b.drop
// one-bay holds share rows, not columns
const sharesRow = (bay: BayCtx, t: Slot, r: Slot): boolean =>
  !r.anchor && r.stop !== t.stop && spans(t.d, t.d + t.dl, r.d, r.d + r.dl) && (!bay.solo || spans(t.c, t.c + t.cw, r.c, r.c + r.cw))

// straight run to an open side at its own level
function sideClear(bay: BayCtx, r: Slot, others: Slot[]): boolean {
  if (!bay.openLo && !bay.openHi) return false
  const row = others.filter((q) => spans(q.d, q.d + q.dl, r.d, r.d + r.dl) && spans(q.y, q.y + q.h, r.y, r.y + r.h))
  return (bay.openLo && !row.some((q) => q.c < r.c)) || (bay.openHi && !row.some((q) => q.c > r.c))
}

const farClear = (bay: BayCtx, r: Slot, others: Slot[]): boolean =>
  bay.openFar && !others.some((q) => laneClash(q, r) && q.d > r.d)

// out of order is ok with another way out
function leavesAround(bay: BayCtx, rivals: Slot[], t: Slot, r: Slot, pad: number): boolean {
  if (spans(t.d - pad, t.d + t.dl + pad, r.d, r.d + r.dl)) return false
  const first = r.drop < t.drop ? r : t
  const staying = rivals.concat(t).filter((q) => q !== first && q.load < first.drop && q.drop > first.drop)
  return sideClear(bay, first, staying) || farClear(bay, first, staying)
}

interface Relax {
  build?: boolean
  peel?: boolean
  flank?: boolean
  /** side aisles and far doors count as ways out */
  aside?: boolean
}

// mirrors findSpot's strict rung, keep in lockstep; pinned rival binds physically only, no ordering
function fits(bay: BayCtx, rivals: Slot[], t: Slot, gap: number, aboardAtLoad: Slot[], keep = false, relax: Relax = {}): boolean {
  if (rivals.some((r) => cellsClash(t, r))) return false
  if (t.y > 0)
    for (let dc = 0; dc < t.cw; dc++)
      for (let dd = 0; dd < t.dl; dd++) {
        const under = rivals.find(
          (r) =>
            r.y + r.h === t.y &&
            t.c + dc >= r.c && t.c + dc < r.c + r.cw &&
            t.d + dd >= r.d && t.d + dd < r.d + r.dl
        )
        if (
          !under ||
          !(
            (under.anchor && !under.fixture) ||
            ((under.stop === t.stop || under.pinned) && containsWindow(under, t) && under.box.size >= t.box.size)
          )
        )
          return false
      }
  if (!relax.peel)
    for (const r of rivals) {
      if (!r.pinned && sharesRow(bay, t, r)) return false
      if (!laneClash(t, r) || (r.pinned && keep)) continue
      const pad = r.stop !== t.stop ? gap : 0
      const inWay = (r.drop < t.drop && r.d + r.dl + pad > t.d) || (r.drop > t.drop && t.d + t.dl + pad > r.d)
      if (inWay && !(relax.aside && leavesAround(bay, rivals, t, r, pad))) return false
    }
  if (!relax.build && !canInsert(bay, aboardAtLoad, t, !!relax.aside)) return false
  if (!relax.build && !relax.flank && makesSandwich(bay, rivals, t, !!relax.aside)) return false
  return true
}

// wall side packs solid before aisle fills; rides a bigger box before floor; last delivery scans from far wall
function scanSpot(
  bay: BayCtx,
  rivals: Slot[],
  probe: Slot,
  gap: number,
  d0: number,
  deep: boolean,
  region?: { c0: number; c1: number; d1: number }
): Slot | null {
  const dims = BOX_DIMS[probe.box.size]
  if (!dims) return null
  if (bay.grid.maxSize && probe.box.size > bay.grid.maxSize) return null
  const aboardAtLoad = rivals.filter((r) => r.load < probe.load && r.drop > probe.load)
  const size = probe.box.size
  // wall-floored bay: cross axis points skyward, turning would stand the box on end
  const canTurn = !(dims.w === dims.l || bay.cross === 'y')
  const cLo = region?.c0 ?? 0
  const cHi = region?.c1 ?? bay.cw
  const dHi = region?.d1 ?? bay.dl
  const across = cHi - cLo

  let blockEnd = d0
  for (const r of rivals) if (!r.anchor && r.stop === probe.stop) blockEnd = Math.max(blockEnd, r.d + r.dl)
  const capped = blockEnd > d0 ? Math.min(blockEnd, dHi) : dHi

  const wallC = (cwf: number, i: number): number => (bay.wallHigh ? cHi - cwf - i : cLo + i)
  const underAt = (c: number, d: number, y: number): Slot | undefined =>
    rivals.find((r) => r.y + r.h === y && c >= r.c && c < r.c + r.cw && d >= r.d && d < r.d + r.dl)

  // never auto-rest on another stop's cargo; fits() allows it for pinned, hand-moves only
  const ownSupport = (t: Slot): boolean => {
    if (t.y === 0) return true
    for (let dd = 0; dd < t.dl; dd++)
      for (let dc = 0; dc < t.cw; dc++) {
        const u = underAt(t.c + dc, t.d + dd, t.y)
        if (u && !u.anchor && u.stop !== t.stop) return false
      }
    return true
  }
  // packer never relaxes this for pins
  const sliceOwn = (t: Slot): boolean => !rivals.some((r) => sharesRow(bay, t, r))
  const test = (c: number, d: number, y: number, cwf: number, dlf: number): Slot | null => {
    if (c < cLo || c + cwf > cHi || d < d0 || d + dlf > dHi || y + dims.h > bay.h) return null
    const t: Slot = { ...probe, bay: bay.idx, c, d, y, cw: cwf, dl: dlf, h: dims.h }
    return fits(bay, rivals, t, gap, aboardAtLoad) && ownSupport(t) && sliceOwn(t) ? t : null
  }

  // every cell under the footprint is a strictly bigger box of this stop
  const onBigger = (c: number, d: number, y: number, cwf: number, dlf: number): boolean => {
    for (let dd = 0; dd < dlf; dd++)
      for (let dc = 0; dc < cwf; dc++) {
        const u = underAt(c + dc, d + dd, y)
        if (!u || u.fixture || u.stop !== probe.stop || u.box.size <= size) return false
      }
    return true
  }

  // wall side beside a deep box packed solid to its depth, floor to ceiling
  const aisleFlush = (t: Slot): boolean => {
    const from = bay.wallHigh ? t.c + t.cw : cLo
    const to = bay.wallHigh ? cHi : t.c
    if (from >= to) return false
    for (let cc = from; cc < to; cc++)
      for (let dd = t.d; dd < t.d + t.dl; dd++)
        for (let yy = 0; yy < bay.h; yy++)
          if (!rivals.some((r) => r.stop === t.stop && cc >= r.c && cc < r.c + r.cw && dd >= r.d && dd < r.d + r.dl && yy >= r.y && yy < r.y + r.h))
            return false
    return true
  }

  // ride a strictly bigger box, lowest flat gaps across the block first
  const onTop = (cwf: number, dlf: number): Slot | null => {
    for (let y = 1; y + dims.h <= bay.h; y++)
      for (let d = d0; d + dlf <= capped; d++)
        for (let i = 0; i + cwf <= across; i++) {
          const c = wallC(cwf, i)
          if (onBigger(c, d, y, cwf, dlf)) { const t = test(c, d, y, cwf, dlf); if (t) return t }
        }
    return null
  }

  // wall column stacks up, then across toward the aisle, then a row deeper
  const firstFit = (cwf: number, dlf: number, dEnd: number): Slot | null => {
    const span: number[] = []
    for (let d = d0; d + dlf <= dEnd; d++) span.push(d)
    if (deep) span.reverse()
    for (const d of span)
      for (let i = 0; i + cwf <= across; i++) {
        const c = wallC(cwf, i)
        for (let y = 0; y + dims.h <= bay.h; y++) { const t = test(c, d, y, cwf, dlf); if (t) return t }
      }
    return null
  }

  // ride a bigger box first, keeping its own long side deep before turning
  { const s = onTop(dims.w, dims.l); if (s) return s }
  if (canTurn) { const s = onTop(dims.l, dims.w); if (s) return s }

  // either way round, whichever firstFit would reach first
  const sooner = (a: Slot | null, b: Slot | null): Slot | null => {
    if (!a || !b) return a ?? b
    if (a.d !== b.d) return (deep ? a.d > b.d : a.d < b.d) ? a : b
    const off = (t: Slot): number => (bay.wallHigh ? cHi - t.c - t.cw : t.c - cLo)
    if (off(a) !== off(b)) return off(a) < off(b) ? a : b
    return a.y <= b.y ? a : b
  }

  // a small filler stays inside the block instead of opening fresh depth
  if (dims.w * dims.l <= 4 && blockEnd > d0) {
    const s = sooner(firstFit(dims.w, dims.l, capped), canTurn ? firstFit(dims.l, dims.w, capped) : null)
    if (s) return s
  }

  if (!canTurn) return firstFit(dims.w, dims.l, dHi)

  // turn across the wall; deep box drops into the aisle only once the wall's solid to its depth
  const turned = firstFit(dims.l, dims.w, dHi)
  const narrow = firstFit(dims.w, dims.l, dHi)
  if (narrow && aisleFlush(narrow)) return narrow
  if (turned) return turned
  return narrow
}

// slide in or lower in; overhead cargo blocks
function canInsert(bay: BayCtx, aboard: Slot[], t: Slot, aside = true): boolean {
  if (!aboard.some((r) => laneClash(t, r) && r.d < t.d)) return true
  if (aside && (sideClear(bay, t, aboard) || farClear(bay, t, aboard))) return true
  return !aboard.some(
    (r) => spans(r.c, r.c + r.cw, t.c, t.c + t.cw) && spans(r.d, r.d + r.dl, t.d, t.d + t.dl) && r.y >= t.y + t.h
  )
}

const NO_KEY: number[] = new Array(8).fill(Infinity)

const beats = (a: number[], b: number[]): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]
  return false
}

const touches = (a: Slot, b: Slot): boolean => {
  const oc = spans(a.c, a.c + a.cw, b.c, b.c + b.cw)
  const od = spans(a.d, a.d + a.dl, b.d, b.d + b.dl)
  const oy = spans(a.y, a.y + a.h, b.y, b.y + b.h)
  const tc = a.c + a.cw === b.c || b.c + b.cw === a.c
  const td = a.d + a.dl === b.d || b.d + b.dl === a.d
  const ty = a.y + a.h === b.y || b.y + b.h === a.y
  return (tc && od && oy) || (td && oc && oy) || (ty && oc && od)
}

// game bug: flanked box won't release; don't complete a flank pair around a box leaving before t
function makesSandwich(bay: BayCtx, rivals: Slot[], t: Slot, aside: boolean): boolean {
  const side = (a: Slot, b: Slot, onC: boolean, lo: boolean): boolean => {
    const touch = onC
      ? (lo ? a.c + a.cw === b.c : a.c === b.c + b.cw) && spans(a.d, a.d + a.dl, b.d, b.d + b.dl)
      : (lo ? a.d + a.dl === b.d : a.d === b.d + b.dl) && spans(a.c, a.c + a.cw, b.c, b.c + b.cw)
    return touch && spans(a.y, a.y + a.h, b.y, b.y + b.h)
  }
  for (const r of rivals) {
    if (!r.anchor && r.drop >= t.drop) continue
    for (const onC of [true, false]) {
      const tLo = side(t, r, onC, true)
      const tHi = side(t, r, onC, false)
      if (!tLo && !tHi) continue
      const otherSide = (lo: boolean): boolean =>
        rivals.some((q) => q !== r && (q.anchor || q.drop > r.drop) && side(q, r, onC, lo))
      if (!((tLo && (tHi || otherSide(false))) || (tHi && otherSide(true)))) continue
      // pinched cargo can go out the side now
      const staying = (): Slot[] => rivals.concat(t).filter((q) => q !== r && q.load < r.drop && q.drop > r.drop)
      if (aside && !onC && !r.anchor && sideClear(bay, r, staying())) continue
      return true
    }
  }
  return false
}

// lowest legal resting spot for one box in one bay, or null
function findSpot(
  bay: BayCtx,
  rivals: Slot[],
  probe: Slot,
  cwf: number,
  dlf: number,
  hf: number,
  gap: number,
  relax: Relax,
  zone: number,
  deep?: boolean
): { slot: Slot; key: number[] } | null {
  let best: Slot | null = null
  let bestKey = NO_KEY
  if (bay.grid.maxSize && probe.box.size > bay.grid.maxSize) return null
  const aboardAtLoad = rivals.filter((r) => r.load < probe.load && r.drop > probe.load)
  // only footprint rivals clash or support
  const t: Slot = { ...probe, bay: bay.idx, c: 0, d: 0, y: 0, cw: cwf, dl: dlf, h: hf }
  const foot: Slot[] = []
  const tops: number[] = [0]
  for (let c = 0; c + cwf <= bay.cw; c++) {
    for (let d = 0; d + dlf <= bay.dl; d++) {
      t.c = c
      t.d = d
      let nf = 0
      let nt = 1
      for (const r of rivals) {
        if (!spans(c, c + cwf, r.c, r.c + r.cw) || !spans(d, d + dlf, r.d, r.d + r.dl)) continue
        foot[nf++] = r
        const top = r.y + r.h
        let i = 0
        while (i < nt && tops[i] < top) i++
        if (i < nt && tops[i] === top) continue
        for (let j = nt; j > i; j--) tops[j] = tops[j - 1]
        tops[i] = top
        nt++
      }
      for (let k = 0; k < nt; k++) {
        const y = tops[k]
        if (y + hf > bay.h) break
        t.y = y
        let clash = false
        for (let i = 0; i < nf && !clash; i++) clash = spans(y, y + hf, foot[i].y, foot[i].y + foot[i].h)
        if (clash) continue
        if (y > 0) {
          // only rests on its own stop's boxes (or anchors) for the whole window, never a smaller one
          let held = true
          for (let dc = 0; dc < cwf && held; dc++)
            for (let dd = 0; dd < dlf && held; dd++) {
              let under: Slot | undefined
              for (let i = 0; i < nf && !under; i++) {
                const r = foot[i]
                if (r.y + r.h === y && c + dc >= r.c && c + dc < r.c + r.cw && d + dd >= r.d && d + dd < r.d + r.dl) under = r
              }
              if (
                !under ||
                !(
                  (under.anchor && !under.fixture) ||
                  (under.stop === t.stop && containsWindow(under, t) && under.box.size >= t.box.size)
                )
              )
                held = false
            }
          if (!held) continue
        }
        let ok = true
        // pinned or not, outranks a dig concession
        for (const r of rivals)
          if (sharesRow(bay, t, r)) { ok = false; break }
        if (ok && !relax.peel)
          for (const r of rivals) {
            if (!laneClash(t, r)) continue
            const pad = r.stop !== t.stop ? gap : 0
            // earlier drop nearer the exit, or another way out
            const inWay = (r.drop < t.drop && r.d + r.dl + pad > t.d) || (r.drop > t.drop && t.d + t.dl + pad > r.d)
            if (inWay && !(relax.aside && leavesAround(bay, rivals, t, r, pad))) { ok = false; break }
          }
        if (ok && !relax.build && !canInsert(bay, aboardAtLoad, t, !!relax.aside)) ok = false
        if (ok && !relax.build && !relax.flank && makesSandwich(bay, rivals, t, !!relax.aside)) ok = false
        if (!ok) continue
        // floor's scarce: stack high before claiming new floor; ties at equal depth go to the row-filling orientation
        let contacts = 0
        for (const r of rivals) if (r.stop === t.stop && touches(t, r)) contacts++
        const glued = contacts ? 0 : 1
        // keep smalls off the wall-side tops, that's where the next unit's column lands
        const hugHigh = cwf * dlf <= 4 && y > 0 ? !bay.wallHigh : bay.wallHigh
        const cWall = hugHigh ? bay.cw - (t.c + cwf) : t.c
        // final delivery anchors at the far wall, shallow-packing would strand it mid-bay
        const dKey = deep ? bay.dl - (t.d + dlf) : t.d
        // smalls prefer contact over the rim; bigs stay pure geometry, contact-chasing there wastes space
        const wallKiss = (bay.wallHigh ? t.c + cwf === bay.cw : t.c === 0) ? 1 : 0
        const snug = probe.box.size <= 4 && contacts ? -(contacts + wallKiss) : 0
        const key = [t.d >= zone ? 0 : 1, glued, y === 0 ? cwf * dlf : 0, t.y, dKey, dlf, snug, cWall]
        if (beats(key, bestKey)) {
          best = { ...t }
          bestKey = key
        }
        break
      }
    }
  }
  return best ? { slot: best, key: bestKey } : null
}

const unitOrder = (a: PackBox, b: PackBox): number =>
  b.size - a.size || (a.bucketId ?? '').localeCompare(b.bucketId ?? '')

function bestFace(
  bay: BayCtx,
  rivals: Slot[],
  probe: Slot,
  gap: number,
  relax: Relax,
  deep?: boolean
): { slot: Slot; key: number[] } | null {
  const dims = BOX_DIMS[probe.box.size]
  if (!dims) return null
  // the unit's reserved depth zone starts past every co-aboard earlier delivery
  let zone = 0
  for (const s of rivals) if (!s.anchor && s.drop < probe.drop) zone = Math.max(zone, s.d + s.dl)
  // wall-floored bay: cross axis points skyward, so long side stays on the level depth axis
  const faces: Array<[number, number]> =
    dims.w === dims.l || bay.cross === 'y' ? [[dims.w, dims.l]] : [[dims.w, dims.l], [dims.l, dims.w]]
  let best: { slot: Slot; key: number[] } | null = null
  for (const [cwf, dlf] of faces) {
    const s = findSpot(bay, rivals, probe, cwf, dlf, dims.h, gap, relax, zone, deep)
    if (s && (!best || beats(s.key, best.key))) best = s
  }
  return best
}

function seatBoxes(
  cfg: BayCtx[],
  slots: Slot[],
  unit: PackBox[],
  load: number,
  drop: number,
  gap: number,
  deep?: boolean
): Slot[] | null {
  const placed: Slot[] = []
  const rivalsOf = rivalsByBay(cfg, slots, load, drop)
  for (const box of [...unit].sort(unitOrder)) {
    const probe: Slot = { box, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0, load, drop, stop: box.stopIdx, anchor: false }
    // best spot across every bay, not first-fit; a spilled box prefers gluing to its own stack next door
    let got: { slot: Slot; key: number[] } | null = null
    for (const bay of cfg) {
      const s = bestFace(bay, rivalsOf.get(bay.idx)!, probe, gap, {}, deep)
      if (s && (!got || beats(s.key, got.key))) got = s
    }
    if (!got) return null
    placed.push(got.slot)
    if (windowsOverlap(got.slot, probe)) rivalsOf.get(got.slot.bay)?.push(got.slot)
  }
  return placed
}

// one load window per unit
function rivalsByBay(bays: BayCtx[], slots: Slot[], load: number, drop: number): Map<number, Slot[]> {
  const out = new Map<number, Slot[]>(bays.map((b) => [b.idx, []]))
  for (const s of slots) if (s.load < drop && load < s.drop) out.get(s.bay)?.push(s)
  return out
}

// whole unit, one bay set, no concessions; seat once to pick the bay, rebuild with the wall scanner
function seatUnit(
  cfg: BayCtx[],
  slots: Slot[],
  unit: PackBox[],
  load: number,
  drop: number,
  gap: number,
  shaping: boolean,
  deep: boolean
): Slot[] | null {
  const first = seatBoxes(cfg, slots, unit, load, drop, gap, deep)
  if (!first || !shaping) return first
  // later pickups continue the section the first pickup started, plugging holes instead of opening fresh wall
  const byBay = new Map<number, PackBox[]>()
  for (const s of first) (byBay.get(s.bay) ?? byBay.set(s.bay, []).get(s.bay)!).push(s.box)
  const placed: Slot[] = []
  const rivalsOf = rivalsByBay(cfg, slots, load, drop)
  for (const [bayIdx, subset] of byBay) {
    const bay = cfg.find((b) => b.idx === bayIdx)!
    let d0 = Math.min(...first.filter((s) => s.bay === bayIdx).map((s) => s.d))
    for (const s of slots) if (s.bay === bayIdx && !s.anchor && s.stop === unit[0].stopIdx) d0 = Math.min(d0, s.d)
    const rivals = rivalsOf.get(bayIdx)!
    for (const box of [...subset].sort(unitOrder)) {
      const probe: Slot = { box, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0, load, drop, stop: box.stopIdx, anchor: false }
      const got = scanSpot(bay, rivals, probe, gap, d0, deep)
      if (!got) return first
      placed.push(got)
      if (windowsOverlap(got, probe)) rivals.push(got)
    }
  }
  return placed
}

function packRegion(
  bay: BayCtx,
  rivals: Slot[],
  unit: PackBox[],
  load: number,
  drop: number,
  gap: number,
  d0: number,
  region: { c0: number; c1: number; d1: number }
): Slot[] | null {
  const placed: Slot[] = []
  for (const box of [...unit].sort(unitOrder)) {
    const probe: Slot = { box, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0, load, drop, stop: box.stopIdx, anchor: false }
    const got = scanSpot(bay, rivals.concat(placed), probe, gap, d0, false, region)
    if (!got) return null
    placed.push(got)
  }
  return placed
}

// rows from the door, a block per stop from the wall
function seatBlock(bay: BayCtx, slots: Slot[], unit: PackBox[], load: number, drop: number, gap: number, row: number): Slot[] | null {
  const rivals = slots.filter((s) => s.bay === bay.idx && s.load < drop && load < s.drop)
  const cells = unit.reduce((n, b) => n + b.size, 0)
  const depth = Math.min(row, bay.dl)
  for (let d0 = 0; d0 < bay.dl; d0 += depth) {
    const d1 = Math.min(bay.dl, d0 + depth)
    const used = new Array<boolean>(bay.cw).fill(false)
    // same stop's later pickup grows its block
    for (const r of rivals)
      if (r.stop !== unit[0].stopIdx && spans(r.d, r.d + r.dl, d0, d1)) for (let c = r.c; c < r.c + r.cw; c++) used[c] = true
    const runs: Array<[number, number]> = []
    for (let c = 0; c < bay.cw; ) {
      if (used[c]) { c++; continue }
      let e = c
      while (e < bay.cw && !used[e]) e++
      runs.push([c, e])
      c = e
    }
    if (bay.wallHigh) runs.reverse()
    for (const [a, b] of runs) {
      for (const end of d1 < bay.dl ? [d1, bay.dl] : [d1]) {
        for (let w = Math.max(1, Math.ceil(cells / ((end - d0) * bay.h))); w <= b - a; w++) {
          const c0 = bay.wallHigh ? b - w : a
          if (end > d1 && c0 > 0 && c0 + w < bay.cw) continue
          const got = packRegion(bay, rivals, unit, load, drop, gap, d0, { c0, c1: c0 + w, d1: end })
          if (!got) continue
          const lo = Math.min(...got.map((s) => s.c))
          const hi = Math.max(...got.map((s) => s.c + s.cw))
          // only boxes at a row end run deeper
          if (end > d1 && got.some((s) => s.d + s.dl > d1) && lo > 0 && hi < bay.cw) continue
          // flanked blocks won't release; keep drop order
          const dLo = Math.min(...got.map((s) => s.d))
          const dHi = Math.max(...got.map((s) => s.d + s.dl))
          const outOfOrder = rivals.some((r) => {
            if (r.anchor || r.stop === unit[0].stopIdx || !spans(r.d, r.d + r.dl, dLo, dHi)) return false
            const wallSide = bay.wallHigh ? r.c >= hi : r.c + r.cw <= lo
            const farSide = bay.wallHigh ? r.c + r.cw <= lo : r.c >= hi
            return (wallSide && r.drop > drop) || (farSide && r.drop < drop)
          })
          if (outOfOrder) continue
          return got
        }
      }
    }
  }
  return null
}

// per-box escalation: clean spot anywhere, then out-of-order, then buried
function seatConceding(
  bays: BayCtx[],
  open: BayCtx[],
  slots: Slot[],
  unit: PackBox[],
  load: number,
  drop: number,
  gap: number,
  shaping: boolean,
  deep: boolean
): { placed: Slot[]; conceded: Concession[]; failed: PackBox[] } {
  const rungs: Array<{ gap: number; relax: Relax; kind?: Concession['kind'] }> = [
    { gap, relax: {} },
    ...(gap > 0 ? [{ gap: 0, relax: {} }] : []),
    // door order first; an aisle only before conceding
    { gap: 0, relax: { aside: true } },
    { gap: 0, relax: { peel: true, aside: true }, kind: 'peel' as const },
    { gap: 0, relax: { peel: true, flank: true, aside: true }, kind: 'flank' as const },
    { gap: 0, relax: { peel: true, flank: true, build: true, aside: true }, kind: 'build' as const }
  ]
  const placed: Slot[] = []
  const conceded: Concession[] = []
  const failed: PackBox[] = []
  const strict = rungs.filter((r) => !r.kind)
  const lift = rungs.filter((r) => r.kind === 'peel')
  const pin = rungs.filter((r) => r.kind === 'flank')
  const dig = rungs.filter((r) => r.kind === 'build')
  const stop = unit[0].stopIdx
  // keep a stop's cargo together: bays already holding this stop come first
  const affinity = (list: BayCtx[]): BayCtx[] => {
    const has = (b: BayCtx): boolean => slots.some((s) => s.bay === b.idx && s.stop === stop)
    return list.filter(has).concat(list.filter((b) => !has(b)))
  }
  const rivalsOf = rivalsByBay(bays, slots, load, drop)
  for (const box of [...unit].sort(unitOrder)) {
    const probe: Slot = { box, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0, load, drop, stop: box.stopIdx, anchor: false }
    let got: Slot | null = null
    let kind: Concession['kind'] | undefined
    const attempt = (bayList: BayCtx[], rungList: typeof rungs): boolean => {
      for (const rung of rungList)
        for (const bay of bayList) {
          const rivals = rivalsOf.get(bay.idx)!
          // scanner finds a spot whenever one exists; deep stays off relaxed rungs, it traded placements for the anchor
          const s =
            shaping && !rung.kind && !rung.relax.aside
              ? scanSpot(bay, rivals, probe, rung.gap, 0, deep)
              : bestFace(bay, rivals, probe, rung.gap, rung.relax)?.slot ?? null
          if (s) {
            got = s
            kind = rung.kind
            if (!open.includes(bay)) open.push(bay)
            if (windowsOverlap(s, probe)) rivals.push(s)
            return true
          }
        }
      return false
    }
    const order = (): BayCtx[] => affinity(open).concat(bays.filter((b) => !open.includes(b)))
    attempt(order(), strict) || attempt(order(), lift) || attempt(order(), pin) || attempt(order(), dig)
    if (!got) {
      failed.push(box)
      continue
    }
    placed.push(got)
    if (kind) conceded.push({ boxId: box.id, kind })
  }
  return { placed, conceded, failed }
}

interface Strand {
  id: string
  blockers: string[]
}

// can this drop set physically come out, given the flanking bug; unloads before loads, same-step pickups clear
function extractIssues(bays: BayCtx[], slots: Slot[], step: number): Strand[] {
  const aboard = slots.filter((s) => s.load < step && s.drop > step)
  const leaving = slots.filter((s) => s.drop === step)
  const out = new Set<Slot>()
  const present = (): Slot[] => aboard.concat(leaving).filter((s) => !out.has(s))
  const whyStuck = (r: Slot, others: Slot[]): string[] | null => {
    const blockers = new Set<string>()
    const bay = bays[r.bay]
    const aside = sideClear(bay, r, others)
    if (others.some((q) => laneClash(q, r) && q.d < r.d) && !aside && !farClear(bay, r, others)) {
      // blocked at its level; lifts out the top unless something hangs over it
      const overCol = others.filter(
        (q) => spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && spans(q.d, q.d + q.dl, r.d, r.d + r.dl) && q.y >= r.y + r.h
      )
      if (overCol.length) {
        for (const q of overCol) blockers.add(q.box.id)
        for (const q of others) if (spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && q.d < r.d) blockers.add(q.box.id)
      }
    }
    for (const q of others)
      if (q.y === r.y + r.h && spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && spans(q.d, q.d + q.dl, r.d, r.d + r.dl))
        blockers.add(q.box.id)
    const besides = (lo: boolean, onC: boolean): Slot[] =>
      others.filter((q) => {
        const touch = onC
          ? (lo ? q.c + q.cw === r.c : q.c === r.c + r.cw) && spans(q.d, q.d + q.dl, r.d, r.d + r.dl)
          : (lo ? q.d + q.dl === r.d : q.d === r.d + r.dl) && spans(q.c, q.c + q.cw, r.c, r.c + r.cw)
        return touch && spans(q.y, q.y + q.h, r.y, r.y + r.h)
      })
    for (const onC of [true, false]) {
      const lo = besides(true, onC)
      const hi = besides(false, onC)
      if (lo.length && hi.length && (onC || !aside)) for (const q of lo.concat(hi)) blockers.add(q.box.id)
    }
    return blockers.size ? [...blockers] : null
  }
  for (;;) {
    const rest = leaving.filter((s) => !out.has(s))
    if (!rest.length) return []
    let moved = false
    const strands: Strand[] = []
    for (const r of rest) {
      const others = present().filter((q) => q !== r && q.bay === r.bay)
      const why = whyStuck(r, others)
      if (!why) {
        out.add(r)
        moved = true
        break
      }
      strands.push({ id: r.box.id, blockers: why })
    }
    if (!moved) return strands
  }
}

// live fit oracle for the route walk; same physics as planHold but clean/lift-tier only, no dig concessions
export interface OracleJob {
  id: number
  dest: number
  boxes: number[]
}

export interface HoldOracle {
  canTake(jobs: OracleJob[], rankOf: (dest: number) => number, dropping?: ReadonlySet<number>): boolean
  /** joinPrev keeps this take on the same stop as the previous one */
  take(jobs: OracleJob[], rankOf: (dest: number) => number, joinPrev?: boolean): boolean
  release(jobIds: number[]): void
}

const FUT = 1 << 20

export function holdOracle(grids: CargoGrid[], fixtures?: ReadonlyMap<string, Placement>): HoldOracle {
  const bays = grids.filter((g) => g.autoLoad !== false).map((g, i) => bayCtx(g, i))
  let slots: Slot[] = []
  if (fixtures) {
    const byId = new Map(bays.map((b) => [b.grid.id, b]))
    for (const [, p] of fixtures) {
      const bay = byId.get(p.gridId)
      if (!bay) continue
      const s = fromPlacement(bay, p, -1, NEVER, true)
      s.fixture = true
      slots.push(s)
    }
  }
  const byJob = new Map<number, Slot[]>()
  let seq = 0
  const rungs: Array<{ gap: number; relax: Relax }> = [
    { gap: 0, relax: {} },
    { gap: 0, relax: { aside: true } },
    { gap: 0, relax: { peel: true, aside: true } }
  ]

  const placeAll = (
    jobs: OracleJob[],
    rankOf: (dest: number) => number,
    dropping?: ReadonlySet<number>
  ): Slot[][] | null => {
    const gone = new Set<Slot>()
    if (dropping) for (const id of dropping) for (const s of byJob.get(id) ?? []) gone.add(s)
    const work = slots.filter((s) => !gone.has(s))
    for (const s of work) if (!s.anchor) s.drop = FUT + rankOf(s.stop)
    const placed: Slot[][] = []
    for (const job of jobs) {
      const mine: Slot[] = []
      const sizes = [...job.boxes].sort((a, b) => b - a)
      const drop = FUT + rankOf(job.dest)
      const rivalsOf = rivalsByBay(bays, work, seq, drop)
      for (let k = 0; k < sizes.length; k++) {
        const box: PackBox = { id: `o${job.id}#${k}`, size: sizes[k], color: '', dest: '', stopIdx: job.dest }
        const probe: Slot = {
          box, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0,
          load: seq, drop, stop: job.dest, anchor: false
        }
        let got: Slot | null = null
        outer: for (const rung of rungs)
          for (const bay of bays) {
            got = bestFace(bay, rivalsOf.get(bay.idx)!, probe, rung.gap, rung.relax)?.slot ?? null
            if (got) break outer
          }
        if (!got) return null
        work.push(got)
        mine.push(got)
        if (windowsOverlap(got, probe)) rivalsOf.get(got.bay)?.push(got)
      }
      placed.push(mine)
    }
    return placed
  }

  return {
    canTake: (jobs, rankOf, dropping) => placeAll(jobs, rankOf, dropping) !== null,
    take(jobs, rankOf, joinPrev) {
      const placed = placeAll(jobs, rankOf)
      if (!placed) return false
      if (!joinPrev) seq++
      jobs.forEach((job, i) => {
        byJob.set(job.id, placed[i])
        slots.push(...placed[i])
      })
      return true
    },
    release(jobIds) {
      const gone = new Set<Slot>()
      for (const id of jobIds) {
        for (const s of byJob.get(id) ?? []) gone.add(s)
        byJob.delete(id)
      }
      slots = slots.filter((s) => !gone.has(s))
    }
  }
}

/** Stor-All crates as the fixtures input planHold and holdOracle take */
export function fixtureMap(
  crates: ReadonlyArray<{ id: string; size: number; gridId: string; x: number; y: number; z: number; w: number; l: number; h: number }>
): Map<string, Placement> {
  return new Map(
    crates.map((c) => [
      c.id,
      {
        box: { id: c.id, size: c.size, color: '', dest: '', stopIdx: -1 },
        gridId: c.gridId,
        x: c.x, y: c.y, z: c.z,
        w: c.w, l: c.l, h: c.h,
        rotated: false
      }
    ])
  )
}

export function planHold(grids: CargoGrid[], events: LoadEvent[], opts: HoldOpts = {}): HoldPlan {
  const { loose, pins, fixtures, prev, gap = 0, frames, debug } = opts
  const openable = grids.filter((g) => g.autoLoad !== false)
  const bays = openable.map((g, i) => bayCtx(g, i, frames?.get(g.id)))
  markSolo(bays)
  const bayById = new Map(bays.map((b) => [b.grid.id, b]))

  const boxOf = new Map<string, PackBox>()
  for (const ev of events) for (const b of ev.load) boxOf.set(b.id, b)
  const loadAt = new Map<string, number>()
  const dropAt = new Map<string, number>()
  events.forEach((ev, i) => {
    for (const b of ev.load) if (!loadAt.has(b.id)) loadAt.set(b.id, i)
    for (const id of ev.drop) if (loadAt.has(id) && !dropAt.has(id)) dropAt.set(id, i)
  })
  const loadOf = (id: string): number => loadAt.get(id) ?? 0
  const dropOf = (id: string): number => dropAt.get(id) ?? events.length

  const units = new Map<string, PackBox[]>()
  for (const b of boxOf.values()) {
    if (loose?.has(b.id) || pins?.has(b.id)) continue
    const key = `${b.stopIdx}@${loadOf(b.id)}`
    ;(units.get(key) ?? units.set(key, []).get(key)!).push(b)
  }
  // earliest deliveries claim the shallow space first
  let ordered = [...units.values()].sort(
    (a, b) => dropOf(a[0].id) - dropOf(b[0].id) || loadOf(a[0].id) - loadOf(b[0].id)
  )
  // boxes the prev plan couldn't seat stay at the back of the line, else they blink into a spot a drag just freed
  if (prev?.size) {
    const had = (u: PackBox[]): boolean => u.some((b) => prev.has(b.id))
    ordered = ordered.filter(had).concat(ordered.filter((u) => !had(u)))
  }
  const lastDrop = ordered.length ? dropOf(ordered[ordered.length - 1][0].id) : -1

  interface PassResult {
    slots: Slot[]
    byBox: Map<string, Slot>
    verdicts: UnitVerdict[]
    concessions: Concession[]
    kept: Set<string>
  }
  const runPass = (queue: PackBox[][], shaping: boolean, row = 0): PassResult => {
    const slots: Slot[] = []
    const byBox = new Map<string, Slot>()
    const kept = new Set<string>()
    if (fixtures)
      for (const [, p] of fixtures) {
        const bay = bayById.get(p.gridId)
        if (!bay) continue
        const s = fromPlacement(bay, p, -1, NEVER, true)
        s.fixture = true
        slots.push(s)
      }
    if (pins)
      for (const [id, p] of pins) {
        const bay = bayById.get(p.gridId)
        if (!bay) continue
        const box = boxOf.get(id) ?? p.box
        const s = fromPlacement(bay, { ...p, box }, boxOf.has(id) ? loadOf(id) : 0, boxOf.has(id) ? dropOf(id) : NEVER, !boxOf.has(id))
        if (!s.anchor) s.pinned = true
        slots.push(s)
        byBox.set(box.id, s)
      }
    const open: BayCtx[] = []
    const verdicts: UnitVerdict[] = []
    const concessions: Concession[] = []
    for (const unit of queue) {
      const load = loadOf(unit[0].id)
      const drop = dropOf(unit[0].id)
      const stop = unit[0].stopIdx
      const deep = drop === lastDrop
      // a box that still fits its old spot keeps it; only displaced boxes re-seat
      let rest = unit
      if (prev) {
        rest = []
        // floor first: a kept box's supporter has to be back before its support check runs
        for (const box of [...unit].sort((a, b) => (prev.get(a.id)?.y ?? 0) - (prev.get(b.id)?.y ?? 0))) {
          const pl = prev.get(box.id)
          const bay = pl ? bayById.get(pl.gridId) : undefined
          if (pl && bay) {
            const t = fromPlacement(bay, { ...pl, box }, load, drop, false)
            const rivals = slots.filter((s) => s.bay === bay.idx && windowsOverlap(s, t))
            const support = rivals.filter((r) => r.load < load && r.drop > load)
            // a prior concession keeps on the same terms, else every conceded box re-deals each re-plan
            let seat: Slot | null = null
            let cost: Concession['kind'] | null = null
            const tiers: Array<[Relax, Concession['kind'] | null]> = [
              [{}, null],
              [{ aside: true }, null],
              [{ peel: true, aside: true }, 'peel'],
              [{ peel: true, flank: true, aside: true }, 'flank'],
              [{ peel: true, flank: true, build: true, aside: true }, 'build']
            ]
            for (const [rx, kind] of tiers)
              if (fits(bay, rivals, t, gap, support, true, rx)) {
                seat = t
                cost = kind
                break
              }
            // supporter left: settle straight down in its own column before the ladder relocates it
            for (let y = 0; !seat && y < t.y; y++) {
              const s2 = { ...t, y }
              if (fits(bay, rivals, s2, gap, support, true, { aside: true })) seat = s2
            }
            if (seat) {
              slots.push(seat)
              byBox.set(box.id, seat)
              kept.add(box.id)
              if (cost) concessions.push({ boxId: box.id, kind: cost })
              continue
            }
            if (debug) {
              const clash = rivals.find((r) => cellsClash(t, r))
              const row = rivals.find((r) => !r.pinned && sharesRow(bay, t, r))
              const lane = rivals.find((r) => !(r.pinned) && laneClash(t, r) && ((r.drop < t.drop && r.d + r.dl > t.d) || (r.drop > t.drop && t.d + t.dl > r.d)) && !leavesAround(bay, rivals, t, r, 0))
              const why = clash
                ? `clash ${clash.box.id}${clash.pinned ? '(pin)' : ''}@stop${clash.stop}`
                : row
                  ? `row ${row.box.id}@stop${row.stop}`
                  : lane
                    ? `lane ${lane.box.id}@stop${lane.stop}`
                    : !canInsert(bay, support, t)
                      ? 'insert'
                      : makesSandwich(bay, rivals, t, true)
                        ? 'sandwich'
                        : 'support'
              debug(`keep-fail ${box.id} stop=${stop} c${t.c} d${t.d} y${t.y}: ${why}`)
            }
          }
          rest.push(box)
        }
        if (!rest.length) {
          verdicts.push({ stop, load, ok: true, boxes: unit })
          continue
        }
      }
      // whole unit clean, then fresh bay, then spilled, then per-box concessions; bays already holding this stop count as home
      const has = (b: BayCtx): boolean => slots.some((s) => s.bay === b.idx && s.stop === stop)
      const homes = open
        .filter(has)
        .concat(bays.filter((b) => !open.includes(b) && has(b)))
        .concat(open.filter((b) => !has(b)))
      let placed: Slot[] | null = null
      const seat = (cfg: BayCtx[]): Slot[] | null =>
        row && shaping && cfg.length === 1 && cfg[0].solo
          ? seatBlock(cfg[0], slots, rest, load, drop, gap, row)
          : seatUnit(cfg, slots, rest, load, drop, gap, shaping, deep)
      for (const b of homes) if ((placed = seat([b]))) break
      if (!placed) {
        // final delivery opens the smallest bay that fits whole, else it hogs the big bay's rows a mid-run stop needed
        const fresh = bays.filter((b) => !open.includes(b))
        if (deep) fresh.sort((a, b) => a.cw * a.dl * a.h - b.cw * b.dl * b.h)
        for (const next of deep ? fresh : fresh.slice(0, 1))
          if ((placed = seat([next]))) {
            open.push(next)
            break
          }
      }
      if (!placed) placed = seat(open)
      if (placed) {
        slots.push(...placed)
        for (const s of placed) byBox.set(s.box.id, s)
        verdicts.push({ stop, load, ok: true, boxes: unit })
      } else {
        const got = seatConceding(bays, open, slots, rest, load, drop, gap, shaping, deep)
        slots.push(...got.placed)
        for (const s of got.placed) byBox.set(s.box.id, s)
        concessions.push(...got.conceded)
        if (got.failed.length) verdicts.push({ stop, load, ok: false, boxes: got.failed, reason: 'space' })
        else verdicts.push({ stop, load, ok: true, boxes: unit })
      }
    }
    return { slots, byBox, verdicts, concessions, kept }
  }

  const homeless = (p: PassResult): number => p.verdicts.reduce((a, v) => a + (v.ok ? 0 : v.boxes.length), 0)
  // most window-constrained cargo shouldn't go last; on homeless boxes, retry with their units placed first
  const solve = (shaping: boolean, row = 0): PassResult => {
    let pass = runPass(ordered, shaping, row)
    if (pass.verdicts.some((v) => !v.ok)) {
      const failedKeys = new Set(pass.verdicts.filter((v) => !v.ok).map((v) => `${v.stop}@${v.load}`))
      const promoted = ordered
        .filter((u) => failedKeys.has(`${u[0].stopIdx}@${loadOf(u[0].id)}`))
        .concat(ordered.filter((u) => !failedKeys.has(`${u[0].stopIdx}@${loadOf(u[0].id)}`)))
      const retry = runPass(promoted, shaping, row)
      if (
        homeless(retry) < homeless(pass) ||
        (homeless(retry) === homeless(pass) && retry.concessions.length < pass.concessions.length)
      )
        pass = retry
    }
    return pass
  }

  // blocks win unless they cost boxes
  const soloDepth = (p: PassResult): number =>
    Math.max(0, ...p.slots.filter((s) => !s.anchor && bays[s.bay]?.solo).map((s) => s.d + s.dl))
  const stuck = (p: PassResult): number => {
    const conceded = new Set(p.concessions.map((c) => c.boxId))
    const steps = new Set<number>()
    for (const s of p.slots) if (!s.anchor && s.drop < events.length) steps.add(s.drop)
    let n = 0
    for (const step of steps)
      n += extractIssues(bays, p.slots, step).filter((st) => !conceded.has(st.id) && !st.blockers.some((b) => conceded.has(b))).length
    return n
  }
  const grade = (p: PassResult): number[] => [homeless(p), stuck(p), p.concessions.length]
  let pass = solve(true)
  if (bays.some((b) => b.solo)) {
    const sides = new Set<number>()
    for (const b of boxOf.values()) {
      const dims = BOX_DIMS[b.size]
      if (dims) sides.add(dims.w).add(dims.l)
    }
    let best: { p: PassResult; key: number[] } | null = null
    for (const row of [...sides].sort((a, b) => a - b)) {
      const p = solve(true, row)
      const key = [...grade(p), soloDepth(p)]
      if (!best || beats(key, best.key)) best = { p, key }
    }
    if (best && !beats(grade(pass), best.key.slice(0, 3))) pass = best.p
  }
  // flat wins ties once homeless
  let shapedWon = true
  if (homeless(pass) || pass.concessions.length) {
    const flat = solve(false)
    const h = homeless(pass) - homeless(flat)
    if (
      h > 0 ||
      (h === 0 &&
        (homeless(pass) > 0
          ? flat.concessions.length <= pass.concessions.length
          : flat.concessions.length < pass.concessions.length))
    ) {
      pass = flat
      shapedWon = false
    }
  }

  // a stop smeared across bays pulls strays back to its main bay if the whole group fits, else tries evicting a squatter first
  const reunite = (p: PassResult, shaped: boolean): Set<string> => {
    const moved = new Set<string>()
    const nailed = (id: string): boolean => (pins?.has(id) ?? false) || p.kept.has(id)
    const byStop = new Map<number, Slot[]>()
    for (const s of p.slots)
      if (!s.anchor)
        (byStop.get(s.stop) ?? byStop.set(s.stop, []).get(s.stop)!).push(s)
    const seatIn = (s: Slot, bayIdx: number): Slot | null => {
      const rivals = p.slots.filter((q) => q !== s && q.bay === bayIdx && windowsOverlap(q, s))
      const probe: Slot = { ...s, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0 }
      if (!shaped) return bestFace(bays[bayIdx], rivals, probe, gap, {})?.slot ?? null
      let d0 = Infinity
      for (const q of p.slots)
        if (q !== s && q.bay === bayIdx && !q.anchor && q.stop === s.stop) d0 = Math.min(d0, q.d)
      const start = isFinite(d0) ? d0 : 0
      const deep = s.drop === lastDrop
      const got = scanSpot(bays[bayIdx], rivals, probe, gap, start, deep)
      // family can also grow toward the door once rows a delivery freed are fair game
      return got ?? (start > 0 ? scanSpot(bays[bayIdx], rivals, probe, gap, 0, deep) : null)
    }
    const moveAll = (list: Slot[], bayIdx: number): Slot[] | null => {
      const saved = list.map((s) => ({ ...s }))
      // bigs claim columns before smalls eat floor; within a size, earliest load goes first
      for (const s of [...list].sort((a, b) => b.box.size - a.box.size || a.load - b.load)) {
        const slot = seatIn(s, bayIdx)
        if (!slot) {
          list.forEach((x, i) => Object.assign(x, saved[i]))
          return null
        }
        Object.assign(s, slot)
      }
      return saved
    }
    // earlier deliveries reunite first; sort by drop, not insertion order, or pins would starve their own eviction
    const groups = [...byStop.values()].sort((a, b) => a[0].drop - b[0].drop || a[0].stop - b[0].stop)
    for (const group of groups) {
      const count = new Map<number, number>()
      for (const s of group) count.set(s.bay, (count.get(s.bay) ?? 0) + 1)
      if (count.size < 2) continue
      const scu = group.reduce((a, s) => a + s.box.size, 0)
      // pinned/kept cargo can't move but still votes; only a bay holding every nailed box qualifies as home
      const nailedBays = new Set(group.filter((s) => nailed(s.box.id)).map((s) => s.bay))
      if (nailedBays.size > 1) continue
      // consolidation target: biggest cluster's bay first; skip bays the family can't even volume-fit
      const targets = [...count.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([i]) => i)
        .concat(bays.map((b) => b.idx).filter((i) => !count.has(i)))
        .filter((i) => (!nailedBays.size || nailedBays.has(i)) && scu <= bays[i].cw * bays[i].dl * bays[i].h)
      let done = false
      for (const homeIdx of targets) {
        const strays = group.filter((s) => s.bay !== homeIdx && !nailed(s.box.id))
        if (moveAll(strays, homeIdx)) {
          for (const s of strays) moved.add(s.box.id)
          done = true
          break
        }
        // a short-stay squatter can poison whole-window rows by a hair; try re-homing it elsewhere, then retry
        const units = new Map<string, Slot[]>()
        for (const q of p.slots)
          if (!q.anchor && !nailed(q.box.id) && q.bay === homeIdx && q.stop !== group[0].stop)
            (units.get(`${q.stop}@${q.load}`) ?? units.set(`${q.stop}@${q.load}`, []).get(`${q.stop}@${q.load}`)!).push(q)
        evict: for (const qs of [...units.values()].sort((a, b) => a.length - b.length).slice(0, 8)) {
          for (const t of bays) {
            if (t.idx === homeIdx) continue
            const savedQ = moveAll(qs, t.idx)
            if (!savedQ) continue
            if (moveAll(strays, homeIdx)) {
              for (const s of strays) moved.add(s.box.id)
              for (const q of qs) moved.add(q.box.id)
              done = true
              break evict
            }
            qs.forEach((x, i) => Object.assign(x, savedQ[i]))
          }
        }
        if (done) break
      }
    }
    return moved
  }
  const movedIds = reunite(pass, shapedWon)

  // a tiny box seated before its family arrived may sit at the rim of a hole; re-nestle it before anyone sees the plan
  const tidyTiny = (p: PassResult): void => {
    const contactsOf = (t: Slot, rivals: Slot[]): number => {
      let n = 0
      for (const r of rivals) if (r.stop === t.stop && touches(t, r)) n++
      if (!n) return 0
      const b = bays[t.bay]
      return n + ((b.wallHigh ? t.c + t.cw === b.cw : t.c === 0) ? 1 : 0)
    }
    const tiny = p.slots
      .filter((s) => !s.anchor && !pins?.has(s.box.id) && !p.kept.has(s.box.id) && s.box.size <= 4)
      .sort((a, b) => b.box.size - a.box.size)
    for (const s of tiny) {
      const rider = p.slots.some(
        (q) =>
          q !== s && q.bay === s.bay && windowsOverlap(q, s) && q.y === s.y + s.h &&
          spans(q.c, q.c + q.cw, s.c, s.c + s.cw) && spans(q.d, q.d + q.dl, s.d, s.d + s.dl)
      )
      if (rider) continue
      const rivals = p.slots.filter((q) => q !== s && q.bay === s.bay && windowsOverlap(q, s))
      const got = bestFace(bays[s.bay], rivals, { ...s, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0 }, gap, {})
      // nestle only: move on a strict contact gain, never a spot the key likes but the eye doesn't
      if (got && contactsOf(got.slot, rivals) > contactsOf(s, rivals)) Object.assign(s, got.slot)
    }
  }
  tidyTiny(pass)

  // pins are immovable in c/d but gravity still applies; a floating pin and everything on it fall straight down together
  const settlePins = (p: PassResult): void => {
    const holds = (r: Slot, t: Slot): boolean =>
      (r.anchor && !r.fixture) || ((r.stop === t.stop || !!r.pinned) && containsWindow(r, t) && r.box.size >= t.box.size)
    const seated = (rivals: Slot[], t: Slot, atY: number): boolean => {
      if (atY === 0) return true
      for (let dc = 0; dc < t.cw; dc++)
        for (let dd = 0; dd < t.dl; dd++) {
          const under = rivals.find(
            (r) =>
              r.y + r.h === atY &&
              t.c + dc >= r.c && t.c + dc < r.c + r.cw &&
              t.d + dd >= r.d && t.d + dd < r.d + r.dl
          )
          if (!under || !holds(under, t)) return false
        }
      return true
    }
    for (const s of [...p.slots].sort((a, b) => a.y - b.y)) {
      if (!s.pinned || s.anchor || s.y === 0) continue
      const rivals = p.slots.filter((q) => q !== s && q.bay === s.bay && windowsOverlap(q, s))
      if (seated(rivals, s, s.y)) continue
      const tower: Slot[] = [s]
      for (let grew = true; grew; ) {
        grew = false
        for (const q of p.slots) {
          if (tower.includes(q) || q.anchor || q.bay !== s.bay) continue
          const riding = tower.some(
            (t) =>
              q.y === t.y + t.h && windowsOverlap(q, t) &&
              spans(q.c, q.c + q.cw, t.c, t.c + t.cw) && spans(q.d, q.d + q.dl, t.d, t.d + t.dl)
          )
          if (riding) {
            tower.push(q)
            grew = true
          }
        }
      }
      const rest = new Set(tower)
      let delta = Infinity
      for (const t of tower) {
        const others = p.slots.filter((q) => !rest.has(q) && q.bay === t.bay && windowsOverlap(q, t))
        let top = 0
        for (const r of others)
          if (r.y + r.h <= t.y && holds(r, t) &&
              spans(r.c, r.c + r.cw, t.c, t.c + t.cw) && spans(r.d, r.d + r.dl, t.d, t.d + t.dl))
            top = Math.max(top, r.y + r.h)
        delta = Math.min(delta, t.y - top)
      }
      if (!isFinite(delta) || delta <= 0) continue
      const landing = tower.every((t) => {
        const others = p.slots.filter((q) => !rest.has(q) && q.bay === t.bay && windowsOverlap(q, t))
        const probe = { ...t, y: t.y - delta }
        return !others.some((q) => cellsClash(probe, q)) && seated(others, probe, probe.y)
      })
      if (landing) for (const t of tower) t.y -= delta
    }
  }
  settlePins(pass)

  const { slots, byBox, verdicts } = pass
  const concessions = pass.concessions.filter((c) => !movedIds.has(c.boxId))

  // a delivery can pull the floor from under a pinned stack mid-stay; each snap settles what remains straight down
  const anchorSlots = slots.filter((q) => q.anchor)
  const overCD = (a: Slot, b: Slot): boolean =>
    a.c < b.c + b.cw && b.c < a.c + a.cw && a.d < b.d + b.dl && b.d < a.d + a.dl
  const settleSnap = (res: Slot[]): Map<Slot, number> => {
    const y2 = new Map<Slot, number>()
    const yOf = (q: Slot): number => y2.get(q) ?? q.y
    for (const s of [...res].sort((a, b) => a.y - b.y)) {
      if (yOf(s) === 0) continue
      let top = 0
      for (const q of res) {
        if (q === s || q.bay !== s.bay || !overCD(q, s)) continue
        const t = yOf(q) + q.h
        if (t <= yOf(s)) top = Math.max(top, t)
      }
      for (const q of anchorSlots) {
        if (q.bay !== s.bay || !overCD(q, s)) continue
        const t = q.y + q.h
        if (t <= yOf(s)) top = Math.max(top, t)
      }
      if (top < yOf(s)) y2.set(s, top)
    }
    return y2
  }

  const snaps: LoadSnap[] = []
  for (let i = 0; i < events.length; i++) {
    const placements: Placement[] = []
    const unplaced: PackBox[] = []
    const looseNow: PackBox[] = []
    const res: Slot[] = []
    for (const box of boxOf.values()) {
      if (loadOf(box.id) > i || dropOf(box.id) <= i) continue
      if (loose?.has(box.id)) looseNow.push(box)
      else {
        const s = byBox.get(box.id)
        if (s) res.push(s)
        else unplaced.push(box)
      }
    }
    const fall = settleSnap(res)
    for (const s of res) {
      const ny = fall.get(s)
      placements.push(toPlacement(bays[s.bay], ny === undefined ? s : { ...s, y: ny }))
    }
    snaps.push({ placements, unplaced, loose: looseNow })
  }

  const issues: string[] = []
  const conceded = new Set(concessions.map((c) => c.boxId))
  const dropSteps = new Set<number>()
  for (const s of slots) if (!s.anchor && s.drop < NEVER && s.drop < events.length) dropSteps.add(s.drop)
  let extractOk = true
  for (const step of dropSteps) {
    const stuck = extractIssues(bays, slots, step).filter(
      (st) => !conceded.has(st.id) && !st.blockers.some((b) => conceded.has(b))
    )
    if (stuck.length) {
      extractOk = false
      issues.push(`step ${step}: ${stuck.length} box(es) stuck: ${stuck.slice(0, 4).map((s) => s.id).join(', ')}`)
    }
  }
  let buildOk = true
  for (const s of slots) {
    if (s.anchor || conceded.has(s.box.id)) continue
    const aboard = slots.filter((q) => q !== s && q.bay === s.bay && q.load < s.load && q.drop > s.load)
    if (!canInsert(bays[s.bay], aboard, s)) {
      buildOk = false
      issues.push(`box ${s.box.id} loads behind cargo already aboard`)
    }
  }
  let floatOk = true
  for (const s of slots) {
    if (s.y === 0 || s.anchor) continue
    for (let dc = 0; dc < s.cw && floatOk; dc++)
      for (let dd = 0; dd < s.dl && floatOk; dd++) {
        const under = slots.find(
          (q) =>
            q.bay === s.bay && q.y + q.h === s.y &&
            s.c + dc >= q.c && s.c + dc < q.c + q.cw &&
            s.d + dd >= q.d && s.d + dd < q.d + q.dl &&
            (q.anchor || ((q.stop === s.stop || q.pinned) && containsWindow(q, s)))
        )
        if (!under) {
          floatOk = false
          issues.push(`box ${s.box.id} floats at y=${s.y}`)
        }
      }
  }

  return { snaps, verdicts, concessions, proofs: { floatOk, buildOk, extractOk, issues } }
}
