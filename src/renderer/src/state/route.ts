import type { HaulingContract, Location } from '@shared/types'
import { planRoute, type RouteJob, type RouteResult } from '@shared/route'
import { planHold, seatsAlone } from '@shared/hold'
import type { Placement } from '@shared/packer'
import type { CargoGrid } from '@shared/cargoGrids'
import { boxList, calculateBoxes } from '@shared/box'
import { pickupAmounts } from '@shared/pickups'
import { placeOf } from '@shared/markerResolve'
import { splitDestination } from '../data/stations'
import { activeContracts } from './manifest'

export interface RouteNode {
  key: string
  label: string
  code: string
  region: string
  uexId?: number
  /** undefined => unmatched */
  x?: number
  y?: number
  z?: number
  system?: string
  destStrings: string[]
}

interface JobInfo {
  pickupNode: number
  destNode: number
  scu: number
  /** actual sizes, not just the scu sum */
  boxes: number[]
  commodity: string
  contractId: string
  objectiveId: string
}

export interface StepRef {
  contractId: string
  objectiveId: string
  /** scu moved this step */
  scu: number
  /** absent on older models */
  boxes?: number[]
}

export interface RouteModel {
  nodes: RouteNode[]
  jobs: RouteJob[]
  jobInfo: JobInfo[]
  depot?: number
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

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// city to LEO overhead
const CITY_LEO: Record<string, string> = {
  area18: 'Baijini Point',
  'riker memorial spaceport': 'Baijini Point',
  lorville: 'Everus Harbor',
  'teasa spaceport': 'Everus Harbor',
  'new babbage': 'Port Tressler',
  'new babbage interstellar spaceport': 'Port Tressler',
  'nb int spaceport': 'Port Tressler',
  orison: 'Seraphim Station',
  'august dunlow spaceport': 'Seraphim Station'
}

// spaceports lack coords, borrow LEO's
function withCityCoords(locations: Location[]): Location[] {
  return locations.map((l) => {
    if (typeof l.x === 'number') return l
    const leoName = CITY_LEO[norm(l.name)]
    if (!leoName) return l
    const leo = locations.find((p) => norm(p.name) === norm(leoName) && typeof p.x === 'number')
    return leo ? { ...l, x: leo.x, y: leo.y, z: leo.z, system: l.system ?? leo.system } : l
  })
}

export function matchLocation(raw: string, locations: Location[]): Location | null {
  if (!raw || !locations.length) return null
  const split = splitDestination(raw)
  const code = split.code.toLowerCase()
  if (code) {
    const byCode = locations.find((l) => l.code.toLowerCase() === code)
    if (byCode) return byCode
  }
  const n = norm(raw)
  const byExact =
    locations.find((l) => norm(l.name) === n || norm(l.code) === n) ??
    locations.find((l) => l.aliases?.some((a) => norm(a) === n))
  if (byExact) return byExact
  // one name contains the other
  const byContains = locations.find((l) => {
    const ln = norm(l.name)
    return ln.includes(n) || n.includes(ln)
  })
  return byContains ?? null
}

/** system prefix from a code */
function systemOf(code: string): string {
  const m = /^([A-Za-z]{3})\b/.exec(code)
  return m ? m[1].toUpperCase() : ''
}

interface Pos {
  x: number
  y: number
  z: number
  system: string
}
function hasPos(n: { x?: number; system?: string }): n is Pos & typeof n {
  return typeof n.x === 'number' && typeof n.system === 'string'
}
/** gigameters, coords in meters */
function dist3(a: Pos, b: Pos): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const dz = a.z - b.z
  return Math.sqrt(dx * dx + dy * dy + dz * dz) / 1e9
}
type Gate = Pos & { to: string }

// "Nyx Gateway (Stanton)" sits in stanton and jumps to nyx
function gatesOf(locations: Location[]): Gate[] {
  const gates: Gate[] = []
  for (const l of locations) {
    const m = /^(.+?)\s+gateway\b/i.exec(l.name)
    if (m && hasPos(l)) gates.push({ x: l.x, y: l.y, z: l.z, system: l.system, to: m[1].trim().toLowerCase() })
  }
  return gates
}

