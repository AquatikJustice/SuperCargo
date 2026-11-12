import type { HaulingContract } from '@shared/types'
import type { CargoGrid } from '@shared/cargoGrids'
import type { PackBox, Placement } from '@shared/packer'
import { planHold } from '@shared/hold'
import { buildLoadEvents, buildLoadingSteps } from './loading'
import { normLoc, objectiveStops, packBoxes } from './manifest'
import type { RoutePlan } from './route'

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
