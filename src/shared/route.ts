// capacitated pickup-and-delivery planner

import { planHold, seatsAlone } from './hold'
import type { LoadEvent, PackBox, Placement } from './packer'
import type { CargoGrid } from './cargoGrids'

export interface RouteJob {
  pickup: number
  dest: number
  scu: number
  /** used for the pack check, not just the scu total */
  boxes?: number[]
  /** chunks of one objective share it */
  group?: number
}

export interface RouteInput {
  /** node ids 0..n-1 */
  n: number
  jobs: RouteJob[]
  /** nxn travel cost */
  dist: number[][]
  /** <= 0 disables capacity */
  capacity: number
  /** pin start node */
  start?: number
  /** auto-load bays */
  bays?: CargoGrid[]
  /** user-chosen visit order */
  fixedOrder?: number[]
  /** city node to LEO overhead */
  cityToLeo?: Map<number, number>
  /** job indices the user pushed to a later trip */
  deferred?: Set<number>
  /** job indices already physically aboard: pickups happened, only deliveries remain */
  aboard?: Set<number>
  /** load at their pickup's first visit, room or not */
  grabbed?: Set<number>
  /** job to the visit it loads at, room or not; manual only */
  pinned?: Map<number, number>
  /** permanent crates parked in the hold; their space is never plannable */
  fixtures?: ReadonlyMap<string, Placement>
  /** space between delivery piles, as the grid packs */
  gap?: number
}

export interface PlannedStop {
  node: number
  /** job indices loaded here */
  pickJobs: number[]
  /** job indices dropped here */
  dropJobs: number[]
  /** scu aboard leaving here */
  loadAfter: number
  /** 0-based trip number */
  trip: number
  /** cargo left for a return trip */
  deferJobs?: number[]
}

export interface RouteResult {
  /** distinct nodes in first-visit order */
  order: number[]
  stops: PlannedStop[]
  totalDistance: number
  peakLoad: number
  feasible: boolean
  method: 'exact' | 'heuristic' | 'multitrip' | 'manual'
  /** jobs too big for the hold */
  unfittable: number[]
  reason?: string
}

export interface StepRef {
  contractId: string
  objectiveId: string
  /** scu moved this step */
  scu: number
  /** absent on older models */
  boxes?: number[]
}

export interface RouteLegItem {
  commodity: string
  scu: number
  /** other end of leg */
  other: string
}

export interface RouteStep {
  nodeKey: string
  label: string
  code: string
  region: string
  pickups: RouteLegItem[]
  drops: RouteLegItem[]
  loadRefs: StepRef[]
  dropRefs: StepRef[]
  /** left for a return pass */
  deferRefs: StepRef[]
  loadAfter: number
  /** 0-based trip */
  trip: number
}

export interface RoutePlan {
  steps: RouteStep[]
  destOrder: string[]
  /** one node key per step, return visits repeat; reorderable */
  stopKeys: string[]
  totalDistance: number
  feasible: boolean
  peakLoad: number
  capacity: number
  /** hold-fulls, >1 means revisits */
  trips: number
  /** scu aboard after first stop */
  startLoad: number
  startStop: string
  method: RouteResult['method']
  reason?: string
  /** real distance vs grouping fallback */
  usedRealDistance: boolean
  /** scu aboard at trip 0's peak */
  trip1Scu: Record<string, number>
  matchedObjectives: string[]
}

// detour budget to avoid a revisit
const REVISIT_DETOUR_GM = 20

// hold a city until orbitals done
const CITY_DESCENT_GM = 15
// never take a LEO over a busy city
const LEO_DEFER_GM = 10000

// 32-bit bitmask limit
const EXACT_NODE_MAX = 30
// cap exact-search transitions
const EXACT_WORK_BUDGET = 2_500_000

function realJobs(jobs: RouteJob[]): RouteJob[] {
  return jobs.filter((j) => j.pickup !== j.dest && j.scu >= 0)
}

/** scu aboard for this mask */
function loadForMask(mask: number, jobs: RouteJob[]): number {
  let load = 0
  for (const j of jobs) {
    const got = (mask >> j.pickup) & 1
    const gone = (mask >> j.dest) & 1
    if (got && !gone) load += j.scu
  }
  return load
}

/** dest needs its pickup aboard first */
function canVisit(mask: number, v: number, jobs: RouteJob[]): boolean {
  if ((mask >> v) & 1) return false
  for (const j of jobs) {
    if (j.dest === v && !((mask >> j.pickup) & 1)) return false
  }
  return true
}

const popcount = (m: number): number => {
  let c = 0
  while (m) {
    m &= m - 1
    c++
  }
  return c
}