/** cheapest gate to gate travel, jumps included */
function gateCosts(gates: Gate[]): number[][] {
  const n = gates.length
  const d = gates.map((g, i) =>
    gates.map((h, j) => {
      if (i === j) return 0
      if (g.system === h.system) return dist3(g, h)
      return g.to === h.system && h.to === g.system ? GATE_HOP_GM : Infinity
    })
  )
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) if (d[i][k] + d[k][j] < d[i][j]) d[i][j] = d[i][k] + d[k][j]
  return d
}

/** uex id, else name + system */
function sameLoc(a: Location | null, b: Location | null): boolean {
  if (!a || !b) return false
  if (a.uexId && b.uexId) return a.uexId === b.uexId
  return norm(a.name) === norm(b.name) && (a.system ?? '') === (b.system ?? '')
}

const without = (from: number[], gone: number[]): number[] => {
  const left = [...from]
  for (const b of gone) left.splice(left.indexOf(b), 1)
  return left
}

// split by what the grid seats in one empty-hold load
function chunkToFit(
  boxes: number[],
  cap: number,
  bays: CargoGrid[],
  fixtures?: ReadonlyMap<string, Placement>
): number[][] {
  const chunks: number[][] = []
  let rest = [...boxes].sort((x, y) => y - x)
  while (rest.length) {
    const take: number[] = []
    let scu = 0
    for (const b of rest) {
      if (cap > 0 && scu + b > cap) continue
      take.push(b)
      scu += b
    }
    // over the scu cap alone; the route calls it unfittable
    if (!take.length) take.push(rest[0])
    const load = take.map((size, k) => ({ id: String(k), size, color: '', dest: '', stopIdx: 0 }))
    const lost = new Set(planHold(bays, [{ load, drop: [] }], { fixtures }).snaps[0]?.unplaced.map((b) => b.id))
    const seated = take.filter((_, k) => !lost.has(String(k)))
    // nothing seats even alone: each rides as its own job
    const out = seated.length ? [seated] : take.map((b) => [b])
    chunks.push(...out)
    rest = without(rest, out.flat())
  }
  return chunks
}

// split oversized bucket to fit
function chunkToCapacity(boxes: number[], cap: number): number[][] {
  const sorted = [...boxes].sort((a, b) => b - a)
  const bins: number[][] = []
  const sums: number[] = []
  for (const b of sorted) {
    let placed = false
    for (let i = 0; i < bins.length; i++) {
      if (sums[i] + b <= cap) {
        bins[i].push(b)
        sums[i] += b
        placed = true
        break
      }
    }
    if (!placed) {
      bins.push([b])
      sums.push(b)
    }
  }
  return bins
}

