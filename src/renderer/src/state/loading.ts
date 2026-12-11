import type { HaulingContract, RouteLoadLine, LoadingStep } from '@shared/types'
import { boxBreakdown, calculateBoxes, boxList, listBreakdown } from '@shared/box'

export type { RouteLoadLine, LoadingStep } from '@shared/types'
import type { PackBox, LoadEvent } from '@shared/packer'
import { activeContracts, destinationsInOrder, normLoc } from './manifest'
import { pickupAmounts } from '@shared/pickups'
import type { RoutePlan, StepRef } from './route'

const undelivered = (c: HaulingContract): HaulingContract['objectives'] =>
  c.objectives.filter((o) => !o.delivered)

const tellLabel = (commodity: string, size: number, count: number): string =>
  `${count}× ${size} SCU ${commodity}`

function distinctiveTells(contracts: HaulingContract[]): Map<string, string | null> {
  const live = activeContracts(contracts)
  const tupleOwners = new Map<string, Set<string>>()
  const commodityOwners = new Map<string, Set<string>>()
  const add = (owners: Map<string, Set<string>>, key: string, id: string): void => {
    const set = owners.get(key) ?? new Set<string>()
    set.add(id)
    owners.set(key, set)
  }
  for (const c of live) {
    for (const o of undelivered(c)) {
      add(commodityOwners, o.commodity, c.id)
      for (const b of o.boxes) add(tupleOwners, `${o.commodity}|${b.scuSize}|${b.count}`, c.id)
    }
  }

  const tells = new Map<string, string | null>()
  for (const c of live) {
    let best: { size: number; count: number; commodity: string } | null = null
    for (const o of undelivered(c)) {
      for (const b of o.boxes) {
        const owners = tupleOwners.get(`${o.commodity}|${b.scuSize}|${b.count}`)
        if (owners && owners.size === 1) {
          if (!best || b.scuSize > best.size || (b.scuSize === best.size && b.count > best.count))
            best = { size: b.scuSize, count: b.count, commodity: o.commodity }
        }
      }
    }
    if (best) {
      tells.set(c.id, tellLabel(best.commodity, best.size, best.count))
      continue
    }
    const uniqueCommodity = undelivered(c)
      .map((o) => o.commodity)
      .find((cm) => commodityOwners.get(cm)?.size === 1)
    tells.set(c.id, uniqueCommodity ? `the only ${uniqueCommodity}` : null)
  }
  return tells
}

export interface RouteLoadStop {
  nodeKey: string
  label: string
  code: string
  region: string
  loads: RouteLoadLine[]
  drops: RouteLoadLine[]
  loadAfter: number
  objectiveIds: string[]
  trip: number
}

export function buildRouteLoadingPlan(
  contracts: HaulingContract[],
  plan: RoutePlan
): RouteLoadStop[] {
  const tells = distinctiveTells(contracts)
  const byObjective = new Map(
    activeContracts(contracts).flatMap((c) => c.objectives.map((o) => [o.id, { c, o }] as const))
  )
  // trips each objective rides on
  const tripSpan = new Map<string, number[]>()
  for (const s of plan.steps) {
    for (const r of s.loadRefs) {
      const arr = tripSpan.get(r.objectiveId) ?? []
      if (!arr.includes(s.trip)) {
        arr.push(s.trip)
        arr.sort((a, b) => a - b)
        tripSpan.set(r.objectiveId, arr)
      }
    }
  }
  const lineFor = (ref: StepRef, trip: number, label = ''): RouteLoadLine | null => {
    const found = byObjective.get(ref.objectiveId)
    if (!found) return null
    const { c, o } = found
    const span = tripSpan.get(o.id) ?? [trip]
    const puIndex = (o.pickups ?? []).findIndex((n) => normLoc(n) === normLoc(label))
    // reconstruct boxes for older models
    const loadBoxes = ref.boxes ?? boxList(calculateBoxes(ref.scu, c.maxBoxSize))
    return {
      ref: c.ref,
      tell: tells.get(c.id) ?? null,
      commodity: o.commodity,
      scu: ref.scu,
      totalScu: o.scuAmount,
      breakdown: listBreakdown(loadBoxes),
      loadBoxes,
      totalBreakdown: boxBreakdown(o.boxes),
      destination: o.destination,
      multiPickup: (o.pickups?.length ?? 0) > 1,
      pickupIndex: puIndex,
      counted: puIndex < 0 || pickupAmounts(o)[puIndex] !== null,
      objectiveId: o.id,
      contractId: c.id,
      tripPos: Math.max(1, span.indexOf(trip) + 1),
      tripTotal: span.length
    }
  }

  const stops: RouteLoadStop[] = []
  for (const s of plan.steps) {
    const loads = s.loadRefs.map((r) => lineFor(r, s.trip, s.label)).filter((l): l is RouteLoadLine => !!l)
    const drops = s.dropRefs.map((r) => lineFor(r, s.trip)).filter((l): l is RouteLoadLine => !!l)
    if (!loads.length && !drops.length) continue
    stops.push({
      nodeKey: s.nodeKey,
      label: s.label,
      code: s.code,
      region: s.region,
      loads,
      drops,
      loadAfter: s.loadAfter,
      objectiveIds: [...new Set([...loads, ...drops].map((l) => l.objectiveId))],
      trip: s.trip
    })
  }
  return stops
}

