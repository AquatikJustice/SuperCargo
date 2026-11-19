import React, { useMemo, useState } from 'react'
import type { BoxAllocation } from '@shared/types'
import { useStore } from '../state/store'
import { C, F, GLOW, fmt, fmtDistance } from '../theme'
import { deriveStopsWithPickups, deriveRouteStops, deriveContracts, deriveTotals, activeContracts, offGridByObjective, normLoc, type Stop, type StopItem, type PickupItem, type OffGridTally } from '../state/manifest'
import type { MergeProbe } from '../state/merge'
import { aboardAt, buildLoadingSteps, filterDeferredSteps, loadProfile } from '../state/loading'
import { gridCapacity } from '@shared/cargoGrids'
import PageHeader, { PAGE_PADDING } from '../components/PageHeader'
import { Btn, ScuInput, useCanEdit } from '../components/ui'
import LoadBar from '../components/LoadBar'
import Typeahead from '../components/Typeahead'
import TurnInModal from '../components/TurnInModal'
import BoxEditModal from '../components/BoxEditModal'
import MergeModal, { MergeIcon } from '../components/MergeModal'

const ITEM_GRID = '118px 1fr minmax(160px, 1fr) 70px 104px'

export default function ManifestPage(): React.ReactElement {
  const contracts = useStore((s) => s.contracts)
  const order = useStore((s) => s.order)
  const startLocation = useStore((s) => s.startLocation)
  const groupBy = useStore((s) => s.groupBy)
  const setGroupBy = useStore((s) => s.setGroupBy)
  const showBoxMath = useStore((s) => s.showBoxMath)
  const activeShip = useStore((s) => s.settings.activeShip)
  const installedModules = useStore((s) => s.settings.installedModules)
  const route = useStore((s) => s.route)
  const loadingActive = useStore((s) => s.loadingActive)
  const loadingIdx = useStore((s) => s.loadingIdx)
  const walk = useStore((s) => s.loadingSteps)
  const deferredObjectives = useStore((s) => s.deferredObjectives)
  const grabbedObjectives = useStore((s) => s.grabbedObjectives)
  const openCapture = useStore((s) => s.openCapture)
  const turnInDestination = useStore((s) => s.turnInDestination)
  const unmarkTurnIn = useStore((s) => s.unmarkTurnIn)
  const looseBoxes = useStore((s) => s.looseBoxes)
  const setObjectiveBoxes = useStore((s) => s.setObjectiveBoxes)
  const canEdit = useCanEdit()

  const [turnIn, setTurnIn] = useState<{ stop: Stop; item: StopItem } | null>(null)
  const [editBoxes, setEditBoxes] = useState<{ contractId: string; objectiveId: string; commodity: string; scu: number; boxes: BoxAllocation[] } | null>(null)

  const openBoxEdit = (contractId: string, objectiveId: string): void => {
    const c = contracts.find((c) => c.id === contractId)
    const o = c?.objectives.find((o) => o.id === objectiveId)
    if (c && o) setEditBoxes({ contractId, objectiveId, commodity: o.commodity, scu: o.scuAmount, boxes: o.boxes })
  }

  const offGrid = useMemo(() => offGridByObjective(contracts, looseBoxes), [contracts, looseBoxes])

  const stops = useMemo(
    () =>
      route
        ? deriveRouteStops(contracts, route, order)
        : deriveStopsWithPickups(contracts, order, startLocation),
    [route, contracts, order, startLocation]
  )
  const totals = useMemo(
    () => deriveTotals(stops.filter((s) => !s.pickupOnly), contracts),
    [stops, contracts]
  )
  const derivedContracts = useMemo(() => deriveContracts(activeContracts(contracts)), [contracts])

  // usable bays only, no elevators or secure storage
  const capMax = gridCapacity(activeShip, installedModules[activeShip] ?? [])
  const storAlls = useStore((s) => s.storAlls)
  const reserved = (storAlls[activeShip] ?? []).reduce((a, c) => a + c.size, 0)
  // mid-walk the cursor indexes the walk, not the route
  const loadSteps = useMemo(() => {
    if (loadingActive && walk) {
      const ticked = new Set(contracts.flatMap((c) => c.objectives.filter((o) => o.pickedUpAt?.length).map((o) => o.id)))
      return filterDeferredSteps(walk, new Set(deferredObjectives), (id) => ticked.has(id), new Set(grabbedObjectives))
    }
    return route ? buildLoadingSteps(contracts, route, order) : []
  }, [loadingActive, walk, deferredObjectives, grabbedObjectives, route, contracts, order])
  const { series, peak } = useMemo(() => loadProfile(loadSteps), [loadSteps])
  const turnedIn = useMemo(() => {
    const r: Record<string, number> = {}
    for (const c of contracts) for (const o of c.objectives) if (o.turnedInScu !== undefined) r[o.id] = o.turnedInScu
    return r
  }, [contracts])
  // 0 until you're actually walking the load
  const aboard = loadingActive ? aboardAt(loadSteps, series, loadingIdx, turnedIn) : 0

  if (totals.contracts === 0) {
    return (
      <div style={{ padding: PAGE_PADDING }}>
        <PageHeader title="CARGO MANIFEST" subtitle="No active contracts" />
        <EmptyState onAdd={canEdit ? () => openCapture() : undefined} />
      </div>
    )
  }

  return (
    <div style={{ padding: PAGE_PADDING }}>
      <PageHeader
        title="CARGO MANIFEST"
        subtitle={`${totals.contracts} active contracts, ${stops.filter((s) => !s.done).length} stops`}
        right={<GroupToggle groupBy={groupBy} setGroupBy={setGroupBy} />}
      />

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'stretch',
          borderTop: `1px solid ${C.lineStrong}`,
          borderBottom: `1px solid ${C.lineStrong}`,
          marginBottom: 26
        }}
      >
        <SummaryStat label="TOTAL SCU" value={fmt(totals.scu)} first />
        <SummaryStat label="BOXES" value={fmt(totals.boxes)} />
        <SummaryStat label="STOPS" value={String(stops.filter((s) => !s.done).length)} />
        <SummaryStat label="DISTANCE" value={route ? fmtDistance(route.totalDistance) : 'N/A'} />
        <div style={{ flex: 1, minWidth: 240, padding: '16px 0 16px 34px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <LoadBar current={aboard} peak={peak} capacity={capMax} reserved={reserved} />
        </div>
      </div>

      <StartLocationPicker />

      {canEdit && (
        <MissingObjectivesBanner
          contracts={derivedContracts.filter((c) => c.objCount === 0)}
          onAdd={openCapture}
        />
      )}

      {groupBy === 'destination' ? (
        <ByDestination stops={stops} showBoxMath={showBoxMath} holdScu={capMax} offGrid={offGrid} onTurnIn={(stop, item) => setTurnIn({ stop, item })} onEditBoxes={canEdit ? openBoxEdit : undefined} />
      ) : (
        <ByContract contracts={derivedContracts} showBoxMath={showBoxMath} onEditBoxes={canEdit ? openBoxEdit : undefined} />
      )}

      {turnIn && (
        <TurnInModal
          heading={turnIn.stop.code ? `${turnIn.stop.code} ${turnIn.stop.name}` : turnIn.stop.name}
          sub="Mark what you handed over. You can change it until the contract completes."
          items={[
            {
              objectiveId: turnIn.item.objectiveId,
              contractId: turnIn.item.contractId,
              breakdown: turnIn.item.boxStr,
              commodity: turnIn.item.commodity,
              ref: turnIn.item.ref,
              totalScu: turnIn.item.scu,
              turnedInScu: turnIn.item.turnedInScu
            }
          ]}
          onSave={(entries) => {
            turnInDestination(entries)
            setTurnIn(null)
          }}
          onUnmark={(ids) => {
            unmarkTurnIn(ids)
            setTurnIn(null)
          }}
          onClose={() => setTurnIn(null)}
        />
      )}

      {editBoxes && (
        <BoxEditModal
          commodity={editBoxes.commodity}
          scu={editBoxes.scu}
          boxes={editBoxes.boxes}
          onClose={() => setEditBoxes(null)}
          onSave={(boxes) => {
            setObjectiveBoxes(editBoxes.contractId, editBoxes.objectiveId, boxes)
            setEditBoxes(null)
          }}
        />
      )}
    </div>
  )
}

