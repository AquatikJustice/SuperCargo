import type { HaulingContract } from '@shared/types'
import type { CargoGrid } from '@shared/cargoGrids'
import type { PackBox, Placement } from '@shared/packer'
import { planHold } from '@shared/hold'
import { buildLoadEvents, buildLoadingSteps } from './loading'
import { normLoc, objectiveStops, packBoxes } from './manifest'
import { computeRoutePlan, mergeOrder, type RoutePlan } from './route'

export type RouteArgs = Parameters<typeof computeRoutePlan>
type FitOpts = Parameters<typeof holdFit>[4]

export interface HoldFit {
  /** boxes with no seat on the grid, objectiveId#slot to scu */
  homeless: Map<string, number>
  /** card count, back to back visits fold */
  stops: number
  trips: number
  feasible: boolean
}

export interface MergeProbe {
  /** boxes the merge leaves without a grid seat */
  homeless: Array<{ key: string; scu: number }>
  /** off-grid room left, scu */
  stash: number
  /** before, after */
  stops: [number, number]
  trips: [number, number]
  feasible: [boolean, boolean]
}

/** the grid's verdict on a plan, stashes kept */
export function holdFit(
  contracts: HaulingContract[],
  plan: RoutePlan,
  order: string[],
  grids: CargoGrid[],
  opts: { loose: string[]; fixtures?: ReadonlyMap<string, Placement>; gap: number; aboard?: Set<string> }
): HoldFit {
  const { num } = objectiveStops(plan)
  const source = (packBoxes(contracts, order, true) as PackBox[]).map((b) => {
    const n = b.objectiveId != null ? num.get(b.objectiveId) : undefined
    return n == null ? b : { ...b, stopIdx: n }
  })
  const key = (b: PackBox): string => `${b.objectiveId}#${b.slot}`
  const loose = new Set(opts.loose)
  const looseIds = new Set(source.filter((b) => loose.has(key(b))).map((b) => b.id))
  const events = buildLoadEvents(buildLoadingSteps(contracts, plan, order), source, opts.aboard)
  const hold = planHold(grids, events, { loose: looseIds, fixtures: opts.fixtures, gap: opts.gap })
  const homeless = new Map<string, number>()
  for (const s of hold.snaps) for (const u of s.unplaced) homeless.set(key(u), u.size)
  const stops = plan.steps.filter((s, i) => !i || normLoc(s.label) !== normLoc(plan.steps[i - 1].label)).length
  return { homeless, stops, trips: plan.trips, feasible: plan.feasible }
}

/** one merge check, run in the route worker */
export interface MergeAsk {
  route: RoutePlan
  /** caches the current plan's own fit */
  routeKey: number
  stopOrder: string[]
  pins: Record<string, number>
  nodeKey: string
  at: number
  /** the target visit's own lines, they stay */
  anchors: string[]
  args: RouteArgs
  fit: { contracts: HaulingContract[]; order: string[]; grids: CargoGrid[]; opts: FitOpts }
  /** off-grid room left, scu */
  stash: number
}

export const mergeFits = (r: MergeProbe): boolean => !r.homeless.length && (r.feasible[1] || !r.feasible[0])

let base: { key: number; fit: HoldFit } | null = null

export function probeMerge(ask: MergeAsk, ids: string[]): MergeProbe | null {
  const edit = mergeOrder(ask.route, ask.stopOrder, ask.pins, ask.nodeKey, ask.at, [...ids, ...ask.anchors])
  if (!edit) return null
  const [contracts, locations, capacity, start, bays, , deferred, aboard, startKey, fixtures, grabbed, offGrid, , gap] = ask.args
  const pins = Object.keys(edit.pins).length ? new Map(Object.entries(edit.pins)) : undefined
  const plan = computeRoutePlan(contracts, locations, capacity, start, bays, edit.stopOrder, deferred, aboard, startKey, fixtures, grabbed, offGrid, pins, gap)
  if (!plan) return null
  const { fit } = ask
  if (base?.key !== ask.routeKey) base = { key: ask.routeKey, fit: holdFit(fit.contracts, ask.route, fit.order, fit.grids, fit.opts) }
  const was = base.fit
  const next = holdFit(fit.contracts, plan, fit.order, fit.grids, fit.opts)
  const homeless = [...next.homeless].filter(([key]) => !was.homeless.has(key)).map(([key, scu]) => ({ key, scu }))
  return { homeless, stash: ask.stash, stops: [was.stops, next.stops], trips: [was.trips, next.trips], feasible: [was.feasible, next.feasible] }
}

export interface MergePick {
  full: MergeProbe | null
  /** null = clean, move it all; else what seats, in card order */
  fits: string[] | null
}

export function planMerge(ask: MergeAsk, ids: string[]): MergePick {
  const full = probeMerge(ask, ids)
  if (!full || (mergeFits(full) && full.stops[1] <= full.stops[0] && full.trips[1] <= full.trips[0])) return { full, fits: null }
  const fits: string[] = []
  for (const id of ids) {
    const r = probeMerge(ask, [...fits, id])
    if (r && mergeFits(r)) fits.push(id)
  }
  return { full, fits }
}