// one drop or destination load
export function withStartStep(steps: LoadingStep[], startLocation: string): LoadingStep[] {
  if (!steps.length) return []
  const first = steps[0]
  return [{
    nodeKey: '__start__',
    label: startLocation || first.label || 'START',
    code: '',
    region: '',
    trip: first.trip ?? 0,
    start: true,
    kind: 'load',
    boundFor: '',
    groupPos: 0,
    groupTotal: 0,
    lines: [],
    loadIds: [],
    dropIds: []
  }, ...steps]
}

interface ObjPool {
  contractId: string
  commodity: string
  boxes: Array<{ scuSize: number; count: number }>
}

function tellsForPool(pool: ObjPool[]): Map<string, string | null> {
  const tupleOwners = new Map<string, Set<string>>()
  const commodityOwners = new Map<string, Set<string>>()
  const add = (m: Map<string, Set<string>>, key: string, id: string): void => {
    const s = m.get(key) ?? new Set<string>()
    s.add(id)
    m.set(key, s)
  }
  const byContract = new Map<string, ObjPool[]>()
  for (const o of pool) {
    add(commodityOwners, o.commodity, o.contractId)
    for (const b of o.boxes) add(tupleOwners, `${o.commodity}|${b.scuSize}|${b.count}`, o.contractId)
    const arr = byContract.get(o.contractId) ?? []
    arr.push(o)
    byContract.set(o.contractId, arr)
  }

  const tells = new Map<string, string | null>()
  for (const [cid, objs] of byContract) {
    let best: { size: number; count: number; commodity: string } | null = null
    for (const o of objs) {
      for (const b of o.boxes) {
        const owners = tupleOwners.get(`${o.commodity}|${b.scuSize}|${b.count}`)
        if (owners && owners.size === 1) {
          if (!best || b.scuSize > best.size || (b.scuSize === best.size && b.count > best.count))
            best = { size: b.scuSize, count: b.count, commodity: o.commodity }
        }
      }
    }
    if (best) {
      tells.set(cid, tellLabel(best.commodity, best.size, best.count))
      continue
    }
    const uniqueCommodity = objs.map((o) => o.commodity).find((cm) => commodityOwners.get(cm)?.size === 1)
    tells.set(cid, uniqueCommodity ? `the only ${uniqueCommodity}` : null)
  }
  return tells
}

// scu aboard per step plus the peak; feeds the load bar (fill=series[i], tick=peak)
export function loadProfile(steps: LoadingStep[]): { series: number[]; peak: number } {
  // a stateful route plans no pickup for cargo already aboard, so anything
  // dropped before the plan ever loads it started the trip on the ship
  const loaded = new Map<string, number>()
  let start = 0
  for (const s of steps) {
    for (const l of s.lines) {
      const cur = loaded.get(l.objectiveId) ?? 0
      if (s.kind === 'load') {
        loaded.set(l.objectiveId, cur + l.scu)
      } else if (l.scu > cur) {
        start += l.scu - cur
        loaded.set(l.objectiveId, 0)
      } else {
        loaded.set(l.objectiveId, cur - l.scu)
      }
    }
  }
  const series: number[] = []
  let aboard = start
  for (const s of steps) {
    const moved = s.lines.reduce((a, l) => a + l.scu, 0)
    aboard += s.kind === 'load' ? moved : -moved
    series.push(aboard)
  }
  return { series, peak: series.length ? Math.max(start, ...series) : start }
}