function MissingObjectivesBanner({
  contracts,
  onAdd
}: {
  contracts: ReturnType<typeof deriveContracts>
  onAdd: (id: string) => void
}): React.ReactElement | null {
  if (contracts.length === 0) return null
  const first = contracts[0]
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        padding: '13px 16px',
        marginBottom: 22,
        border: `1px solid ${C.amber}`,
        background: 'rgba(216,166,74,0.06)'
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: C.amber, flex: 'none' }} />
      <div style={{ flex: 1, fontFamily: F.body, fontSize: 13, color: C.textBody, lineHeight: 1.5 }}>
        {contracts.length === 1 ? '1 contract needs' : `${contracts.length} contracts need`} details.
        Add them on the Contracts tab.
      </div>
      <Btn
        onClick={() => onAdd(first.id)}
        style={{
          border: `1px solid ${C.amber}`,
          background: 'transparent',
          color: C.amber,
          fontFamily: F.display,
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.14em',
          padding: '7px 13px',
          cursor: 'pointer',
          flex: 'none'
        }}
        hoverStyle={{ background: 'rgba(216,166,74,0.12)' }}
      >
        ADD OBJECTIVES {first.ref}
      </Btn>
    </div>
  )
}

function StartLocationPicker(): React.ReactElement | null {
  const startLocation = useStore((s) => s.startLocation)
  const setStartLocation = useStore((s) => s.setStartLocation)
  const locations = useStore((s) => s.locations)
  const route = useStore((s) => s.route)
  const names = useMemo(() => locations.map((l) => l.name), [locations])
  const loadHere = route?.steps.find((s) => s.nodeKey === 'depot')?.loadAfter ?? 0
  const canEdit = useCanEdit()
  if (!canEdit && !startLocation) return null

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 22 }}>
      <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.2em', color: C.dim, flex: 'none' }}>
        STARTING AT
      </span>
      <div style={{ flex: '1 1 240px', minWidth: 220, maxWidth: 380 }}>
        {canEdit ? (
          <Typeahead
            value={startLocation}
            options={names}
            freeText={false}
            search
            maxResults={12}
            onSelect={setStartLocation}
            placeholder="Where you're starting (optional)"
          />
        ) : (
          <span style={{ fontFamily: F.body, fontSize: 15, color: C.text }}>{startLocation}</span>
        )}
      </div>
      {startLocation && (
        <>
          {loadHere > 0 && (
            <span style={{ fontFamily: F.body, fontSize: 12.5, color: C.acc, flex: 'none' }}>
              ↥ load {fmt(loadHere)} SCU here
            </span>
          )}
          {canEdit && (
          <Btn
            onClick={() => setStartLocation('')}
            title="Clear the starting location"
            style={{
              border: `1px solid ${C.lineStrong}`,
              background: 'transparent',
              color: C.dim,
              fontFamily: F.display,
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: '0.14em',
              padding: '6px 10px',
              cursor: 'pointer',
              flex: 'none'
            }}
            hoverStyle={{ border: `1px solid ${C.acc}`, color: C.text }}
          >
            CLEAR
          </Btn>
          )}
        </>
      )}
    </div>
  )
}