// held-karp over capacity-feasible states
function solveExact(input: RouteInput): number[] | null | 'too-big' {
  const { n, dist, capacity } = input
  if (n > EXACT_NODE_MAX) return 'too-big'
  const jobs = realJobs(input.jobs)
  const full = (1 << n) - 1
  const cap = capacity > 0 ? capacity : Infinity

  const dp = new Map<number, { cost: Float64Array; par: Int32Array }>()
  const ensure = (mask: number): { cost: Float64Array; par: Int32Array } => {
    let e = dp.get(mask)
    if (!e) {
      e = {
        cost: new Float64Array(n).fill(Infinity),
        par: new Int32Array(n).fill(-1)
      }
      dp.set(mask, e)
    }
    return e
  }
  const byLevel: number[][] = Array.from({ length: n + 1 }, () => [])
  const seen = new Set<number>()
  const push = (mask: number): void => {
    if (seen.has(mask)) return
    seen.add(mask)
    byLevel[popcount(mask)].push(mask)
  }

  for (let v = 0; v < n; v++) {
    if (input.start !== undefined && v !== input.start) continue
    const m = 1 << v
    if (canVisit(0, v, jobs) && loadForMask(m, jobs) <= cap) {
      ensure(m).cost[v] = 0
      push(m)
    }
  }

  let work = 0
  for (let k = 1; k < n; k++) {
    for (const mask of byLevel[k]) {
      const e = dp.get(mask) as { cost: Float64Array; par: Int32Array }
      for (let last = 0; last < n; last++) {
        const base = e.cost[last]
        if (base === Infinity) continue
        for (let v = 0; v < n; v++) {
          if (mask & (1 << v)) continue
          if (!canVisit(mask, v, jobs)) continue
          const nmask = mask | (1 << v)
          if (loadForMask(nmask, jobs) > cap) continue
          if (++work > EXACT_WORK_BUDGET) return 'too-big'
          const ne = ensure(nmask)
          const cost = base + dist[last][v]
          if (cost < ne.cost[v]) {
            ne.cost[v] = cost
            ne.par[v] = last
          }
          push(nmask)
        }
      }
    }
  }

  const fe = dp.get(full)
  if (!fe) return null
  let best = Infinity
  let bestLast = -1
  for (let v = 0; v < n; v++) {
    if (fe.cost[v] < best) {
      best = fe.cost[v]
      bestLast = v
    }
  }
  if (bestLast < 0) return null
  const order: number[] = []
  let mask = full
  let last = bestLast
  while (last !== -1) {
    order.push(last)
    const prev = (dp.get(mask) as { par: Int32Array }).par[last]
    mask &= ~(1 << last)
    last = prev
  }
  order.reverse()
  return order
}

function orderDistance(order: number[], dist: number[][]): number {
  let total = 0
  for (let i = 1; i < order.length; i++) total += dist[order[i - 1]][order[i]]
  return total
}

function orderFeasible(order: number[], jobs: RouteJob[], cap: number): boolean {
  let mask = 0
  for (const v of order) {
    if (!canVisit(mask, v, jobs)) return false
    mask |= 1 << v
    if (loadForMask(mask, jobs) > cap) return false
  }
  return true
}

/** nearest-feasible order from one start */
function greedyFrom(input: RouteInput, cap: number, start: number): number[] | null {
  const { n, dist } = input
  const jobs = realJobs(input.jobs)
  const order = [start]
  let mask = 1 << start
  while (order.length < n) {
    let next = -1
    let nextCost = Infinity
    for (let v = 0; v < n; v++) {
      if (mask & (1 << v)) continue
      if (!canVisit(mask, v, jobs)) continue
      if (loadForMask(mask | (1 << v), jobs) > cap) continue
      const d = dist[order[order.length - 1]][v]
      if (d < nextCost) {
        nextCost = d
        next = v
      }
    }
    if (next < 0) return null
    order.push(next)
    mask |= 1 << next
  }
  return order
}

/** best greedy seed over all starts */
function greedySeed(input: RouteInput, cap: number): number[] | null {
  const { n } = input
  const jobs = realJobs(input.jobs)
  let bestOrder: number[] | null = null
  let bestCost = Infinity
  for (let start = 0; start < n; start++) {
    if (input.start !== undefined && start !== input.start) continue
    if (!canVisit(0, start, jobs) || loadForMask(1 << start, jobs) > cap) continue
    const order = greedyFrom(input, cap, start)
    if (!order) continue
    const cost = orderDistance(order, input.dist)
    if (cost < bestCost) {
      bestCost = cost
      bestOrder = order
    }
  }
  return bestOrder
}