export function buildRouteModel(
  contracts: HaulingContract[],
  locations: Location[],
  startLocation?: string,
  capacity?: number,
  bays?: CargoGrid[],
  fixtures?: ReadonlyMap<string, Placement>,
  offGrid?: ReadonlyMap<string, string>
): RouteModel {
  if (fixtures?.size && capacity && capacity > 0) {
    let scu = 0
    for (const [, p] of fixtures) scu += p.box.size
    capacity = Math.max(1, capacity - scu)
  }
  const nodes: RouteNode[] = []
  const byKey = new Map<string, number>()

  // forced start loads at depot
  const startLoc = startLocation ? placeOf(matchLocation(startLocation, locations), locations) : null
  let depot: number | undefined
  if (startLoc) {
    const split = splitDestination(startLoc.name)
    depot = nodes.length
    byKey.set('depot', depot)
    nodes.push({
      key: 'depot',
      label: startLoc.name,
      code: split.code,
      region: split.region,
      uexId: startLoc.uexId,
      x: startLoc.x,
      y: startLoc.y,
      z: startLoc.z,
      system: startLoc.system,
      destStrings: []
    })
  }

  const nodeFor = (raw: string, isDest: boolean): number => {
    const loc = placeOf(matchLocation(raw, locations), locations)
    if (!isDest && depot !== undefined && sameLoc(loc, startLoc)) return depot
    const split = splitDestination(raw)
    // uexId 0 isn't unique
    const key = loc
      ? loc.uexId
        ? `uex:${loc.uexId}`
        : `loc:${norm(loc.name)}|${loc.system ?? ''}`
      : `raw:${norm(raw)}`
    let idx = byKey.get(key)
    if (idx === undefined) {
      idx = nodes.length
      byKey.set(key, idx)
      nodes.push({
        key,
        label: loc?.name || raw.trim(),
        // location codes are uex nicknames
        code: loc ? splitDestination(loc.name).code : split.code,
        region: split.region,
        uexId: loc?.uexId,
        x: loc?.x,
        y: loc?.y,
        z: loc?.z,
        system: loc?.system,
        destStrings: []
      })
    }
    if (isDest && !nodes[idx].destStrings.includes(raw)) nodes[idx].destStrings.push(raw)
    return idx
  }

  const jobs: RouteJob[] = []
  const jobInfo: JobInfo[] = []
  const fits = bays?.length ? seatsAlone(bays, fixtures) : null
  let group = 0
  for (const c of activeContracts(contracts)) {
    for (const o of c.objectives) {
      // already submitted in-game, don't let a reroute re-add its stations
      if (o.delivered || o.turnedInScu !== undefined) continue
      group++
      const destNode = nodeFor(o.destination, true)
      // dedupe, repeats halve scu
      const rawPickups = o.pickups && o.pickups.length ? o.pickups : [c.pickup || '(unknown pickup)']
      const rawAmounts = o.pickups && o.pickups.length ? pickupAmounts(o) : [o.scuAmount]
      const seenPu = new Set<string>()
      const keep = rawPickups.map((p) => {
        const k = norm(p)
        if (seenPu.has(k)) return false
        seenPu.add(k)
        return true
      })
      const pickups = rawPickups.filter((_, i) => keep[i])
      const amounts = rawAmounts.filter((_, i) => keep[i])
      // uncounted stop still gets visited
      const maxBox = Math.max(...o.boxes.map((b) => b.scuSize), 1)
      const perPickup =
        pickups.length === 1
          ? [boxList(o.boxes)]
          : amounts.map((a) => (a == null ? [] : boxList(calculateBoxes(a, maxBox))))
      const parked = offGrid?.size
        ? boxList(o.boxes).flatMap((size, slot) => {
            const at = offGrid.get(`${o.id}#${slot}`)
            return at === undefined ? [] : [{ size, node: at.slice(0, at.lastIndexOf('#')) }]
          })
        : []
      pickups.forEach((pu, i) => {
        const pickupNode = nodeFor(pu || '(unknown pickup)', false)
        if (pickupNode === destNode) return
        // off-grid boxes travel, no grid room
        const want = parked.filter((p) => pickups.length === 1 || p.node === nodes[pickupNode].key).map((p) => p.size)
        const off: number[] = []
        const boxes = perPickup[i].filter((b) => {
          const k = want.indexOf(b)
          if (k >= 0) want.splice(k, 1)
          // no bay takes it, so the grid asks won't-fit
          else if (!fits || fits(b)) return true
          off.push(b)
          return false
        })
        const addJob = (b: number[]): void => {
          const full = off.length ? [...b, ...off.splice(0)] : b
          jobs.push({ pickup: pickupNode, dest: destNode, scu: b.reduce((a, v) => a + v, 0), boxes: b, group })
          jobInfo.push({
            pickupNode,
            destNode,
            scu: full.reduce((a, v) => a + v, 0),
            boxes: full,
            commodity: o.commodity,
            contractId: c.id,
            objectiveId: o.id
          })
        }
        // split by what one load can actually take
        if (!boxes.length && off.length) {
          addJob([])
        } else if (bays && bays.length) {
          for (const chunk of chunkToFit(boxes, capacity ?? 0, bays, fixtures)) addJob(chunk)
        } else if (capacity && capacity > 0 && boxes.reduce((a, v) => a + v, 0) > capacity) {
          for (const chunk of chunkToCapacity(boxes, capacity)) addJob(chunk)
        } else {
          addJob(boxes)
        }
      })
    }
  }
  return { nodes, jobs, jobInfo, depot }
}

