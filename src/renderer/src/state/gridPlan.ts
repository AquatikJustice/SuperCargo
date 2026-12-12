import type { CrewPlan, FrozenBox, HaulingContract, LoadedPin, LoadingStep, StorAllCrate } from '@shared/types'
import type { CargoGrid } from '@shared/cargoGrids'
import type { PackBox, Placement } from '@shared/packer'
import { fixtureMap, planHold } from '@shared/hold'
import { packRun } from '@shared/walkPack'
import { BOX_DIMS } from '@shared/boxGeometry'
import { stopColor } from '../theme'
import { objectiveStops, packBoxes } from './manifest'
import { buildLoadEvents, buildLoadingSteps, filterDeferredSteps } from './loading'
import { firstTripBudget, type RoutePlan } from './route'

export type Ax = 0 | 1 | 2
export const axOf = (c: string): Ax => (c === 'x' ? 0 : c === 'y' ? 1 : 2)

// stable across re-minted pk-ids
export const boxKey = (b: { objectiveId?: string; slot?: number }): string => `${b.objectiveId}#${b.slot}`

// held box extents: h off the floor face, l on exit axis, w on the rest
export function extentsFor(g: CargoGrid, dims: { w: number; l: number; h: number }, rotated: boolean): [number, number, number] {
  const floor = g.floor ?? 'y-'
  const up = axOf(floor[0])
  const depth = g.exit && axOf(g.exit.axis) !== up ? axOf(g.exit.axis) : up === 2 ? 0 : 2
  const cross = (3 - up - depth) as Ax
  // skip rotation when the cross axis points up, would stand the box on end
  const rot = rotated && cross !== 1
  const ext: [number, number, number] = [0, 0, 0]
  ext[up] = dims.h
  ext[depth] = rot ? dims.w : dims.l
  ext[cross] = rot ? dims.l : dims.w
  return ext
}

export type ObjMeta = Map<string, { contractId: string; destination: string }>

export function objMetaOf(contracts: HaulingContract[]): ObjMeta {
  const m: ObjMeta = new Map()
  for (const c of contracts) for (const o of c.objectives) m.set(o.id, { contractId: c.id, destination: o.destination })
  return m
}

export function freezeBox(objMeta: ObjMeta, box: PackBox, p?: Placement): FrozenBox {
  const meta = objMeta.get(box.objectiveId ?? '')
  return {
    id: `${meta?.contractId ?? ''}:${box.objectiveId}:${box.slot}`,
    size: box.size,
    color: box.color,
    dest: box.dest,
    commodity: box.commodity ?? '',
    stopIdx: box.stopIdx,
    contractId: meta?.contractId ?? '',
    objectiveId: box.objectiveId ?? '',
    destination: meta?.destination ?? '',
    delivered: false,
    slot: box.slot,
    ...(p ? { gridId: p.gridId, x: p.x, y: p.y, z: p.z, w: p.w, l: p.l, h: p.h, rotated: p.rotated } : {})
  }
}

// numbered by drop-off, in route order
export function withDropSeq<T extends { objectiveId?: string; stopIdx: number; color: string }>(boxes: T[], num: Map<string, number>): T[] {
  if (!num.size) return boxes
  return boxes.map((b) => {
    const n = b.objectiveId != null ? num.get(b.objectiveId) : undefined
    return n == null ? b : { ...b, stopIdx: n, color: stopColor(n) }
  })
}

export const tickedIds = (contracts: HaulingContract[]): Set<string> =>
  new Set(contracts.flatMap((c) => c.objectives.filter((o) => o.pickedUpAt?.length).map((o) => o.id)))

// already aboard, pins never move
export const aboardIds = (contracts: HaulingContract[]): Set<string> =>
  new Set(
    contracts.flatMap((c) =>
      c.objectives.filter((o) => (o.pickedUpAt?.length ?? 0) > 0 && !o.delivered && o.turnedInScu === undefined).map((o) => o.id)
    )
  )

