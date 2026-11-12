// no react/zustand, keeps it testable

import type { DataSource, HaulingContract, HistoryEntry, HistoryStatus } from '@shared/types'
import type { RoutePlan } from './route'
import { boxBreakdown, boxCount, boxList, listBreakdown } from '@shared/box'
import { estimatePayout } from '@shared/payout'
import { pickupAmounts } from '@shared/pickups'
import { splitDestination } from '../data/stations'
import { stopColor } from '../theme'

export interface StopItem {
  objectiveId: string
  contractId: string
  ref: string
  scu: number
  commodity: string
  boxStr: string
  boxCount: number
  delivered: boolean
  /** undefined = not turned in */
  turnedInScu?: number
  /** loads elsewhere than contract pickup */
  pickups?: string[]
  /** cargo collected, turn-in unlocked */
  pickedUp?: boolean
}

export interface PickupItem {
  objectiveId: string
  contractId: string
  ref: string
  commodity: string
  scu: number
  boxStr: string
  boxCount: number
  destination: string
  /** loads from multiple places */
  split: boolean
  /** -1 = not a split haul */
  pickupIndex: number
  counted: boolean
  /** pickup stop's node key */
  pickupKey?: string
  /** route node it loads from */
  node?: string
  /** checked off as collected here */
  picked?: boolean
}

export interface Stop {
  destination: string
  idx: number
  n: string
  code: string
  name: string
  region: string
  color: string
  hasElevator?: boolean
  items: StopItem[]
  totSCU: number
  totBoxes: number
  totContracts: number
  /** cargo picked up here */
  pickups?: PickupItem[]
  /** pickup only, no delivery */
  pickupOnly?: boolean
  /** run start, always first */
  start?: boolean
  /** node key, for reordering */
  nodeKey?: string
  /** route step indices folded into this card */
  steps?: number[]
  /** already collected; kept on the board so restarts don't erase history */
  done?: boolean
}

export interface DerivedContractObjective {
  objectiveId: string
  scu: number
  commodity: string
  destination: string
  destCode: string
  boxStr: string
  boxCount: number
  delivered: boolean
  /** undefined = full turn-in */
  deliveredScu?: number
  /** undefined = not turned in */
  turnedInScu?: number
  /** loads elsewhere than contract pickup */
  pickups?: string[]
  /** cargo collected, turn-in unlocked */
  pickedUp: boolean
}

export interface DerivedContract {
  id: string
  ref: string
  title: string
  rank: string
  haulType: string
  pickup: string
  reward: number
  maxBox: number
  status: string
  acceptedAt: string
  objectives: DerivedContractObjective[]
  objCount: number
  totSCU: number
  blueprint: boolean
  blueprints: string[]
  reputation?: number
  dataSource: DataSource
  sharedWithMe: boolean
  sharedWith: string[]
  /** the sharer left; still shared-with-me but the reward no longer splits */
  sharerLeft: boolean
  generator?: string
  /** hand-set display name; wins over the generator-derived party */
  contractor?: string
  /** >1 = loads from several places */
  pickupLocations: string[]
}

// hidden while capture modal open
export const isHeld = (c: HaulingContract): boolean => !!c.pendingOcr

// key by node + trip, else a terminal visited twice toggles both buttons at once (#24)
export const pickupVisitKey = (nodeKey: string, trip?: number): string => `${nodeKey}#${trip ?? 0}`

export const activeContracts = (contracts: HaulingContract[]): HaulingContract[] =>
  contracts.filter((c) => c.status === 'active' && !isHeld(c))

export function destinationsInOrder(contracts: HaulingContract[], order: string[]): string[] {
  const present = new Set<string>()
  for (const c of activeContracts(contracts)) {
    for (const o of c.objectives) present.add(o.destination)
  }
  const ordered = order.filter((d) => present.has(d))
  for (const d of present) if (!ordered.includes(d)) ordered.push(d)
  return ordered
}