// load steps read as loaded; drops come off per turn-in
export function aboardAt(steps: LoadingStep[], series: number[], idx: number, turnedIn: Record<string, number>): number {
  if (!series.length) return 0
  const i = Math.max(0, Math.min(idx, series.length - 1))
  const s = steps[i]
  if (s?.kind !== 'drop') return series[i]
  return series[i] + s.lines.reduce((a, l) => a + (turnedIn[l.objectiveId] === undefined ? l.scu : 0), 0)
}

export function buildLoadingSteps(
  contracts: HaulingContract[],
  plan: RoutePlan,
  order: string[]
): LoadingStep[] {
  const base = buildRouteLoadingPlan(contracts, plan)
  const rank = new Map<string, number>()
  destinationsInOrder(contracts, order).forEach((d, i) => rank.set(d, i))

  const objInfo = new Map<string, ObjPool>()
  for (const c of activeContracts(contracts)) {
    for (const o of c.objectives) {
      objInfo.set(o.id, { contractId: c.id, commodity: o.commodity, boxes: o.boxes })
    }
  }

  const steps: LoadingStep[] = []
  for (const stop of base) {
    const common = { nodeKey: stop.nodeKey, label: stop.label, code: stop.code, region: stop.region, trip: stop.trip }
    if (stop.drops.length) {
      steps.push({
        ...common,
        kind: 'drop',
        boundFor: stop.label,
        groupPos: 0,
        groupTotal: 0,
        lines: stop.drops,
        loadIds: [],
        dropIds: stop.drops.map((l) => l.objectiveId)
      })
    }
    const byDest = new Map<string, RouteLoadLine[]>()
    for (const l of stop.loads) {
      const arr = byDest.get(l.destination) ?? []
      arr.push(l)
      byDest.set(l.destination, arr)
    }
    // deepest first, like the pack
    const dests = [...byDest.keys()].sort((a, b) => (rank.get(b) ?? -1) - (rank.get(a) ?? -1))
    const groups = dests.map((d) => byDest.get(d) as RouteLoadLine[])
    groups.forEach((lines, i) => {
      // tell from this group on
      const remaining = groups.slice(i).flat()
      const tells = tellsForPool(remaining.map((l) => objInfo.get(l.objectiveId)).filter((x): x is ObjPool => !!x))
      const lined = lines.map((l) => ({ ...l, tell: tells.get(l.contractId) ?? null }))
      steps.push({
        ...common,
        kind: 'load',
        boundFor: dests[i],
        groupPos: i + 1,
        groupTotal: groups.length,
        lines: lined,
        loadIds: lined.map((l) => l.objectiveId),
        dropIds: []
      })
    })
  }
  return steps
}