// live steps already route deferred cargo later; frozen walk prunes it here
export function walkSteps(frozen: LoadingStep[] | null, live: LoadingStep[], deferred: string[], ticked: Set<string>, grabbed: string[]): LoadingStep[] {
  if (!frozen) return live
  return filterDeferredSteps(frozen, new Set(deferred), (id) => ticked.has(id), new Set(grabbed))
}

export interface HoldSnap {
  placements: Placement[]
  unplaced: PackBox[]
  loose: PackBox[]
  count: number
}

export interface HoldPack {
  snaps: HoldSnap[]
  stepBoxes: PackBox[][]
  conc: number
}

export interface PackEnv {
  events: ReturnType<typeof buildLoadEvents>
  looseIds: Set<string>
  pins: Map<string, Placement>
  source: PackBox[]
}

export interface HoldInput {
  steps: LoadingStep[]
  frozenBoxes: PackBox[] | null
  contracts: HaulingContract[]
  order: string[]
  num: Map<string, number>
  aboard: Set<string>
  loose: string[]
  loadedPins: Record<string, LoadedPin>
  grids: CargoGrid[]
  fixtures?: ReturnType<typeof fixtureMap>
  gap: boolean
}

export function holdPack(i: HoldInput): { pack: HoldPack; env: PackEnv } | null {
  if (!i.steps.length) return null
  const source = i.frozenBoxes ?? withDropSeq(packBoxes(i.contracts, i.order, true) as PackBox[], i.num)
  const events = buildLoadEvents(i.steps, source, i.aboard)
  const looseIds = new Set(source.filter((b) => i.loose.includes(boxKey(b))).map((b) => b.id))
  // aboard cargo is locked where it loaded; re-plan packs around it, per bay floor axis
  const pins = new Map<string, Placement>()
  for (const b of source) {
    const lp = i.loadedPins[boxKey(b)]
    const dims = BOX_DIMS[b.size]
    if (!lp || !dims) continue
    const g = i.grids.find((x) => x.id === lp.gridId)
    const ext =
      lp.w && lp.h && lp.l
        ? ([lp.w, lp.h, lp.l] as [number, number, number])
        : g
          ? extentsFor(g, dims, lp.rotated)
          : ([lp.rotated ? dims.l : dims.w, dims.h, lp.rotated ? dims.w : dims.l] as [number, number, number])
    pins.set(b.id, { box: b, gridId: lp.gridId, x: lp.x, y: lp.y, z: lp.z, w: ext[0], l: ext[2], h: ext[1], rotated: lp.rotated })
  }
  const whole = planHold(i.grids, events, {
    loose: looseIds,
    pins: pins.size ? pins : undefined,
    fixtures: i.fixtures,
    gap: i.gap ? 1 : 0
  })
  const snaps = whole.snaps.map((s) => ({
    placements: s.placements,
    unplaced: s.unplaced,
    loose: s.loose,
    count: s.placements.length + s.unplaced.length
  }))
  return { pack: { snaps, stepBoxes: events.map((e) => e.load), conc: whole.concessions.length }, env: { events, looseIds, pins, source } }
}

function budgetBoxes(all: ReturnType<typeof packBoxes>, budgetFor: (id: string) => number): ReturnType<typeof packBoxes> {
  const used = new Map<string, number>()
  return all.filter((b) => {
    const budget = budgetFor(b.objectiveId)
    if (budget === Infinity) return true
    if (budget <= 0) return false
    const u = used.get(b.objectiveId) ?? 0
    if (u + b.size > budget) return false
    used.set(b.objectiveId, u + b.size)
    return true
  })
}

// first-trip scope, not over capacity
export function tripBoxes(contracts: HaulingContract[], order: string[], route: RoutePlan | null, num: Map<string, number>): PackBox[] {
  const budget = route ? firstTripBudget(route) : null
  const all = packBoxes(contracts, order)
  return withDropSeq(budget ? budgetBoxes(all, budget) : all, num) as PackBox[]
}