function SummaryStat({ label, value, first }: { label: string; value: string; first?: boolean }): React.ReactElement {
  return (
    <div
      style={{
        flex: '0 0 auto',
        padding: first ? '16px 34px 16px 0' : '16px 34px',
        borderRight: `1px solid ${C.lineFaint}`
      }}
    >
      <div style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.2em', color: C.dim }}>{label}</div>
      <div style={{ fontFamily: F.mono, fontSize: 30, fontWeight: 600, color: C.text, textShadow: GLOW, lineHeight: 1.15 }}>
        {value}
      </div>
    </div>
  )
}

function GroupToggle({
  groupBy,
  setGroupBy
}: {
  groupBy: 'destination' | 'contract'
  setGroupBy: (g: 'destination' | 'contract') => void
}): React.ReactElement {
  const tab = (id: 'destination' | 'contract', label: string): React.ReactElement => {
    const active = groupBy === id
    return (
      <Btn
        onClick={() => setGroupBy(id)}
        style={{
          border: 0,
          background: active ? C.accFill : 'transparent',
          color: active ? C.text : C.dim,
          textShadow: active ? GLOW : 'none',
          fontFamily: F.display,
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.14em',
          padding: '7px 14px',
          cursor: 'pointer',
          borderBottom: `2px solid ${active ? C.acc : 'transparent'}`
        }}
        hoverStyle={active ? {} : { color: C.body }}
      >
        {label}
      </Btn>
    )
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.2em', color: C.dim }}>GROUP BY</span>
      <div style={{ display: 'flex', border: `1px solid ${C.lineStrong}` }}>
        {tab('destination', 'DESTINATION')}
        {tab('contract', 'CONTRACT')}
      </div>
    </div>
  )
}