// gigameters, dwarfs any in-system hop
const GATE_HOP_GM = 50
const CROSS_SYSTEM_GM = 200

/** nxn travel-cost matrix in gigameters */
function buildDistMatrix(
  nodes: RouteNode[],
  locations: Location[]
): { dist: number[][]; usedReal: boolean } {
  const n = nodes.length
  const gates = gatesOf(locations)
  const via = gateCosts(gates)
  // leave through a gate in a's system, arrive at one in b's
  const crossSystem = (a: Pos, b: Pos): number => {
    let best = Infinity
    gates.forEach((g, i) => {
      if (g.system !== a.system) return
      gates.forEach((h, j) => {
        if (h.system === b.system) best = Math.min(best, dist3(a, g) + via[i][j] + dist3(h, b))
      })
    })
    return best
  }
  // fallback when a node has no coords
  const groupCost = (a: RouteNode, b: RouteNode): number => {
    if (a.region && a.region === b.region) return 5
    const sa = systemOf(a.code)
    const sb = systemOf(b.code)
    if (sa && sa === sb) return 25
    if (sa && sb) return CROSS_SYSTEM_GM
    return 25
  }

  let usedReal = false
  const dist: number[][] = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = nodes[i]
      const b = nodes[j]
      let cost: number
      if (hasPos(a) && hasPos(b)) {
        if (a.system === b.system) {
          cost = dist3(a, b)
          usedReal = true
        } else {
          cost = crossSystem(a, b)
          if (Number.isFinite(cost)) usedReal = true
          else cost = CROSS_SYSTEM_GM
        }
      } else cost = groupCost(a, b)
      dist[i][j] = cost
      dist[j][i] = cost
    }
  }
  return { dist, usedReal }
}