// or-opt + 2-opt, feasibility-checked
function localSearch(seed: number[], input: RouteInput, cap: number): number[] {
  const jobs = realJobs(input.jobs)
  const dist = input.dist
  const pinnedStart = input.start !== undefined
  const firstMovable = pinnedStart ? 1 : 0
  let best = seed.slice()
  let bestD = orderDistance(best, dist)
  const take = (cand: number[]): boolean => {
    if (pinnedStart && cand[0] !== input.start) return false
    if (!orderFeasible(cand, jobs, cap)) return false
    const d = orderDistance(cand, dist)
    if (d < bestD - 1e-9) {
      best = cand
      bestD = d
      return true
    }
    return false
  }
  let improved = true
  while (improved) {
    improved = false
    for (let len = 1; len <= 3; len++) {
      for (let i = firstMovable; i + len <= best.length; i++) {
        const seg = best.slice(i, i + len)
        const rest = best.slice(0, i).concat(best.slice(i + len))
        for (let j = firstMovable; j <= rest.length; j++) {
          if (j === i) continue
          const cand = rest.slice(0, j).concat(seg, rest.slice(j))
          if (take(cand)) improved = true
        }
      }
    }
    for (let i = firstMovable; i < best.length - 1; i++) {
      for (let j = i + 1; j < best.length; j++) {
        const cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1))
        if (take(cand)) improved = true
      }
    }
  }
  return best
}

// best of every start, each polished
function solveHeuristic(input: RouteInput, cap: number): number[] | null {
  const { n } = input
  const jobs = realJobs(input.jobs)
  let best: number[] | null = null
  let bestD = Infinity
  for (let s = 0; s < n; s++) {
    if (input.start !== undefined && s !== input.start) continue
    if (!canVisit(0, s, jobs) || loadForMask(1 << s, jobs) > cap) continue
    const seed = greedyFrom(input, cap, s)
    if (!seed) continue
    const polished = localSearch(seed, input, cap)
    const d = orderDistance(polished, input.dist)
    if (d < bestD) {
      bestD = d
      best = polished
    }
  }
  if (best) return best
  // fall back to the global greedy
  const seed = greedySeed(input, cap)
  return seed ? localSearch(seed, input, cap) : null
}

/** best single-pass order under cap */
function bestOrder(input: RouteInput): { order: number[]; method: 'exact' | 'heuristic' } | null {
  const exact = solveExact(input)
  if (exact === 'too-big') {
    const cap = input.capacity > 0 ? input.capacity : Infinity
    const h = solveHeuristic(input, cap)
    return h ? { order: h, method: 'heuristic' } : null
  }
  return exact ? { order: exact, method: 'exact' } : null
}

interface IJob {
  pickup: number
  dest: number
  scu: number
  idx: number
  boxes: number[]
  group: number
}

function indexedJobs(jobs: RouteJob[]): IJob[] {
  const out: IJob[] = []
  jobs.forEach((j, idx) => {
    if (j.pickup !== j.dest && j.scu >= 0)
      out.push({
        pickup: j.pickup,
        dest: j.dest,
        scu: j.scu,
        idx,
        boxes: j.boxes ?? [],
        group: j.group ?? -1 - idx
      })
  })
  return out
}

const distinctNodes = (stops: PlannedStop[]): number[] => {
  const seen = new Set<number>()
  const out: number[] = []
  for (const s of stops)
    if (!seen.has(s.node)) {
      seen.add(s.node)
      out.push(s.node)
    }
  return out
}

// walk a single pass, drop then load per node
function materialize(
  order: number[],
  jobs: IJob[],
  dist: number[][]
): { stops: PlannedStop[]; totalDistance: number; peakLoad: number } {
  const stops: PlannedStop[] = []
  const aboard = new Set<number>()
  let load = 0
  let peak = 0
  let total = 0
  for (let k = 0; k < order.length; k++) {
    const node = order[k]
    if (k > 0) total += dist[order[k - 1]][node]
    const dropJobs: number[] = []
    const pickJobs: number[] = []
    for (const j of jobs) {
      if (j.dest === node && aboard.has(j.idx)) {
        aboard.delete(j.idx)
        load -= j.scu
        dropJobs.push(j.idx)
      }
    }
    for (const j of jobs) {
      if (j.pickup === node && !aboard.has(j.idx)) {
        aboard.add(j.idx)
        load += j.scu
        pickJobs.push(j.idx)
      }
    }
    if (load > peak) peak = load
    stops.push({ node, pickJobs, dropJobs, loadAfter: load, trip: 0 })
  }
  return { stops, totalDistance: total, peakLoad: peak }
}

// over the scu cap, or a box no bay takes
function oversized(input: RouteInput, cap: number): (j: IJob) => boolean {
  const fits = input.bays ? seatsAlone(input.bays, input.fixtures) : null
  return (j) => j.scu > cap || (!!fits && j.boxes.some((b) => !fits(b)))
}

// solves and merge probes re-ask the same windows
const verdicts = new Map<string, Set<number>>()
const VERDICT_CAP = 500