function ByDestination({
  stops,
  showBoxMath,
  holdScu,
  offGrid,
  onTurnIn,
  onEditBoxes
}: {
  stops: Stop[]
  showBoxMath: boolean
  holdScu: number
  offGrid: Map<string, OffGridTally>
  onTurnIn: (stop: Stop, item: StopItem) => void
  onEditBoxes?: (contractId: string, objectiveId: string) => void
}): React.ReactElement {
  const canEdit = useCanEdit()
  const route = useStore((s) => s.route)
  const visitPins = useStore((s) => s.visitPins)
  const reorderStops = useStore((s) => s.reorderStops)
  const mergePickups = useStore((s) => s.mergePickups)
  const probeMerge = useStore((s) => s.probeMerge)
  const splitPickups = useStore((s) => s.splitPickups)
  const notify = useStore((s) => s.notify)
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [over, setOver] = useState<{ idx: number; merge: boolean } | null>(null)
  const [ask, setAsk] = useState<{ plan: MergePlan; initial: string[] } | null>(null)

  const station = (s: Stop): string => normLoc(s.destination)
  const loose = (s: Stop): PickupItem[] => (s.pickups ?? []).filter((p) => !p.picked && p.node)
  const mergeOf = (src: Stop, dst: Stop): MergePlan | null => {
    if (!route || src === dst || src.done || dst.done || !dst.steps?.length || station(src) !== station(dst)) return null
    const node = loose(src)[0]?.node
    if (!node) return null
    const lines = loose(src).filter((p) => p.node === node)
    const at = dst.steps.find((i) => route.steps[i]?.nodeKey === node) ?? dst.steps[dst.steps.length - 1]
    const later = dst.idx > src.idx
    // target keeps its own lines, else they swap
    const anchors = loose(dst).filter((p) => p.node === node).map((p) => p.objectiveId)
    return { node, at, lines, anchors, later, name: dst.destination || dst.name }
  }
  const canMerge = stops.some((a) => stops.some((b) => mergeOf(a, b)))
  const dragged = dragIdx !== null ? stops[dragIdx] : undefined

  const probe = (m: MergePlan, ids: string[]): MergeProbe | null => probeMerge(m.node, m.at, [...ids, ...m.anchors])
  const commitMerge = (m: MergePlan, ids: string[]): void => {
    mergePickups(m.node, m.at, [...ids, ...m.anchors])
    notify(`Merged ${ids.length} ${ids.length === 1 ? 'pickup' : 'pickups'} into your ${m.later ? 'later' : 'earlier'} visit to ${m.name}.`)
  }
  const startMerge = (m: MergePlan): void => {
    const ids = m.lines.map((l) => l.objectiveId)
    const full = probe(m, ids)
    // only a clean merge skips the ask
    if (!full || (mergeFits(full) && full.stops[1] <= full.stops[0] && full.trips[1] <= full.trips[0])) return commitMerge(m, ids)
    // preselect what seats, in card order
    const fits: string[] = []
    for (const id of ids) {
      const r = probe(m, [...fits, id])
      if (r && mergeFits(r)) fits.push(id)
    }
    setAsk({ plan: m, initial: fits })
  }
  const endDrag = (): void => {
    setDragIdx(null)
    setOver(null)
  }

  return (
    <div>
      {canEdit && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, color: C.faint }}>
          <DotsIcon />
          <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.18em' }}>
            {canMerge ? 'DRAG STOPS TO REORDER, OR ONTO ANOTHER VISIT TO THE SAME STATION TO MERGE PICKUPS' : 'DRAG STOPS TO REORDER DELIVERY'}
          </span>
        </div>
      )}

      {stops.map((stop) => {
        const movable = canEdit && !stop.done && !!stop.steps?.length
        const reorderable = movable && !stop.start
        // start stays put, its pickups can still move
        const draggable = reorderable || (movable && stops.some((o) => mergeOf(stop, o)))
        const merge = dragged ? mergeOf(dragged, stop) : null
        const reorder = !!dragged && reorderable && !!dragged.steps?.length && !dragged.start && station(dragged) !== station(stop)
        const isOver = over?.idx === stop.idx && dragIdx !== stop.idx
        const pinnedKeys = (stop.pickups ?? []).filter((p) => p.node && !p.picked && `${p.objectiveId}@${p.node}` in visitPins).map((p) => `${p.objectiveId}@${p.node}`)
        return (
        <div
          key={`${stop.idx}-${stop.pickupOnly ? 'p' : 'd'}-${stop.destination}`}
          draggable={draggable}
          onDragStart={(e) => {
            if (!draggable) return
            setDragIdx(stop.idx)
            try {
              e.dataTransfer.effectAllowed = 'move'
            } catch {
              /* ignore */
            }
          }}
          onDragOver={(e) => {
            if (!merge && !reorder) return
            e.preventDefault()
            if (over?.idx !== stop.idx || over.merge !== !!merge) setOver({ idx: stop.idx, merge: !!merge })
          }}
          onDragLeave={() => setOver((v) => (v?.idx === stop.idx ? null : v))}
          onDrop={(e) => {
            if (!dragged || (!merge && !reorder)) return
            e.preventDefault()
            if (merge) startMerge(merge)
            else reorderStops(dragged.steps ?? [], stop.steps ?? [])
            endDrag()
          }}
          onDragEnd={endDrag}
          style={{
            position: 'relative',
            marginBottom: 16,
            opacity: stop.done ? 0.6 : dragIdx === stop.idx ? 0.45 : 1,
            outline: isOver ? (over?.merge ? `2px dashed ${C.green}` : `1px solid ${C.accBorder}`) : 'none',
            outlineOffset: 6
          }}
        >
          {isOver && over?.merge && (
            <div
              style={{
                position: 'absolute',
                top: -17,
                right: 12,
                zIndex: 2,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '3px 10px',
                background: '#0a0d10',
                border: `1px solid ${C.green}`,
                color: C.green,
                fontFamily: F.display,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: '0.14em',
                pointerEvents: 'none'
              }}
            >
              <MergeIcon size={14} /> MERGE PICKUPS HERE
            </div>
          )}
          <StopHeader
            stop={stop}
            offCount={stop.items.reduce((n, it) => n + (offGrid.get(it.objectiveId)?.count ?? 0), 0)}
            onSplit={canEdit && pinnedKeys.length ? () => splitPickups(pinnedKeys) : undefined}
          />
          {!stop.pickupOnly && stop.items.map((item) => {
            // dim until picked up, lit while aboard, then color tracks turn-in fullness
            const tiColor =
              item.turnedInScu === undefined
                ? item.pickedUp
                  ? C.amber
                  : C.dim
                : item.turnedInScu >= item.scu
                  ? C.green
                  : item.turnedInScu <= 0
                    ? C.red
                    : C.amber
            const off = offGrid.get(item.objectiveId)
            return (
            <div
              key={item.objectiveId}
              style={{
                display: 'grid',
                gridTemplateColumns: ITEM_GRID,
                alignItems: 'center',
                gap: 18,
                padding: '7px 0 7px 39px',
                borderBottom: `1px solid ${C.lineSoft}`,
                opacity: item.delivered || item.turnedInScu !== undefined ? 0.45 : 1
              }}
            >
              <div
                style={{
                  fontFamily: F.mono,
                  fontSize: 17,
                  color: C.amber,
                  textShadow: GLOW,
                  textAlign: 'right',
                  textDecoration: item.delivered || item.turnedInScu !== undefined ? 'line-through' : 'none'
                }}
              >
                {item.scu}
                <span style={{ fontSize: 11, color: C.dim }}> SCU</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 11, minWidth: 0 }}>
                <span
                  style={{
                    fontFamily: F.body,
                    fontSize: 15,
                    color: C.amber,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {item.commodity}
                </span>
                <span style={{ fontFamily: F.mono, fontSize: 11, color: C.faint, flex: 'none' }}>[{item.ref}]</span>
                {off && <OffGridBadge variant="tag" />}
              </div>
              {showBoxMath ? (
                <div style={{ fontFamily: F.mono, fontSize: 13, color: off ? C.amber : '#b6bec0' }}>
                  {off ? (
                    `${off.breakdown} off grid`
                  ) : (
                    <BoxStr text={item.boxStr} onEdit={onEditBoxes && (() => onEditBoxes(item.contractId, item.objectiveId))} />
                  )}
                </div>
              ) : (
                <div />
              )}
              <div style={{ fontFamily: F.mono, fontSize: 12, color: C.dim, textAlign: 'right' }}>
                {item.boxCount} box
              </div>
              {item.delivered || !canEdit ? (
                <span />
              ) : (
                <Btn
                  onClick={() => onTurnIn(stop, item)}
                  title={item.turnedInScu !== undefined ? 'Edit what you delivered' : 'Record what you handed over'}
                  style={{ border: `1px solid ${tiColor}`, background: 'transparent', color: tiColor, fontFamily: F.display, fontSize: 10, fontWeight: 600, letterSpacing: '0.12em', padding: '6px 0', cursor: 'pointer', textAlign: 'center' }}
                  hoverStyle={{ background: 'rgba(255,255,255,0.06)', textShadow: GLOW }}
                >
                  {item.turnedInScu !== undefined ? '✎ DELIVERED' : 'TURN IN'}
                </Btn>
              )}
            </div>
            )
          })}
          {stop.pickups && stop.pickups.length > 0 && (
            <PickupSection
              items={stop.pickups}
              showBoxMath={showBoxMath}
              label={!stop.pickupOnly}
              onEditBoxes={onEditBoxes}
            />
          )}
        </div>
        )
      })}
      {ask && (
        <MergeModal
          station={ask.plan.name}
          later={ask.plan.later}
          lines={ask.plan.lines.map((l) => ({ objectiveId: l.objectiveId, commodity: l.commodity, ref: l.ref, scu: l.scu, boxCount: l.boxCount, boxStr: l.boxStr, destination: l.destination }))}
          initial={ask.initial}
          probe={(ids) => probe(ask.plan, ids)}
          onMerge={(ids) => {
            commitMerge(ask.plan, ids)
            setAsk(null)
          }}
          onClose={() => setAsk(null)}
        />
      )}
    </div>
  )
}