export function deriveStops(contracts: HaulingContract[], order: string[]): Stop[] {
  const dests = destinationsInOrder(contracts, order)
  const live = activeContracts(contracts)

  return dests.map((destination, idx) => {
    const split = splitDestination(destination)
    const items: StopItem[] = []
    for (const c of live) {
      for (const o of c.objectives) {
        if (o.destination !== destination) continue
        items.push({
          objectiveId: o.id,
          contractId: c.id,
          ref: c.ref,
          scu: o.scuAmount,
          commodity: o.commodity,
          boxStr: boxBreakdown(o.boxes),
          boxCount: boxCount(o.boxes),
          delivered: o.delivered,
          turnedInScu: o.turnedInScu,
          pickups: o.pickups,
          pickedUp: (o.pickedUpAt?.length ?? 0) > 0
        })
      }
    }
    const totSCU = items.reduce((a, i) => a + i.scu, 0)
    const totBoxes = items.reduce((a, i) => a + i.boxCount, 0)
    const totContracts = new Set(items.map((i) => i.contractId)).size
    return {
      destination,
      idx,
      n: String(idx + 1).padStart(2, '0'),
      code: split.code,
      name: split.name,
      region: split.region,
      color: stopColor(idx),
      items,
      totSCU,
      totBoxes,
      totContracts
    }
  })
}

export const normLoc = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function deriveStopsWithPickups(
  contracts: HaulingContract[],
  order: string[],
  startLocation?: string
): Stop[] {
  const stops = deriveStops(contracts, order)
  const live = activeContracts(contracts)
  const startKey = startLocation ? normLoc(startLocation) : ''

  const groups = new Map<string, { name: string; items: PickupItem[] }>()
  for (const c of live) {
    for (const o of c.objectives) {
      if (o.delivered) continue
      const locs = o.pickups && o.pickups.length ? o.pickups : c.pickup ? [c.pickup] : []
      // dedupe repeated terminals
      const byKey = new Map<string, string>()
      for (const pu of locs) {
        const k = normLoc(pu)
        if (k && !byKey.has(k)) byKey.set(k, pu)
      }
      const item: PickupItem = {
        objectiveId: o.id,
        contractId: c.id,
        ref: c.ref,
        commodity: o.commodity,
        scu: o.scuAmount,
        pickupIndex: -1,
        counted: true,
        boxStr: boxBreakdown(o.boxes),
        boxCount: boxCount(o.boxes),
        destination: o.destination,
        split: byKey.size > 1
      }
      for (const [key, name] of byKey) {
        const g = groups.get(key) ?? { name, items: [] }
        g.items.push(item)
        groups.set(key, g)
      }
    }
  }

  // start can't double as delivery
  let startStop: Stop | null = null
  if (startKey) {
    const g = groups.get(startKey)
    if (g) groups.delete(startKey)
    const split = splitDestination(startLocation as string)
    startStop = {
      destination: startLocation as string,
      idx: -1,
      n: '↑',
      code: split.code,
      name: split.name || (startLocation as string),
      region: split.region,
      color: '#5fd089',
      items: [],
      totSCU: 0,
      totBoxes: 0,
      totContracts: 0,
      pickups: g ? g.items : [],
      pickupOnly: true,
      start: true
    }
  }

  // own card per pickup visit
  const pos = new Map<string, number>()
  stops.forEach((s, i) => pos.set(normLoc(s.destination), i))
  const extras: Array<{ at: number; stop: Stop }> = []
  for (const [, g] of groups) {
    const at = Math.min(...g.items.map((it) => pos.get(normLoc(it.destination)) ?? stops.length))
    const split = splitDestination(g.name)
    extras.push({
      at,
      stop: {
        destination: g.name,
        idx: -1,
        n: '↑',
        code: split.code,
        name: split.name || g.name,
        region: split.region,
        color: '#5fd089',
        items: [],
        totSCU: 0,
        totBoxes: 0,
        totContracts: 0,
        pickups: g.items,
        pickupOnly: true
      }
    })
  }
  const out: Stop[] = []
  for (let i = 0; i < stops.length; i++) {
    for (const e of extras) if (e.at === i) out.push(e.stop)
    out.push(stops[i])
  }
  for (const e of extras) if (e.at >= stops.length) out.push(e.stop)
  if (startStop) out.unshift(startStop)
  return out
}

// drop-offs numbered in route order so grid, loading panel and compact overlay key off the same map
export function objectiveStops(route: RoutePlan | null): {
  num: Map<string, number>
  color: Map<string, string>
} {
  const num = new Map<string, number>()
  const color = new Map<string, string>()
  if (route) {
    let n = 0
    for (const step of route.steps) {
      if (!step.dropRefs.length) continue
      for (const r of step.dropRefs) {
        if (num.has(r.objectiveId)) continue
        num.set(r.objectiveId, n)
        color.set(r.objectiveId, stopColor(n))
      }
      n++
    }
  }
  return { num, color }
}