// what the grid can seat at this stop
function seatable(
  input: RouteInput,
  all: IJob[],
  since: PlannedStop[],
  preload: IJob[],
  spot: { node: number; drops: IJob[]; forced: IJob[] },
  aboard: IJob[],
  loads: IJob[],
  rankOf: (dest: number) => number
): IJob[] {
  if (!input.bays || !loads.length) return loads
  const dropping = new Set(spot.drops.map((j) => j.idx))
  // faces and exits live on the grids
  const hold = JSON.stringify([input.bays, [...(input.fixtures ?? [])]])
  const lostWith = (keep: IJob[]): Set<number> => {
    const riding = [...aboard.filter((j) => !dropping.has(j.idx)), ...spot.forced, ...keep]
    // future drops unknown yet; deliver by rank
    const home = [...new Set(riding.map((j) => j.dest))].sort((a, b) => rankOf(a) - rankOf(b))
    const stop = (node: number, pick: IJob[], drop: number[]): PlannedStop => ({
      node,
      pickJobs: pick.map((j) => j.idx),
      dropJobs: drop,
      loadAfter: 0,
      trip: 0
    })
    const stops = [
      ...since,
      stop(spot.node, [...spot.forced, ...keep], [...dropping]),
      ...home.map((d) => stop(d, [], riding.filter((j) => j.dest === d).map((j) => j.idx)))
    ]
    const events = passEvents(stops, all, preload)
    const key = JSON.stringify([hold, input.gap, events.map((e) => [e.load.map((b) => [b.id, b.size, b.stopIdx]), e.drop])])
    const hit = verdicts.get(key)
    if (hit) return hit
    const plan = planHold(input.bays as CargoGrid[], events, { fixtures: input.fixtures, gap: input.gap })
    const lost = new Set<number>()
    for (const s of plan.snaps) for (const b of s.unplaced) lost.add(Number(b.id.split('#')[0]))
    // conceded isn't a clean fit
    for (const c of plan.concessions) lost.add(Number(c.boxId.split('#')[0]))
    if (verdicts.size >= VERDICT_CAP) verdicts.delete(verdicts.keys().next().value as string)
    verdicts.set(key, lost)
    return lost
  }
  let base: Set<number> | null = null
  const keep = loads.slice()
  while (keep.length) {
    const lost = lostWith(keep)
    if (!lost.size) break
    const mine = keep.filter((j) => lost.has(j.idx))
    if (mine.length) {
      for (const j of mine) keep.splice(keep.indexOf(j), 1)
      continue
    }
    // already homeless before these loads
    base = base ?? lostWith([])
    if ([...lost].every((j) => (base as Set<number>).has(j))) break
    keep.shift()
  }
  return keep
}