const mergeFits = (r: MergeProbe): boolean => !r.homeless.length && (r.feasible[1] || !r.feasible[0])

interface MergePlan {
  node: string
  /** route step the lines join */
  at: number
  lines: PickupItem[]
  anchors: string[]
  later: boolean
  name: string
}

function PickupSection({
  items,
  showBoxMath,
  label,
  onEditBoxes
}: {
  items: PickupItem[]
  showBoxMath: boolean
  label: boolean
  onEditBoxes?: (contractId: string, objectiveId: string) => void
}): React.ReactElement {
  const setPickedUp = useStore((s) => s.setPickedUp)
  const canEdit = useCanEdit()
  return (
    <div style={{ marginTop: 6 }}>
      {label && (
        <div style={{ padding: '8px 0 2px 39px', fontFamily: F.display, fontSize: 11, letterSpacing: '0.2em', color: C.green }}>
          ↑ PICK UP HERE
        </div>
      )}
      {items.map((it) => (
          <div
            key={`${it.objectiveId}-${it.pickupKey}`}
            style={{
              display: 'grid',
              gridTemplateColumns: ITEM_GRID,
              alignItems: 'center',
              gap: 18,
              padding: '6px 0 6px 39px',
              borderBottom: `1px solid ${C.lineSoft}`,
              opacity: it.picked ? 0.5 : 1
            }}
          >
            {it.counted ? (
              <div style={{ fontFamily: F.mono, fontSize: 17, color: C.green, textAlign: 'right', textDecoration: it.picked ? 'line-through' : 'none' }}>
                {it.scu}
                <span style={{ fontSize: 11, color: C.dim }}> SCU</span>
              </div>
            ) : (
              canEdit ? (
                <ScuCount item={it} />
              ) : (
                <div style={{ fontFamily: F.mono, fontSize: 17, color: C.amber, textAlign: 'right' }}>
                  ?<span style={{ fontSize: 11, color: C.dim }}> SCU</span>
                </div>
              )
            )}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 11, minWidth: 0 }}>
              <span style={{ fontFamily: F.body, fontSize: 15, color: C.green, whiteSpace: 'nowrap', flex: 'none' }}>
                {it.commodity}
              </span>
              <span
                title={`Delivers to ${it.destination}`}
                style={{ fontFamily: F.body, fontSize: 13, color: C.body, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}
              >
                <span style={{ color: C.faint }}>to </span>
                {it.destination}
              </span>
              <span style={{ fontFamily: F.mono, fontSize: 11, color: C.faint, flex: 'none' }}>[{it.ref}]</span>
            </div>
            {showBoxMath ? (
              <div style={{ fontFamily: F.mono, fontSize: 13, color: '#b6bec0' }}>
                <BoxStr text={it.boxStr} onEdit={onEditBoxes && (() => onEditBoxes(it.contractId, it.objectiveId))} />
              </div>
            ) : (
              <div />
            )}
            <div style={{ fontFamily: F.mono, fontSize: 12, color: C.dim, textAlign: 'right' }}>{it.boxCount} box</div>
            {it.pickupKey && canEdit && it.counted ? (
              <Btn
                onClick={() => setPickedUp(it.contractId, it.objectiveId, it.pickupKey as string, !it.picked)}
                title={it.picked ? 'Uncheck this pickup' : 'Check off this pickup'}
                style={{ border: `1px solid ${C.green}`, background: 'transparent', color: C.green, fontFamily: F.display, fontSize: 10, fontWeight: 600, letterSpacing: '0.12em', padding: '6px 0', cursor: 'pointer', textAlign: 'center' }}
                hoverStyle={{ background: 'rgba(95,208,137,0.10)', textShadow: GLOW }}
              >
                {it.picked ? '✓ PICKED UP' : 'PICK UP'}
              </Btn>
            ) : (
              <div />
            )}
          </div>
        )
      )}
    </div>
  )
}