export function tripPlan(boxes: PackBox[], grids: CargoGrid[], meta: ObjMeta, gap: boolean, fixtures?: ReturnType<typeof fixtureMap>): FrozenBox[] {
  const { homes } = packRun(grids, boxes, { gap: gap ? 1 : 0, fixtures })
  return boxes.map((b) => freezeBox(meta, b, homes.get(b.id)))
}

export interface GridPlanInput {
  contracts: HaulingContract[]
  order: string[]
  route: RoutePlan | null
  frozenSteps: LoadingStep[] | null
  frozenBoxes: PackBox[] | null
  deferred: string[]
  grabbed: string[]
  loose: string[]
  loadedPins: Record<string, LoadedPin>
  grids: CargoGrid[]
  crates: StorAllCrate[]
  gap: boolean
}

/** what the grid draws, start to finish */
export interface GridPlan {
  steps: LoadingStep[]
  pack: HoldPack | null
  plan: FrozenBox[]
}

export function gridPlan(i: GridPlanInput): GridPlan {
  const live = i.route ? buildLoadingSteps(i.contracts, i.route, i.order) : []
  const { num } = objectiveStops(i.route)
  const steps = walkSteps(i.frozenSteps, live, i.deferred, tickedIds(i.contracts), i.grabbed)
  const fixtures = i.crates.length ? fixtureMap(i.crates) : undefined
  const held = holdPack({
    steps,
    frozenBoxes: i.frozenBoxes,
    contracts: i.contracts,
    order: i.order,
    num,
    aboard: aboardIds(i.contracts),
    loose: i.loose,
    loadedPins: i.loadedPins,
    grids: i.grids,
    fixtures,
    gap: i.gap
  })
  const plan = tripPlan(tripBoxes(i.contracts, i.order, i.route, num), i.grids, objMetaOf(i.contracts), i.gap, fixtures)
  return { steps, pack: held?.pack ?? null, plan }
}

export function toWire(g: GridPlan): CrewPlan {
  if (!g.pack) return { steps: g.steps, plan: g.plan, pack: null }
  const boxes: PackBox[] = []
  const boxAt = new Map<string, number>()
  const grids: string[] = []
  const box = (b: PackBox): number => {
    let n = boxAt.get(b.id)
    if (n === undefined) {
      n = boxes.push(b) - 1
      boxAt.set(b.id, n)
    }
    return n
  }
  const grid = (id: string): number => {
    const n = grids.indexOf(id)
    return n >= 0 ? n : grids.push(id) - 1
  }
  const stepBoxes = g.pack.stepBoxes.map((l) => l.map(box))
  const snaps = g.pack.snaps.map((s) => ({
    at: s.placements.map((p) => [box(p.box), grid(p.gridId), p.x, p.y, p.z, p.w, p.l, p.h, p.rotated ? 1 : 0]),
    unplaced: s.unplaced.map(box),
    loose: s.loose.map(box)
  }))
  return { steps: g.steps, plan: g.plan, pack: { boxes, grids, snaps, stepBoxes, conc: g.pack.conc } }
}

export function fromWire(w: CrewPlan): GridPlan {
  if (!w.pack) return { steps: w.steps, plan: w.plan, pack: null }
  const { boxes, grids } = w.pack
  const snaps = w.pack.snaps.map((s) => {
    const placements = s.at.map(([b, g, x, y, z, wd, l, h, r]) => ({ box: boxes[b], gridId: grids[g], x, y, z, w: wd, l, h, rotated: r === 1 }))
    return { placements, unplaced: s.unplaced.map((n) => boxes[n]), loose: s.loose.map((n) => boxes[n]), count: placements.length + s.unplaced.length }
  })
  return { steps: w.steps, plan: w.plan, pack: { snaps, stepBoxes: w.pack.stepBoxes.map((l) => l.map((n) => boxes[n])), conc: w.pack.conc } }
}