// grid checks each pickup, then the whole walk
function planMultiTrip(input: RouteInput): RouteResult {
  const { dist } = input
  const cap = input.capacity
  const all = indexedJobs(input.jobs)
  // cargo already on the ship is proven cargo, never unfittable
  const aboardSet = input.aboard ?? new Set<number>()
  const tooBig = oversized(input, cap)
  const baseUnfittable = all.filter((j) => tooBig(j) && !aboardSet.has(j.idx)).map((j) => j.idx)
  const byIdx = new Map(all.filter((j) => !tooBig(j) || aboardSet.has(j.idx)).map((j) => [j.idx, j]))
  const seeded = [...aboardSet].flatMap((i) => byIdx.get(i) ?? [])
  const grabbed = input.grabbed ?? new Set<number>()
  const cityToLeo = input.cityToLeo
  // LEO to the cities below it
  const leoCities = new Map<number, number[]>()
  if (cityToLeo)
    for (const [c, leo] of cityToLeo) leoCities.set(leo, [...(leoCities.get(leo) ?? []), c])
  const userDeferred = input.deferred ?? new Set<number>()

  interface Walk {
    stops: PlannedStop[]
    total: number
    peak: number
    unfittable: number[]
  }
  const walkOnce = (lateSet: ReadonlySet<number>): Walk => {
    const unfittable = [...baseUnfittable]
    const pending = new Set(byIdx.keys())
    // seeded cargo starts aboard, no pickup visit needed
    for (const j of seeded) pending.delete(j.idx)
    const aboard: IJob[] = [...seeded]
    let load = seeded.reduce((a, j) => a + j.scu, 0)
    let cur = input.start ?? (pending.size ? (byIdx.get([...pending][0]) as IJob).pickup : 0)

    const stops: PlannedStop[] = []
    let total = 0
    let peak = load
    let trip = 0
    let started = seeded.length > 0
    // stops since the hold was last empty
    let since = 0
    const cityBusy = (c: number): boolean =>
      aboard.some((j) => j.dest === c) ||
      [...pending].some((i) => (byIdx.get(i) as IJob).pickup === c)

    // deferred cargo waits until everything else is delivered
    const deferred = new Set([...userDeferred, ...lateSet])
    const nonDeferredLeft = (): boolean =>
      [...pending].some((i) => !deferred.has(i)) || aboard.some((j) => !deferred.has(j.idx))

    let guard = all.length * 20 + 200
    while ((pending.size || aboard.length) && guard-- > 0) {
      const gateDeferred = nonDeferredLeft()
      const locs = new Set<number>()
      for (const j of aboard) locs.add(j.dest)
      for (const idx of pending)
        if (!(gateDeferred && deferred.has(idx))) locs.add((byIdx.get(idx) as IJob).pickup)

      // nearest stop where something happens
      let best: { L: number; drops: IJob[]; loads: IJob[]; forced: IJob[] } | null = null
      let bestD = Infinity
      for (const L of locs) {
        const drops = aboard.filter((j) => j.dest === L)
        let free = cap - load + drops.reduce((a, j) => a + j.scu, 0)
        const here = [...pending]
          .map((i) => byIdx.get(i) as IJob)
          .filter((j) => j.pickup === L)
          .filter((j) => !(gateDeferred && deferred.has(j.idx)))
          .sort((a, b) => b.scu - a.scu)
        const forced = here.filter((j) => grabbed.has(j.idx))
        const loads: IJob[] = []
        for (const j of here) {
          if (!grabbed.has(j.idx) && j.scu <= free) {
            loads.push(j)
            free -= j.scu
          }
        }
        if (!drops.length && !loads.length && !forced.length) continue
        // defer drops with cargo still inbound
        let penalty = 0
        if (drops.length) {
          const free = cap - load
          for (const idx of pending) {
            const j = byIdx.get(idx) as IJob
            if (j.dest !== L || j.scu > free) continue
            if (dist[cur][j.pickup] + dist[j.pickup][L] - dist[cur][L] < REVISIT_DETOUR_GM) {
              penalty += REVISIT_DETOUR_GM
              break
            }
          }
        }
        // defer descents and busy LEOs
        if (cityToLeo && cityToLeo.has(L) && cur !== cityToLeo.get(L)) penalty += CITY_DESCENT_GM
        if ((leoCities.get(L) ?? []).some(cityBusy)) penalty += LEO_DEFER_GM
        const d = dist[cur][L] + penalty
        if (d < bestD) {
          bestD = d
          best = { L, drops, loads, forced }
        }
      }
      if (!best) break

      if (input.bays && best.loads.length) {
        const L = best.L
        // nearest home first, like the grid
        const spot = { node: L, drops: best.drops, forced: best.forced }
        const keep = seatable(input, all, stops.slice(since), since ? [] : seeded, spot, aboard, best.loads, (d) => dist[L][d])
        // nothing fits: drop unfittable, else deliver first
        if (!keep.length && !best.drops.length && !best.forced.length) {
          if (!aboard.length) {
            const small = best.loads[best.loads.length - 1]
            unfittable.push(small.idx)
            pending.delete(small.idx)
            continue
          }
          let L2 = aboard[0].dest
          let d2 = dist[cur][L2]
          for (const j of aboard) {
            const d = dist[cur][j.dest]
            if (d < d2) {
              d2 = d
              L2 = j.dest
            }
          }
          best = {
            L: L2,
            drops: aboard.filter((j) => j.dest === L2),
            loads: [],
            forced: []
          }
        } else {
          best = { L: best.L, drops: best.drops, loads: keep, forced: best.forced }
        }
      }

      total += dist[cur][best.L]
      const dropJobs: number[] = []
      for (const j of best.drops) {
        load -= j.scu
        dropJobs.push(j.idx)
      }
      if (best.drops.length) {
        const dropped = new Set(best.drops.map((j) => j.idx))
        for (let i = aboard.length - 1; i >= 0; i--)
          if (dropped.has(aboard[i].idx)) aboard.splice(i, 1)
      }

      const pickJobs: number[] = []
      const boarding = [...best.loads, ...best.forced]
      if (boarding.length) {
        if (started && load === 0) trip++
        started = true
        for (const j of boarding) {
          load += j.scu
          aboard.push(j)
          pending.delete(j.idx)
          pickJobs.push(j.idx)
        }
      }
      if (load > peak) peak = load
      stops.push({ node: best.L, pickJobs, dropJobs, loadAfter: load, trip })
      if (!load) since = stops.length
      cur = best.L
    }

    return { stops, total, peak, unfittable }
  }

  let walk = walkOnce(new Set())
  if (input.bays) {
    const late = new Set<number>()
    let best = { walk, homeless: Number.MAX_SAFE_INTEGER }
    for (let round = 0; ; round++) {
      const plan = planHold(input.bays, passEvents(walk.stops, all, seeded), { fixtures: input.fixtures, gap: input.gap })
      const bad = new Set<number>()
      for (const s of plan.snaps) for (const b of s.unplaced) bad.add(Number(b.id.split('#')[0]))
      // these load regardless of room
      for (const i of [...aboardSet, ...grabbed]) bad.delete(i)
      if (bad.size < best.homeless) best = { walk, homeless: bad.size }
      if (!bad.size || round >= 2) break
      for (const i of bad) late.add(i)
      walk = walkOnce(late)
    }
    walk = best.walk
  }
  const { stops, total, peak, unfittable } = walk

  return {
    order: distinctNodes(stops),
    stops,
    totalDistance: total,
    peakLoad: peak,
    feasible: unfittable.length === 0,
    method: 'multitrip',
    unfittable,
    reason: unfittable.length
      ? 'Some objectives are larger than your hold and cannot be carried in one piece.'
      : undefined
  }
}