// game only shows the contract total
function ScuCount({ item }: { item: PickupItem }): React.ReactElement {
  const setPickupScu = useStore((s) => s.setPickupScu)
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'flex-end' }}>
      <ScuInput big onSave={(n) => setPickupScu(item.contractId, item.objectiveId, item.pickupIndex, n)} />
      <span style={{ fontSize: 11, color: C.dim, fontFamily: F.mono }}>SCU</span>
    </div>
  )
}

function StopHeader({ stop, offCount = 0, onSplit }: { stop: Stop; offCount?: number; onSplit?: () => void }): React.ReactElement {
  const canEdit = useCanEdit()
  const locations = useStore((s) => s.locations)
  const loc = useMemo(() => locations.find((l) => l.name === stop.destination), [locations, stop.destination])
  const external = stop.hasElevator ?? loc?.hasElevator
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingBottom: 12, borderBottom: `1px solid ${C.lineStrong}` }}>
      {stop.done ? (
        <div style={{ color: C.green, display: 'flex', flex: 'none', fontSize: 16, lineHeight: 1 }} title="Cargo collected here, riding along">
          ✓
        </div>
      ) : stop.start ? (
        <div style={{ color: C.acc, display: 'flex', flex: 'none', fontSize: 19, lineHeight: 1 }} title="Starting location">
          ▸
        </div>
      ) : canEdit ? (
        <div style={{ cursor: 'grab', color: '#a3adb1', display: 'flex', flex: 'none' }} title="Drag to reorder">
          <GripIcon />
        </div>
      ) : (
        <div style={{ width: 14, flex: 'none' }} />
      )}
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontFamily: F.display,
          fontSize: 18,
          fontWeight: 600,
          letterSpacing: '0.03em',
          color: C.text,
          textShadow: GLOW,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis'
        }}
      >
        {stop.destination || stop.name}
      </span>
      {stop.done && (
        <span
          style={{
            flex: 'none',
            color: C.green,
            border: '1px solid rgba(95,208,137,0.5)',
            background: 'rgba(95,208,137,0.10)',
            padding: '3px 8px',
            fontFamily: F.display,
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: '0.14em'
          }}
        >
          PICKED UP
        </span>
      )}
      {onSplit && (
        <Btn
          onClick={onSplit}
          title="Undo the merge; the route picks where these load again"
          style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, border: `1px solid ${C.green}`, background: 'transparent', color: C.green, fontFamily: F.display, fontSize: 11, fontWeight: 600, letterSpacing: '0.14em', padding: '4px 10px', cursor: 'pointer' }}
          hoverStyle={{ background: 'rgba(95,208,137,0.10)', textShadow: GLOW }}
        >
          <MergeIcon size={13} /> SPLIT BACK
        </Btn>
      )}
      {offCount > 0 && <OffGridBadge variant="rollup" count={offCount} />}
      <ElevatorBadge external={external} />
    </div>
  )
}