// one card per route visit
export function deriveRouteStops(
  contracts: HaulingContract[],
  route: RoutePlan,
  order: string[]
): Stop[] {
  type Obj = HaulingContract['objectives'][number]
  const byObjective = new Map<string, { c: HaulingContract; o: Obj }>()
  for (const c of activeContracts(contracts)) for (const o of c.objectives) byObjective.set(o.id, { c, o })
  // colour by destination slot
  const dests = destinationsInOrder(contracts, order)
  const colorOf = (dest: string): string => stopColor(Math.max(0, dests.indexOf(dest)))

  const out: Stop[] = []
  let deliveryNo = 0
  for (let si = 0; si < route.steps.length; si++) {
    const step = route.steps[si]
    const items: StopItem[] = []
    const dropSeen = new Set<string>()
    for (const r of step.dropRefs) {
      if (dropSeen.has(r.objectiveId)) continue
      dropSeen.add(r.objectiveId)
      const f = byObjective.get(r.objectiveId)
      if (!f) continue
      const boxes = r.boxes ?? boxList(f.o.boxes)
      items.push({
        objectiveId: r.objectiveId,
        contractId: f.c.id,
        ref: f.c.ref,
        scu: r.scu,
        commodity: f.o.commodity,
        boxStr: listBreakdown(boxes),
        boxCount: boxes.length,
        delivered: f.o.delivered,
        turnedInScu: f.o.turnedInScu,
        pickups: f.o.pickups,
        pickedUp: (f.o.pickedUpAt?.length ?? 0) > 0
      })
    }
    const pickups: PickupItem[] = []
    const loadSeen = new Set<string>()
    for (const r of step.loadRefs) {
      if (loadSeen.has(r.objectiveId)) continue
      loadSeen.add(r.objectiveId)
      const f = byObjective.get(r.objectiveId)
      if (!f) continue
      const boxes = r.boxes ?? boxList(f.o.boxes)
      const puIndex = (f.o.pickups ?? []).findIndex((n) => normLoc(n) === normLoc(step.label))
      pickups.push({
        objectiveId: r.objectiveId,
        contractId: f.c.id,
        ref: f.c.ref,
        commodity: f.o.commodity,
        scu: r.scu,
        boxStr: listBreakdown(boxes),
        boxCount: boxes.length,
        destination: f.o.destination,
        split: (f.o.pickups?.length ?? 0) > 1,
        pickupIndex: puIndex,
        counted: puIndex < 0 || pickupAmounts(f.o)[puIndex] !== null,
        pickupKey: pickupVisitKey(step.nodeKey, step.trip),
        node: step.nodeKey,
        picked: (f.o.pickedUpAt ?? []).includes(pickupVisitKey(step.nodeKey, step.trip))
      })
    }
    if (!items.length && !pickups.length) continue
    const firstDrop = items[0] ? byObjective.get(items[0].objectiveId)?.o.destination : undefined
    // the solver keeps the depot and a same-station delivery as separate nodes; one physical visit, one card
    const prev = out[out.length - 1]
    if (prev && normLoc(prev.destination) === normLoc(step.label)) {
      prev.items.push(...items)
      prev.pickups?.push(...pickups)
      if (prev.pickupOnly && items.length) {
        prev.pickupOnly = false
        deliveryNo++
        prev.n = String(deliveryNo).padStart(2, '0')
        prev.color = colorOf(firstDrop ?? step.label)
      }
      prev.totSCU += items.reduce((a, i) => a + i.scu, 0)
      prev.totBoxes += items.reduce((a, i) => a + i.boxCount, 0)
      prev.totContracts = new Set(prev.items.map((i) => i.contractId)).size
      // keep the real node key so the merged card stays draggable
      if (prev.nodeKey === 'depot' && step.nodeKey !== 'depot') prev.nodeKey = step.nodeKey
      prev.steps?.push(si)
      continue
    }
    const pickupOnly = items.length === 0
    if (!pickupOnly) deliveryNo++
    const split = splitDestination(step.label)
    out.push({
      destination: step.label,
      idx: out.length,
      nodeKey: step.nodeKey,
      steps: [si],
      n: pickupOnly ? '↑' : String(deliveryNo).padStart(2, '0'),
      code: step.code || split.code,
      name: split.name || step.label,
      region: step.region || split.region,
      color: pickupOnly ? '#5fd089' : colorOf(firstDrop ?? step.label),
      items,
      totSCU: items.reduce((a, i) => a + i.scu, 0),
      totBoxes: items.reduce((a, i) => a + i.boxCount, 0),
      totContracts: new Set(items.map((i) => i.contractId)).size,
      pickups,
      pickupOnly,
      // only the true first stop is pinned; a return to the start is an ordinary draggable visit
      start: out.length === 0 && step.nodeKey === 'depot'
    })
  }

  // aboard cargo gets no pickup step from the solver; keep its stop visible as history
  const routed = new Set<string>()
  for (const step of route.steps) for (const r of step.loadRefs) routed.add(r.objectiveId)
  const doneStops = new Map<string, Stop>()
  for (const { c, o } of byObjective.values()) {
    if (!o.pickedUpAt?.length || o.delivered || o.turnedInScu !== undefined || routed.has(o.id)) continue
    const at = o.pickups?.length ? o.pickups[o.pickups.length - 1] : c.pickup
    if (!at) continue
    let stop = doneStops.get(normLoc(at))
    if (!stop) {
      const split = splitDestination(at)
      stop = {
        destination: at,
        idx: 0,
        n: '✓',
        code: split.code,
        name: split.name || at,
        region: split.region,
        color: '#5fd089',
        items: [],
        totSCU: 0,
        totBoxes: 0,
        totContracts: 0,
        pickups: [],
        pickupOnly: true,
        done: true
      }
      doneStops.set(normLoc(at), stop)
    }
    const boxes = boxList(o.boxes)
    stop.pickups!.push({
      objectiveId: o.id,
      contractId: c.id,
      ref: c.ref,
      commodity: o.commodity,
      scu: o.scuAmount,
      pickupIndex: -1,
      counted: true,
      boxStr: listBreakdown(boxes),
      boxCount: boxes.length,
      destination: o.destination,
      split: (o.pickups?.length ?? 0) > 1,
      pickupKey: o.pickedUpAt[o.pickedUpAt.length - 1],
      picked: true
    })
  }
  if (doneStops.size) {
    out.unshift(...doneStops.values())
    out.forEach((s, i) => {
      s.idx = i
    })
  }
  return out
}