export function computeRoutePlan(
  contracts: HaulingContract[],
  locations: Location[],
  capacity: number,
  startLocation?: string,
  bays?: CargoGrid[],
  manualOrder?: string[],
  deferred?: string[],
  aboard?: ReadonlySet<string>,
  startKey?: string,
  fixtures?: ReadonlyMap<string, Placement>,
  grabbed?: ReadonlySet<string>,
  offGrid?: ReadonlyMap<string, string>,
  pins?: ReadonlyMap<string, number>,
  gap?: number
): RoutePlan | null {
  locations = withCityCoords(locations)
  const model = buildRouteModel(contracts, locations, startLocation, capacity, bays, fixtures, offGrid)
  if (model.nodes.length < 2 || model.jobs.length === 0) return null
  const { dist, usedReal } = buildDistMatrix(model.nodes, locations)

  // already aboard: no pickup visit, and deferral doesn't apply
  const aboardJobs = aboard?.size
    ? new Set(model.jobInfo.flatMap((j, i) => (aboard.has(j.objectiveId) ? [i] : [])))
    : undefined

  const grabbedJobs = grabbed?.size
    ? new Set(model.jobInfo.flatMap((j, i) => (grabbed.has(j.objectiveId) && !aboardJobs?.has(i) ? [i] : [])))
    : undefined

  // objectives the user sent to a later trip -> their job indices
  const deferSet = deferred && deferred.length ? new Set(deferred) : null
  const deferredJobs = deferSet
    ? new Set(model.jobInfo.flatMap((j, i) => (deferSet.has(j.objectiveId) && !aboardJobs?.has(i) ? [i] : [])))
    : undefined

  // pair city nodes with their LEO
  const nodeByName = new Map(model.nodes.map((n, i) => [norm(n.label), i]))
  const cityToLeo = new Map<number, number>()
  model.nodes.forEach((n, i) => {
    const leo = CITY_LEO[norm(n.label)]
    const leoIdx = leo ? nodeByName.get(norm(leo)) : undefined
    if (leoIdx !== undefined) cityToLeo.set(i, leoIdx)
  })

  // mid-walk re-plan starts where the ship is
  const startNode = startKey !== undefined ? model.nodes.findIndex((n) => n.key === startKey) : -1

  // saved order, new stops last, ship's stop first
  let fixedOrder: number[] | undefined
  if (manualOrder && manualOrder.length) {
    const byKey = new Map(model.nodes.map((n, i) => [n.key, i]))
    const seq: number[] = []
    const used = new Set<number>()
    if (startNode >= 0 && !manualOrder.includes(model.nodes[startNode].key)) {
      seq.push(startNode)
      used.add(startNode)
    }
    for (const key of manualOrder) {
      const idx = byKey.get(key)
      if (idx !== undefined) {
        seq.push(idx)
        used.add(idx)
      }
    }
    for (let i = 0; i < model.nodes.length; i++) if (!used.has(i)) seq.push(i)
    fixedOrder = seq
  }

  const pinnedJobs =
    pins?.size && fixedOrder
      ? new Map(
          model.jobInfo.flatMap((j, i) => {
            const v = pins.get(`${j.objectiveId}@${model.nodes[j.pickupNode].key}`)
            return v === undefined || aboardJobs?.has(i) ? [] : [[i, v] as [number, number]]
          })
        )
      : undefined

  const result = planRoute({
    n: model.nodes.length,
    jobs: model.jobs,
    dist,
    capacity,
    start: startNode >= 0 ? startNode : model.depot,
    bays,
    fixedOrder,
    cityToLeo,
    deferred: deferredJobs,
    aboard: aboardJobs,
    grabbed: grabbedJobs,
    pinned: pinnedJobs,
    fixtures,
    gap
  })

  const refOf = (ji: number): StepRef => ({
    contractId: model.jobInfo[ji].contractId,
    objectiveId: model.jobInfo[ji].objectiveId,
    scu: model.jobInfo[ji].scu,
    boxes: [...model.jobInfo[ji].boxes]
  })
  // one ref per objective, chunks summed
  const aggregate = (jis: number[]): StepRef[] => {
    const by = new Map<string, StepRef>()
    for (const ji of jis) {
      const j = model.jobInfo[ji]
      const cur = by.get(j.objectiveId)
      if (cur) {
        cur.scu += j.scu
        cur.boxes = [...(cur.boxes ?? []), ...j.boxes]
      } else by.set(j.objectiveId, refOf(ji))
    }
    return [...by.values()]
  }

  const steps: RouteStep[] = result.stops.map((stop) => {
    const node = model.nodes[stop.node]
    const pickups: RouteLegItem[] = []
    const drops: RouteLegItem[] = []
    const deferSeen = new Set<string>()
    const deferRefs: StepRef[] = []
    for (const ji of stop.pickJobs) {
      const j = model.jobInfo[ji]
      pickups.push({ commodity: j.commodity, scu: j.scu, other: model.nodes[j.destNode].label })
    }
    for (const ji of stop.dropJobs) {
      const j = model.jobInfo[ji]
      drops.push({ commodity: j.commodity, scu: j.scu, other: model.nodes[j.pickupNode].label })
    }
    const loadRefs = aggregate(stop.pickJobs)
    const dropRefs = aggregate(stop.dropJobs)
    for (const ji of stop.deferJobs ?? []) {
      const j = model.jobInfo[ji]
      if (!deferSeen.has(j.objectiveId)) {
        deferSeen.add(j.objectiveId)
        deferRefs.push(refOf(ji))
      }
    }
    return {
      nodeKey: node.key,
      label: node.label,
      code: node.code,
      region: node.region,
      pickups,
      drops,
      loadRefs,
      dropRefs,
      deferRefs,
      loadAfter: stop.loadAfter,
      trip: stop.trip
    }
  })

  // delivery order follows drops
  const destOrder: string[] = []
  for (const stop of result.stops) {
    if (!stop.dropJobs.length) continue
    for (const s of model.nodes[stop.node].destStrings) if (!destOrder.includes(s)) destOrder.push(s)
  }
  for (const node of model.nodes) {
    for (const s of node.destStrings) if (!destOrder.includes(s)) destOrder.push(s)
  }

  // one key per stop, the drag sequence
  const stopKeys = result.stops.map((s) => model.nodes[s.node].key)

  const trips = result.stops.length ? Math.max(...result.stops.map((s) => s.trip)) + 1 : 0
  const first = steps[0]

  // scu aboard at trip 0's peak
  const trip1Scu: Record<string, number> = {}
  {
    const aboard = new Set<number>()
    let bestLoad = -1
    let peak = new Set<number>()
    for (const stop of result.stops) {
      if (stop.trip !== 0) break
      for (const ji of stop.dropJobs) aboard.delete(ji)
      for (const ji of stop.pickJobs) aboard.add(ji)
      if (stop.loadAfter > bestLoad) {
        bestLoad = stop.loadAfter
        peak = new Set(aboard)
      }
    }
    for (const ji of peak) {
      const o = model.jobInfo[ji].objectiveId
      trip1Scu[o] = (trip1Scu[o] ?? 0) + model.jobInfo[ji].scu
    }
  }
  const matchedObjectives = [...new Set(model.jobInfo.map((j) => j.objectiveId))]

  return {
    steps,
    destOrder,
    stopKeys,
    totalDistance: result.totalDistance,
    feasible: result.feasible,
    peakLoad: result.peakLoad,
    capacity,
    trips,
    startLoad: first?.loadAfter ?? 0,
    startStop: first?.label ?? '',
    method: result.method,
    reason: result.reason,
    usedRealDistance: usedReal,
    trip1Scu,
    matchedObjectives
  }
}