function OffGridBadge({ variant, count }: { variant: 'tag' | 'rollup'; count?: number }): React.ReactElement {
  const red = '#ec7470'
  const rollup = variant === 'rollup'
  return (
    <span
      title="Cargo off grid"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        flex: 'none',
        color: red,
        border: `1px solid rgba(236,116,112,0.55)`,
        background: 'rgba(236,116,112,0.12)',
        padding: rollup ? '3px 8px' : '2px 7px'
      }}
    >
      <svg width={rollup ? 11 : 10} height={rollup ? 11 : 10} viewBox="0 0 24 24" fill="none" stroke={red} strokeWidth="2.3">
        <rect x="3" y="3" width="8" height="8" rx="1" />
        <path d="M13.5 13.5l7 7M20.5 13.5v7h-7" />
      </svg>
      <span style={{ fontFamily: F.display, fontSize: 10, fontWeight: 600, letterSpacing: '0.14em' }}>
        OFF GRID{rollup && count ? ` ${count}` : ''}
      </span>
    </span>
  )
}

function PickupNote({ pickups }: { pickups?: string[] }): React.ReactElement | null {
  const uniq = pickups ? [...new Set(pickups)] : []
  if (!uniq.length) return null
  return (
    <span
      title={`Pick up from ${uniq.join(', ')}`}
      style={{ fontFamily: F.body, fontSize: 11.5, color: C.acc, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
    >
      ↤ from {uniq.join(', ')}
    </span>
  )
}

function ElevatorBadge({ external }: { external?: boolean }): React.ReactElement | null {
  if (external === undefined) return null
  const color = external ? C.green : C.amber
  const text = external ? 'EXTERNAL ELEVATOR' : 'INTERNAL ELEVATOR'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flex: 'none' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: color }} />
      <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.16em', color }}>{text}</span>
    </div>
  )
}