export function deriveContracts(contracts: HaulingContract[]): DerivedContract[] {
  return contracts.map((c) => {
    const objectives = c.objectives.map((o) => {
      const split = splitDestination(o.destination)
      return {
        objectiveId: o.id,
        scu: o.scuAmount,
        commodity: o.commodity,
        destination: o.destination,
        destCode: split.code || split.name,
        boxStr: boxBreakdown(o.boxes),
        boxCount: boxCount(o.boxes),
        delivered: o.delivered,
        deliveredScu: o.deliveredScu,
        turnedInScu: o.turnedInScu,
        pickups: o.pickups,
        pickedUp: (o.pickedUpAt?.length ?? 0) > 0
      }
    })
    return {
      id: c.id,
      ref: c.ref,
      title: c.title,
      rank: c.rank,
      haulType: c.haulType,
      pickup: c.pickup,
      reward: c.reward,
      maxBox: c.maxBoxSize,
      status: c.status,
      acceptedAt: c.acceptedAt,
      objectives,
      objCount: objectives.length,
      totSCU: objectives.reduce((a, o) => a + o.scu, 0),
      blueprint: !!c.blueprint,
      blueprints: c.blueprints ?? [],
      reputation: c.reputation,
      dataSource: c.dataSource,
      sharedWithMe: !!c.sharedWithMe,
      sharedWith: c.sharedWith ?? [],
      sharerLeft: !!c.sharerLeft,
      generator: c.generator,
      contractor: c.contractor,
      pickupLocations: [
        ...new Set(
          c.objectives.flatMap((o) => (o.pickups?.length ? o.pickups : c.pickup ? [c.pickup] : []))
        )
      ]
    }
  })
}

export interface OffGridTally {
  count: number
  scu: number
  /** e.g. "5×8" */
  breakdown: string
}