// deferred pickups drop their load/drop steps (ticked cargo stays aboard); grabbed ones load at first visit, not the planned return
export function filterDeferredSteps(
  steps: LoadingStep[],
  deferred: ReadonlySet<string>,
  ticked: (objectiveId: string) => boolean,
  grabbed?: ReadonlySet<string>
): LoadingStep[] {
  if (!deferred.size && !grabbed?.size) return steps
  const gone = (id: string): boolean => deferred.has(id) && !ticked(id)
  const movedFrom = new Map<number, Set<string>>()
  const movedTo = new Map<number, LoadingStep['lines']>()
  if (grabbed?.size) {
    // grabs land on the node's last load step of its first visit, at or ahead of the user
    const target = new Map<string, number>()
    let i = 0
    while (i < steps.length) {
      let e = i
      let lastLoad = -1
      let open = false
      while (e < steps.length && steps[e].nodeKey === steps[i].nodeKey) {
        if (steps[e].kind === 'load') {
          lastLoad = e
          // a visit with everything ticked is behind the walker; grabbed cargo would strand there
          if (!steps[e].loadIds.length || steps[e].loadIds.some((id) => !ticked(id))) open = true
        }
        e++
      }
      if (lastLoad >= 0 && open && !target.has(steps[i].nodeKey)) target.set(steps[i].nodeKey, lastLoad)
      i = e
    }
    steps.forEach((s, j) => {
      if (s.kind !== 'load') return
      const to = target.get(s.nodeKey)
      if (to === undefined || to >= j) return
      for (const l of s.lines)
        if (grabbed.has(l.objectiveId)) {
          ;(movedFrom.get(j) ?? movedFrom.set(j, new Set()).get(j)!).add(l.objectiveId)
          ;(movedTo.get(to) ?? movedTo.set(to, []).get(to)!).push(l)
        }
    })
  }
  const out: LoadingStep[] = []
  steps.forEach((s, i) => {
    const away = movedFrom.get(i)
    const lines = s.lines.filter((l) => !gone(l.objectiveId) && !away?.has(l.objectiveId))
    // grabbed pickups get their own step per destination, not lumped into another group's step
    const emitGrabbed = (): void => {
      const incoming = movedTo.get(i)
      if (!incoming?.length) return
      const byDest = new Map<string, LoadingStep['lines']>()
      for (const l of incoming) {
        const a = byDest.get(l.destination) ?? []
        a.push(l)
        byDest.set(l.destination, a)
      }
      for (const [dest, ls] of byDest)
        out.push({ ...s, kind: 'load', boundFor: dest, groupPos: 0, groupTotal: 0, lines: ls, loadIds: ls.map((l) => l.objectiveId), dropIds: [] })
    }
    // a step that lost all its lines drops out; a born-empty step (step 0) stays
    if (!lines.length && s.lines.length) {
      emitGrabbed()
      return
    }
    if (lines.length === s.lines.length && !away) out.push(s)
    else
      out.push({
        ...s,
        lines,
        loadIds: s.loadIds.filter((id) => !gone(id) && !away?.has(id)),
        dropIds: s.dropIds.filter((id) => !gone(id))
      })
    emitGrabbed()
  })
  return out
}

// drops lag a step
// walked steps stay put, the rest comes from the route
export function followRouteSteps(
  steps: LoadingStep[],
  idx: number,
  routeSteps: LoadingStep[],
  contracts: HaulingContract[]
): { steps: LoadingStep[]; started: boolean } {
  const objs = contracts.flatMap((c) => c.objectives)
  const ticked = new Set(objs.filter((o) => o.pickedUpAt?.length).map((o) => o.id))
  const turnedIn = new Set(objs.filter((o) => o.turnedInScu !== undefined).map((o) => o.id))
  const cur = steps[idx]
  const started = !cur || !!cur.start || cur.loadIds.some((id) => ticked.has(id)) || cur.dropIds.some((id) => turnedIn.has(id))
  const boxesOf = new Map(objs.map((o) => [o.id, boxList(o.boxes)] as const))
  const lineCount = new Map<string, number>()
  for (const s of steps) for (const id of s.loadIds) lineCount.set(id, (lineCount.get(id) ?? 0) + 1)
  // box edit corrects a one-visit load
  const prefix = steps.slice(0, started ? idx + 1 : idx).map((s) => {
    if (s.kind !== 'load') return s
    const lines = s.lines.map((l) => {
      const boxes = boxesOf.get(l.objectiveId)
      return boxes && lineCount.get(l.objectiveId) === 1 && boxes.join() !== l.loadBoxes.join() ? { ...l, loadBoxes: boxes } : l
    })
    return lines.some((l, i) => l !== s.lines[i]) ? { ...s, lines } : s
  })
  const loadedAt = new Set(prefix.flatMap((s) => s.loadIds.map((id) => `${s.nodeKey}|${id}`)))
  const dropped = new Set(prefix.flatMap((s) => s.dropIds))
  const pickedAt = new Map<string, Set<string>>()
  for (const o of objs)
    if (o.pickedUpAt?.length) pickedAt.set(o.id, new Set(o.pickedUpAt.map((k) => k.slice(0, k.lastIndexOf('#')))))
  const done = (s: LoadingStep, id: string): boolean =>
    s.kind === 'load'
      ? loadedAt.has(`${s.nodeKey}|${id}`) || !!pickedAt.get(id)?.has(s.nodeKey)
      : dropped.has(id) || turnedIn.has(id)
  const tail: LoadingStep[] = []
  for (const s of routeSteps) {
    const lines = s.lines.filter((l) => !done(s, l.objectiveId))
    if (!lines.length) continue
    if (lines.length === s.lines.length) tail.push(s)
    else {
      const ids = lines.map((l) => l.objectiveId)
      tail.push({ ...s, lines, loadIds: s.kind === 'load' ? ids : [], dropIds: s.kind === 'drop' ? ids : [] })
    }
  }
  return { steps: prefix.concat(tail), started }
}