// follow the user's order, never overloading
function planManual(input: RouteInput): RouteResult {
  // repeats are real visits; leftovers lap the distinct order
  const visits = input.fixedOrder ?? []
  const order = visits.filter((v, i, a) => a.indexOf(v) === i)
  const dist = input.dist
  const cap = input.capacity > 0 ? input.capacity : Infinity
  // stack by each drop's next visit, laps included
  let pass = 0
  let at = -1
  const rankOf = (dest: number): number => {
    const o = order.indexOf(dest)
    if (o < 0) return 1e9
    if (!pass) {
      const j = visits.indexOf(dest, at + 1)
      return j >= 0 ? j : visits.length + o
    }
    const lap = visits.length + (pass - 1) * order.length
    return o > at ? lap + o : lap + order.length + o
  }
  const all = indexedJobs(input.jobs)
  // cargo already aboard skips its pickup and is proven to fit, oversized or not
  const aboardSet = input.aboard ?? new Set<number>()
  const tooBig = oversized(input, cap)
  const unfittable = all.filter((j) => tooBig(j) && !aboardSet.has(j.idx)).map((j) => j.idx)
  const byIdx = new Map(all.filter((j) => !tooBig(j) || aboardSet.has(j.idx)).map((j) => [j.idx, j]))
  const pending = new Set(byIdx.keys())
  const seeded = [...aboardSet].flatMap((i) => byIdx.get(i) ?? [])
  const grabbed = input.grabbed ?? new Set<number>()
  const pinned = input.pinned ?? new Map<number, number>()
  for (const j of seeded) pending.delete(j.idx)
  const aboard: IJob[] = [...seeded]
  let load = seeded.reduce((a, j) => a + j.scu, 0)
  let cur = input.start ?? visits[0] ?? 0
  let total = 0
  let peak = load
  let trip = 0
  let started = seeded.length > 0
  const stops: PlannedStop[] = []
  // stops since the hold was last empty
  let since = 0

  const deferred = input.deferred ?? new Set<number>()
  const nonDeferredLeft = (): boolean =>
    [...pending].some((i) => !deferred.has(i)) || aboard.some((j) => !deferred.has(j.idx))

  const seen = new Map<number, number>()
  const waiting = (): boolean =>
    [...pending].some((i) => (pinned.get(i) ?? -1) >= (seen.get((byIdx.get(i) as IJob).pickup) ?? 0))

  let guard = all.length * (visits.length + order.length + 2) + 200
  for (; (pending.size || aboard.length) && guard-- > 0; pass++) {
    let progressed = false
    const seq = pass ? order : visits
    for (at = 0; at < seq.length; at++) {
      const L = seq[at]
      const visit = seen.get(L) ?? 0
      seen.set(L, visit + 1)
      const gateDeferred = nonDeferredLeft()
      const drops = aboard.filter((j) => j.dest === L)
      let free = cap - load + drops.reduce((a, j) => a + j.scu, 0)
      const here = [...pending]
        .map((i) => byIdx.get(i) as IJob)
        .filter((j) => j.pickup === L && (pinned.get(j.idx) ?? 0) <= visit)
        .filter((j) => !(gateDeferred && deferred.has(j.idx)))
        .sort((a, b) => b.scu - a.scu)
      const isForced = (j: IJob): boolean => grabbed.has(j.idx) || pinned.has(j.idx)
      const forced = here.filter(isForced)
      const loads: IJob[] = []
      for (const j of here) {
        if (!isForced(j) && j.scu <= free) {
          loads.push(j)
          free -= j.scu
        }
      }
      if (input.bays && loads.length) {
        const spot = { node: L, drops, forced }
        const keep = seatable(input, all, stops.slice(since), since ? [] : seeded, spot, aboard, loads, rankOf)
        loads.splice(0, loads.length, ...keep)
      }
      if (!drops.length && !loads.length && !forced.length) continue

      const boarding = [...loads, ...forced]
      const took = new Set(boarding.map((j) => j.idx))
      const deferJobs = here.filter((j) => !took.has(j.idx)).map((j) => j.idx)

      total += dist[cur][L]
      const dropJobs: number[] = []
      for (const j of drops) {
        load -= j.scu
        dropJobs.push(j.idx)
      }
      if (drops.length) {
        const dropped = new Set(dropJobs)
        for (let i = aboard.length - 1; i >= 0; i--)
          if (dropped.has(aboard[i].idx)) aboard.splice(i, 1)
      }
      const pickJobs: number[] = []
      if (boarding.length) {
        if (started && load === 0) trip++
        started = true
        for (const j of boarding) {
          load += j.scu
          aboard.push(j)
          pending.delete(j.idx)
          pickJobs.push(j.idx)
        }
      }
      if (load > peak) peak = load
      const prev = stops[stops.length - 1]
      // back to back at one node is one stop
      if (prev?.node === L) {
        prev.pickJobs.push(...pickJobs)
        prev.dropJobs.push(...dropJobs)
        prev.loadAfter = load
        prev.trip = trip
        prev.deferJobs = deferJobs
      } else {
        stops.push({
          node: L,
          pickJobs,
          dropJobs,
          loadAfter: load,
          trip,
          deferJobs
        })
      }
      if (!load) since = stops.length
      cur = L
      progressed = true
    }
    if (!progressed && pass && !waiting()) break
  }

  return {
    order: distinctNodes(stops),
    stops,
    totalDistance: total,
    peakLoad: peak,
    feasible: unfittable.length === 0 && pending.size === 0,
    method: 'manual',
    unfittable,
    reason: unfittable.length
      ? 'Some objectives are larger than your hold and cannot be carried in one piece.'
      : pending.size
        ? 'Some cargo could not be slotted into the order you set.'
        : undefined
  }
}