/** stop order for a re-sequenced plan; -1 is a new `extra` visit */
export function reseat(
  plan: RoutePlan,
  prev: string[],
  pins: Record<string, number>,
  seq: number[],
  extra = ''
): { stopOrder: string[]; pins: Record<string, number> } {
  // walked stops stay up front for step-backs
  const live = new Set([...plan.stopKeys, extra])
  const behind = prev.filter((k, i) => !live.has(k) && prev.indexOf(k) === i)
  const stopOrder = [...behind, ...seq.map((i) => (i < 0 ? extra : plan.stopKeys[i]))]
  const off = behind.length
  const out: Record<string, number> = {}
  for (const key of Object.keys(pins)) {
    const at = key.lastIndexOf('@')
    const id = key.slice(0, at)
    const node = key.slice(at + 1)
    const s = plan.steps.findIndex((st) => st.nodeKey === node && st.loadRefs.some((r) => r.objectiveId === id))
    const pos = s < 0 ? -1 : seq.indexOf(s)
    // picked up or gone
    if (pos < 0) continue
    out[key] = stopOrder.slice(0, off + pos).filter((k) => k === node).length
  }
  return { stopOrder, pins: out }
}

/** order + pins loading these pickups on step `at`'s visit */
export function mergeOrder(
  plan: RoutePlan,
  prev: string[],
  pins: Record<string, number>,
  nodeKey: string,
  at: number,
  objectiveIds: string[]
): { stopOrder: string[]; pins: Record<string, number> } | null {
  if (at < 0 || at >= plan.steps.length || !objectiveIds.length) return null
  const seq = plan.stopKeys.map((_, i) => i)
  // card lacks this node: add a visit after it
  let target = at
  if (plan.steps[at].nodeKey !== nodeKey) {
    seq.splice(at + 1, 0, -1)
    target = -1
  }
  const next = reseat(plan, prev, pins, seq, nodeKey)
  const visit = seq.slice(0, seq.indexOf(target)).filter((i) => i < 0 || plan.stopKeys[i] === nodeKey).length
  for (const id of objectiveIds) next.pins[`${id}@${nodeKey}`] = visit
  return next
}

// unmatched returns Infinity, shows full
export function firstTripBudget(plan: RoutePlan): (objectiveId: string) => number {
  const matched = new Set(plan.matchedObjectives)
  return (id) => (matched.has(id) ? plan.trip1Scu[id] ?? 0 : Infinity)
}