export const stepsSig = (steps: LoadingStep[]): string =>
  JSON.stringify(steps.map((s) => [s.kind, s.nodeKey, s.trip, s.boundFor, s.lines.map((l) => [l.objectiveId, l.scu, l.loadBoxes])]))

export function buildLoadEvents(
  loadSteps: LoadingStep[],
  source: PackBox[],
  aboardObjs?: Set<string>
): LoadEvent[] {
  const pool = new Map<string, PackBox[]>()
  for (const b of source) {
    const arr = pool.get(b.objectiveId!) ?? []
    arr.push(b)
    pool.set(b.objectiveId!, arr)
  }
  for (const arr of pool.values()) arr.sort((a, b) => b.size - a.size)
  const aboard = new Map<string, Set<string>>()
  // a delivered box never boards again; a later trip's chunk is other boxes
  const boarded = new Set<string>()
  // the boxes the route planned, then by scu biggest first; a stale breakdown must never drop cargo (release mirrors this)
  const take = (objId: string, scu: number, sizes: number[] = []): PackBox[] => {
    const have = aboard.get(objId) ?? new Set<string>()
    const got: PackBox[] = []
    let acc = 0
    for (const z of sizes) {
      const b = (pool.get(objId) ?? []).find((x) => x.size === z && !boarded.has(x.id))
      if (!b) continue
      have.add(b.id)
      boarded.add(b.id)
      got.push(b)
      acc += b.size
    }
    for (const b of pool.get(objId) ?? []) {
      if (boarded.has(b.id) || acc >= scu) continue
      have.add(b.id)
      boarded.add(b.id)
      got.push(b)
      acc += b.size
    }
    aboard.set(objId, have)
    return got
  }
  const release = (objId: string, scu: number, sizes: number[] = []): string[] => {
    const have = aboard.get(objId)
    if (!have) return []
    const gone: string[] = []
    let acc = 0
    for (const z of sizes) {
      const b = (pool.get(objId) ?? []).find((x) => x.size === z && have.has(x.id))
      if (!b) continue
      have.delete(b.id)
      gone.push(b.id)
      acc += b.size
    }
    for (const b of pool.get(objId) ?? []) {
      if (!have.has(b.id) || acc >= scu) continue
      have.delete(b.id)
      gone.push(b.id)
      acc += b.size
    }
    return gone
  }
  const events: LoadEvent[] = []
  let pendingDrop: string[] = []
  // aboard cargo whose pickup step is gone (resume): load it at step 0 so it doesn't vanish
  const willLoad = new Set(loadSteps.flatMap((s) => (s.kind === 'load' ? s.loadIds : [])))
  const preload: PackBox[] = []
  if (aboardObjs) {
    for (const objId of aboardObjs) {
      if (willLoad.has(objId)) continue
      const boxes = pool.get(objId) ?? []
      if (!boxes.length) continue
      const have = aboard.get(objId) ?? new Set<string>()
      for (const b of boxes) {
        have.add(b.id)
        boarded.add(b.id)
      }
      aboard.set(objId, have)
      preload.push(...boxes)
    }
  }
  if (!loadSteps.length && preload.length) return [{ load: preload, drop: [] }]
  for (let i = 0; i < loadSteps.length; i++) {
    const s = loadSteps[i]
    const load = s.kind === 'load' ? s.lines.flatMap((l) => take(l.objectiveId, l.scu, l.loadBoxes)) : []
    events.push({ load: i === 0 ? [...preload, ...load] : load, drop: pendingDrop })
    pendingDrop = s.kind === 'drop' ? s.lines.flatMap((l) => release(l.objectiveId, l.scu, l.loadBoxes)) : []
  }
  return events
}