// which of an objective's boxes got parked off-grid; loose keys are objectiveId#slot
export function looseForObjective(
  objectiveId: string,
  boxes: HaulingContract['objectives'][number]['boxes'],
  loose: ReadonlySet<string>
): OffGridTally {
  const off = boxList(boxes).filter((_, slot) => loose.has(`${objectiveId}#${slot}`))
  return { count: off.length, scu: off.reduce((a, b) => a + b, 0), breakdown: listBreakdown(off) }
}

// off-grid tally per objective, only for objectives that actually have some
export function offGridByObjective(
  contracts: HaulingContract[],
  loose: readonly string[]
): Map<string, OffGridTally> {
  const set = new Set(loose)
  const out = new Map<string, OffGridTally>()
  if (!set.size) return out
  for (const c of activeContracts(contracts)) {
    for (const o of c.objectives) {
      const t = looseForObjective(o.id, o.boxes, set)
      if (t.count) out.set(o.id, t)
    }
  }
  return out
}

export interface ManifestTotals {
  scu: number
  boxes: number
  contracts: number
}

export function deriveTotals(stops: Stop[], contracts: HaulingContract[]): ManifestTotals {
  return {
    scu: stops.reduce((a, s) => a + s.totSCU, 0),
    boxes: stops.reduce((a, s) => a + s.totBoxes, 0),
    contracts: activeContracts(contracts).length
  }
}

/** heads sharing an evenly-split reward; 1 = not shared */
export function shareSplit(c: Pick<HaulingContract, 'sharedWith' | 'sharedWithMe' | 'sharerLeft'>): number {
  if (c.sharedWith && c.sharedWith.length) return 1 + c.sharedWith.length
  return c.sharedWithMe && !c.sharerLeft ? 2 : 1
}

export function toHistoryEntry(
  c: HaulingContract,
  status: HistoryStatus,
  runId: string,
  endedAt: string
): HistoryEntry {
  const destinations = [...new Set(c.objectives.map((o) => o.destination))]
  const totalScu = c.objectives.reduce((a, o) => a + o.scuAmount, 0)
  // unmarked: completed full, abandon zero
  const deliveredScu = c.objectives.reduce(
    (a, o) => a + (o.deliveredScu ?? (status === 'completed' ? o.scuAmount : 0)),
    0
  )
  const completionPct =
    totalScu > 0 ? Math.min(1, deliveredScu / totalScu) : status === 'completed' ? 1 : 0
  const split = shareSplit(c)
  const payout = estimatePayout(c.reward, completionPct, split)
  return {
    id: c.id,
    ref: c.ref,
    title: c.title,
    rank: c.rank,
    haulType: c.haulType,
    pickup: c.pickup,
    reward: c.reward,
    totalScu,
    totalBoxes: c.objectives.reduce((a, o) => a + boxCount(o.boxes), 0),
    destinations,
    objectiveCount: c.objectives.length,
    status,
    completionPct,
    payout,
    shareSplit: split > 1 ? split : undefined,
    acceptedAt: c.acceptedAt,
    endedAt,
    runId,
    dataSource: c.dataSource
  }
}

export function packBoxes(
  contracts: HaulingContract[],
  order: string[],
  includeDelivered = false
): Array<{
  id: string
  size: number
  color: string
  dest: string
  commodity: string
  stopIdx: number
  objectiveId: string
  bucketId: string
  /** ordinal within its objective */
  slot: number
}> {
  const stops = deriveStops(contracts, order)
  const live = activeContracts(contracts)
  const out: Array<{
    id: string
    size: number
    color: string
    dest: string
    commodity: string
    stopIdx: number
    objectiveId: string
    bucketId: string
    slot: number
  }> = []
  let n = 0
  for (const stop of stops) {
    for (const c of live) {
      for (const o of c.objectives) {
        if (o.destination !== stop.destination) continue
        if (o.delivered && !includeDelivered) continue // already off the ship
        let slot = 0
        for (const size of boxList(o.boxes)) {
          out.push({
            id: `pk-${n++}`,
            size,
            color: stop.color,
            dest: stop.code || stop.name,
            commodity: o.commodity,
            stopIdx: stop.idx,
            objectiveId: o.id,
            bucketId: o.id,
            slot: slot++
          })
        }
      }
    }
  }
  return out
}