const empty = (): RouteResult => ({
  order: [],
  stops: [],
  totalDistance: 0,
  peakLoad: 0,
  feasible: true,
  method: 'exact',
  unfittable: []
})

// the walk as the grid loads it
function passEvents(stops: PlannedStop[], jobs: IJob[], preload: IJob[] = []): LoadEvent[] {
  const byIdx = new Map(jobs.map((j) => [j.idx, j]))
  // an objective numbers by its first drop, as the grid does
  const num = new Map<number, number>()
  const depth = new Map<number, number>()
  let n = 0
  for (const s of stops) {
    if (!s.dropJobs.length) continue
    for (const ji of s.dropJobs) {
      const g = byIdx.get(ji)?.group
      if (g !== undefined && !num.has(g)) num.set(g, n)
    }
    if (!depth.has(s.node)) depth.set(s.node, depth.size)
    n++
  }
  const boxesOf = (list: IJob[]): PackBox[] =>
    list.flatMap((j) =>
      j.boxes.map((size, k) => ({ id: `${j.idx}#${k}`, size, color: '', dest: '', stopIdx: num.get(j.group) ?? n }))
    )
  const events: LoadEvent[] = []
  if (preload.length) events.push({ load: boxesOf(preload), drop: [] })
  // drops land a step late, as the grid does
  let leaving: string[] = []
  for (const s of stops) {
    if (s.dropJobs.length) {
      events.push({ load: [], drop: leaving })
      leaving = s.dropJobs.flatMap((ji) => (byIdx.get(ji)?.boxes ?? []).map((_, k) => `${ji}#${k}`))
    }
    const byDest = new Map<number, IJob[]>()
    for (const ji of s.pickJobs) {
      const j = byIdx.get(ji) as IJob
      ;(byDest.get(j.dest) ?? byDest.set(j.dest, []).get(j.dest)!).push(j)
    }
    const dests = [...byDest.keys()].sort((a, b) => (depth.get(b) ?? -1) - (depth.get(a) ?? -1))
    for (const d of dests) {
      events.push({ load: boxesOf(byDest.get(d) as IJob[]), drop: leaving })
      leaving = []
    }
  }
  return events
}

// does every box across the pass find a home; a stray unplaced one fails it
function singlePassPacks(stops: PlannedStop[], jobs: IJob[], input: RouteInput): boolean {
  return planHold(input.bays ?? [], passEvents(stops, jobs), { fixtures: input.fixtures, gap: input.gap }).snaps.every(
    (s) => s.unplaced.length === 0
  )
}