function ByContract({
  contracts,
  showBoxMath,
  onEditBoxes
}: {
  contracts: ReturnType<typeof deriveContracts>
  showBoxMath: boolean
  onEditBoxes?: (contractId: string, objectiveId: string) => void
}): React.ReactElement {
  return (
    <div>
      {contracts.map((c) => (
        <div key={c.id} style={{ marginBottom: 26 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, paddingBottom: 12, borderBottom: `1px solid ${C.lineStrong}` }}>
            <div style={{ fontFamily: F.mono, fontSize: 15, color: C.acc, flex: 'none' }}>{c.ref}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: F.display, fontSize: 18, fontWeight: 600, letterSpacing: '0.03em', color: C.text, textShadow: GLOW }}>
                {c.title}
              </div>
              <div style={{ fontFamily: F.body, fontSize: 12, color: C.dim, marginTop: 2 }}>
                {c.pickup ? `Pickup ${c.pickup}, ` : ''}max box {c.maxBox} SCU
              </div>
            </div>
            <div style={{ fontFamily: F.mono, fontSize: 15, color: C.text, textShadow: GLOW, flex: 'none' }}>
              {c.totSCU}
              <span style={{ fontSize: 11, color: C.dim }}> SCU</span>
            </div>
          </div>
          {c.objectives.map((o) => (
            <div
              key={o.objectiveId}
              style={{ display: 'grid', gridTemplateColumns: ITEM_GRID, alignItems: 'center', gap: 18, padding: '13px 0 13px 31px', borderBottom: `1px solid ${C.lineSoft}` }}
            >
              <div style={{ fontFamily: F.mono, fontSize: 17, color: C.text, textShadow: GLOW, textAlign: 'right' }}>
                {o.scu}
                <span style={{ fontSize: 11, color: C.dim }}> SCU</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontFamily: F.body, fontSize: 15, color: C.textBody }}>{o.commodity}</span>
                <span style={{ fontFamily: F.body, fontSize: 12, color: C.dim }}>{o.destination}</span>
                <PickupNote pickups={o.pickups} />
              </div>
              {showBoxMath ? (
                <div style={{ fontFamily: F.mono, fontSize: 13, color: '#b6bec0' }}>
                  <BoxStr text={o.boxStr} onEdit={onEditBoxes && (() => onEditBoxes(c.id, o.objectiveId))} />
                </div>
              ) : (
                <div />
              )}
              <div style={{ fontFamily: F.mono, fontSize: 12, color: C.dim, textAlign: 'right' }}>{o.boxCount} box</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function EmptyState({ onAdd }: { onAdd?: () => void }): React.ReactElement {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 18,
        padding: '90px 0',
        textAlign: 'center'
      }}
    >
      <div style={{ fontFamily: F.body, fontSize: 14, color: C.dim, maxWidth: 460, lineHeight: 1.6 }}>
        Accept a hauling contract in-game, or add one manually.
      </div>
      {onAdd && (
      <Btn
        onClick={onAdd}
        style={{
          border: `1px solid ${C.acc}`,
          background: C.accFill,
          color: C.text,
          textShadow: GLOW,
          fontFamily: F.display,
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: '0.16em',
          padding: '11px 22px',
          cursor: 'pointer'
        }}
        hoverStyle={{ background: C.accFillStrong }}
      >
        + ADD CONTRACT
      </Btn>
      )}
    </div>
  )
}

function BoxStr({ text, onEdit }: { text: string; onEdit?: () => void }): React.ReactElement {
  if (!onEdit) return <span>{text || '-'}</span>
  return (
    <span
      onClick={onEdit}
      title="Click to edit the box sizes"
      style={{ cursor: 'pointer', borderBottom: '1px dashed rgba(255,255,255,0.22)' }}
    >
      {text || '-'}
    </span>
  )
}

function DotsIcon(): React.ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="9" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="9" cy="18" r="1" />
      <circle cx="15" cy="6" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="15" cy="18" r="1" />
    </svg>
  )
}

function GripIcon(): React.ReactElement {
  return (
    <svg width="15" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="9" cy="5" r="1.3" /><circle cx="9" cy="12" r="1.3" /><circle cx="9" cy="19" r="1.3" />
      <circle cx="15" cy="5" r="1.3" /><circle cx="15" cy="12" r="1.3" /><circle cx="15" cy="19" r="1.3" />
    </svg>
  )
}