// folds a later fetch-only visit into an earlier one of the same node when it fits; fewer stops beats distance
function pullForward(res: RouteResult, input: RouteInput): RouteResult {
  if (!res.feasible || !input.bays || res.stops.length < 2) return res
  const jobs = indexedJobs(input.jobs)
  const scuOf = new Map(jobs.map((j) => [j.idx, j.scu]))
  // each probe runs the full layout judge, so cap it; a good merge buys more budget
  let judges = 0
  let budget = 7
  const judge = (stops: PlannedStop[]): { lost: number; conc: number } => {
    judges++
    const plan = planHold(input.bays!, passEvents(stops, jobs), { fixtures: input.fixtures, gap: input.gap })
    const ids = new Set<string>()
    for (const s of plan.snaps) for (const b of s.unplaced) ids.add(b.id)
    return { lost: ids.size, conc: plan.concessions.length }
  }
  let stops = res.stops
  let dist = res.totalDistance
  let peak = res.peakLoad
  let base: { lost: number; conc: number } | null = null
  let changed = true
  while (changed && judges < budget) {
    changed = false
    // fetch-only revisits, cheapest first; skip the judge if raw capacity already busts
    const cands: Array<{ j: number; i: number; scu: number }> = []
    for (let j = stops.length - 1; j > 0; j--) {
      const s2 = stops[j]
      if (!s2.pickJobs.length || s2.dropJobs.length || s2.deferJobs?.length) continue
      const scu = s2.pickJobs.reduce((a, p) => a + (scuOf.get(p) ?? 0), 0)
      let tries = 0
      for (let i = j - 1; i >= 0 && tries < 2; i--) {
        if (stops[i].node !== s2.node) continue
        tries++
        if (input.capacity > 0) {
          let bust = false
          for (let k = i; k < j && !bust; k++) if (stops[k].loadAfter + scu > input.capacity) bust = true
          if (bust) continue
        }
        cands.push({ j, i, scu })
      }
    }
    cands.sort((a, b) => a.scu - b.scu)
    for (const c of cands) {
      if (judges >= budget) break
      base = base ?? judge(stops)
      const s2 = stops[c.j]
      const cand = stops.map((s) => ({ ...s, pickJobs: [...s.pickJobs], dropJobs: [...s.dropJobs] }))
      cand[c.i].pickJobs.push(...s2.pickJobs)
      cand.splice(c.j, 1)
      const v = judge(cand)
      if (v.lost > base.lost || v.conc > base.conc) continue
      let load = 0
      let trip = 0
      let started = false
      let hi = 0
      for (const s of cand) {
        for (const d of s.dropJobs) load -= scuOf.get(d) ?? 0
        for (const p of s.pickJobs) load += scuOf.get(p) ?? 0
        if (load > 0) started = true
        s.loadAfter = load
        s.trip = trip
        if (load > hi) hi = load
        if (started && load === 0) trip++
      }
      const prev = stops[c.j - 1].node
      const next = c.j + 1 < stops.length ? stops[c.j + 1].node : null
      dist += (next != null ? input.dist[prev][next] - input.dist[s2.node][next] : 0) - input.dist[prev][s2.node]
      stops = cand
      peak = hi
      base = v
      budget += 4
      changed = true
      break
    }
  }
  if (stops === res.stops) return res
  return { ...res, stops, totalDistance: dist, peakLoad: peak }
}

export function planRoute(input: RouteInput): RouteResult {
  if (input.fixtures?.size && input.capacity > 0) {
    let scu = 0
    for (const [, p] of input.fixtures) scu += p.box.size
    input = { ...input, capacity: Math.max(1, input.capacity - scu) }
  }
  const res = solveRoute(input)
  // manual order is final; mid-run solves skip the merge, pullForward can't see aboard cargo
  return res.method === 'manual' || input.aboard?.size ? res : pullForward(res, input)
}

function solveRoute(input: RouteInput): RouteResult {
  const { n, capacity } = input
  if (n === 0) return empty()
  const jobs = indexedJobs(input.jobs)
  if (jobs.length === 0)
    return {
      ...empty(),
      order: input.fixedOrder ?? Array.from({ length: n }, (_, i) => i)
    }

  if (input.fixedOrder && input.fixedOrder.length) return planManual(input)

  // deferred/aboard cargo needs the live walker, single-pass optimizer can't express it
  if ((input.deferred && input.deferred.size) || (input.aboard && input.aboard.size)) return planMultiTrip(input)

  // a single pass that fits is optimal
  const single = bestOrder(input)
  if (single) {
    const mat = materialize(single.order, jobs, input.dist)
    if (!input.bays || singlePassPacks(mat.stops, jobs, input)) {
      return {
        order: single.order,
        stops: mat.stops,
        totalDistance: mat.totalDistance,
        peakLoad: mat.peakLoad,
        feasible: true,
        method: single.method,
        unfittable: []
      }
    }
  }

  // can't stay under the hold in one pass (or it won't pack): split into trips
  if (capacity > 0) return planMultiTrip(input)

  // no capacity limit yet no feasible order: precedence is unsatisfiable
  const order = Array.from({ length: n }, (_, i) => i)
  const mat = materialize(order, jobs, input.dist)
  return {
    order,
    stops: mat.stops,
    totalDistance: mat.totalDistance,
    peakLoad: mat.peakLoad,
    feasible: false,
    method: 'exact',
    unfittable: [],
    reason: 'Could not satisfy pickup-before-delivery ordering.'
  }
}
