import React, { useEffect, useMemo, useState } from 'react'
import { C, F, GLOW } from '../theme'
import { Btn } from './ui'
import type { MergeProbe } from '../state/merge'

export interface MergeLine {
  objectiveId: string
  commodity: string
  ref: string
  scu: number
  boxStr: string
  destination: string
}

export function MergeIcon({ size = 16 }: { size?: number }): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 5c6 0 8 7 13 7" />
      <path d="M3 19c6 0 8-7 13-7" />
      <path d="M16 12h5" />
      <path d="M18 9l3 3-3 3" />
    </svg>
  )
}

export default function MergeModal({
  station,
  later,
  lines,
  initial,
  probe,
  onMerge,
  onClose
}: {
  station: string
  /** target visit comes after the source */
  later: boolean
  lines: MergeLine[]
  initial: string[]
  probe: (ids: string[]) => Promise<MergeProbe | null>
  onMerge: (ids: string[]) => void
  onClose: () => void
}): React.ReactElement {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initial))
  const groups = useMemo(() => {
    const by = new Map<string, MergeLine[]>()
    for (const l of lines) by.set(l.destination, [...(by.get(l.destination) ?? []), l])
    return [...by]
  }, [lines])
  const ids = lines.filter((l) => picked.has(l.objectiveId)).map((l) => l.objectiveId)
  const key = ids.join('|')
  const [result, setResult] = useState<MergeProbe | null>(null)
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    if (!ids.length) {
      setResult(null)
      setChecking(false)
      return
    }
    let live = true
    setChecking(true)
    void probe(ids).then((r) => {
      if (!live) return
      setResult(r)
      setChecking(false)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const set = (list: string[], on: boolean): void =>
    setPicked((p) => {
      const n = new Set(p)
      for (const id of list) on ? n.add(id) : n.delete(id)
      return n
    })
  const all = picked.size === lines.length

  const homelessScu = result?.homeless.reduce((a, h) => a + h.scu, 0) ?? 0
  const stranded = !!result && result.feasible[0] && !result.feasible[1]
  const verdict = !ids.length
    ? { color: C.dim, text: initial.length ? 'Pick what to move.' : 'None of it has a spot on the grid at that visit.' }
    : checking
      ? { color: C.dim, text: 'Checking the grid...' }
      : stranded
        ? { color: C.red, text: "Part of the haul can't be routed if these move. Try fewer." }
        : !result || !result.homeless.length
          ? { color: C.green, text: 'Everything has a spot on the grid.' }
          : homelessScu <= result.stash
            ? { color: C.amber, text: `${result.homeless.length} ${result.homeless.length === 1 ? 'box rides' : 'boxes ride'} off grid (${homelessScu} SCU).` }
            : { color: C.red, text: `${homelessScu} SCU has no spot on the grid${result.stash ? `, and off grid only takes ${result.stash} more` : ''}.` }
  const longer = !!result && (result.stops[1] > result.stops[0] || result.trips[1] > result.trips[0])
  const ok = ids.length > 0 && !checking && !stranded

  const box = (on: boolean, partial = false): React.ReactElement => (
    <span
      style={{
        width: 18,
        height: 18,
        flex: 'none',
        border: `1.5px solid ${on || partial ? C.green : C.lineStrong}`,
        background: on ? 'rgba(95,208,137,0.18)' : 'transparent',
        color: C.green,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 13,
        lineHeight: 1
      }}
    >
      {on ? '✓' : partial ? <span style={{ width: 8, height: 2, background: C.green }} /> : null}
    </span>
  )

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(560px, 100%)', maxHeight: '100%', overflowY: 'auto', border: `1px solid ${C.green}`, borderRadius: 8, background: '#0a0d10', boxShadow: '0 12px 40px rgba(0,0,0,0.6)' }}
      >
        <div style={{ padding: '14px 18px 10px', borderBottom: `1px solid ${C.lineSoft}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: F.display, fontSize: 12, letterSpacing: '0.18em', color: C.green }}>
            <MergeIcon size={15} /> MERGE PICKUPS
          </div>
          <div style={{ fontFamily: F.display, fontSize: 18, fontWeight: 600, color: C.text, textShadow: GLOW }}>{station}</div>
          <div style={{ fontFamily: F.body, fontSize: 14, color: C.body, marginTop: 4 }}>
            Choose what to load at your {later ? 'later' : 'earlier'} visit. The rest keeps its own visit.
          </div>
        </div>

        <div style={{ padding: '12px 18px', borderBottom: `1px solid ${C.lineSoft}`, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontFamily: F.body, fontSize: 15, color: verdict.color }}>{verdict.text}</div>
          {result && ids.length > 0 && !checking && (
            <div style={{ fontFamily: F.mono, fontSize: 13, color: longer ? C.amber : C.dim }}>
              Route: {result.stops[1]} stops, was {result.stops[0]}
              {result.trips[1] !== result.trips[0] ? `. Trips: ${result.trips[1]}, was ${result.trips[0]}` : ''}
            </div>
          )}
        </div>

        <div style={{ padding: '8px 18px 12px' }}>
          <Row onClick={() => set(lines.map((l) => l.objectiveId), !all)}>
            {box(all, picked.size > 0)}
            <span style={{ fontFamily: F.display, fontSize: 13, fontWeight: 600, letterSpacing: '0.14em', color: C.text }}>ALL</span>
            <span style={{ marginLeft: 'auto', fontFamily: F.mono, fontSize: 13, color: C.dim }}>
              {lines.reduce((a, l) => a + l.scu, 0)} SCU
            </span>
          </Row>
          {groups.map(([dest, ls]) => {
            const on = ls.filter((l) => picked.has(l.objectiveId)).length
            return (
              <div key={dest} style={{ marginTop: 8 }}>
                <Row onClick={() => set(ls.map((l) => l.objectiveId), on < ls.length)}>
                  {box(on === ls.length, on > 0)}
                  <span style={{ fontFamily: F.body, fontSize: 14, color: C.faint }}>to</span>
                  <span style={{ fontFamily: F.body, fontSize: 15, color: C.text, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{dest}</span>
                  <span style={{ marginLeft: 'auto', fontFamily: F.mono, fontSize: 13, color: C.dim, flex: 'none' }}>
                    {ls.reduce((a, l) => a + l.scu, 0)} SCU
                  </span>
                </Row>
                {ls.length > 1 &&
                  ls.map((l) => (
                    <Row key={l.objectiveId} indent onClick={() => set([l.objectiveId], !picked.has(l.objectiveId))}>
                      {box(picked.has(l.objectiveId))}
                      <span style={{ fontFamily: F.body, fontSize: 14, color: C.green }}>{l.commodity}</span>
                      <span style={{ fontFamily: F.mono, fontSize: 11, color: C.faint }}>[{l.ref}]</span>
                      <span style={{ marginLeft: 'auto', fontFamily: F.mono, fontSize: 13, color: C.dim, flex: 'none' }}>
                        {l.boxStr} = {l.scu} SCU
                      </span>
                    </Row>
                  ))}
                {ls.length === 1 && (
                  <div style={{ padding: '0 0 2px 54px', fontFamily: F.mono, fontSize: 13, color: C.dim }}>
                    <span style={{ fontFamily: F.body, fontSize: 14, color: C.green }}>{ls[0].commodity}</span> [{ls[0].ref}] {ls[0].boxStr}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '10px 18px 16px', borderTop: `1px solid ${C.lineSoft}` }}>
          <Btn
            onClick={onClose}
            style={{ border: `1px solid ${C.lineStrong}`, background: 'transparent', color: C.dim, fontFamily: F.display, fontSize: 13, letterSpacing: '0.1em', padding: '9px 16px', cursor: 'pointer' }}
            hoverStyle={{ color: C.text, border: `1px solid ${C.acc}` }}
          >
            CANCEL
          </Btn>
          <Btn
            onClick={() => ok && onMerge(ids)}
            disabled={!ok}
            style={{ border: `1px solid ${C.green}`, background: 'rgba(95,208,137,0.14)', color: C.green, fontFamily: F.display, fontSize: 13, fontWeight: 600, letterSpacing: '0.1em', padding: '9px 16px', cursor: ok ? 'pointer' : 'default', opacity: ok ? 1 : 0.45 }}
            hoverStyle={ok ? { background: 'rgba(95,208,137,0.24)', textShadow: GLOW } : {}}
          >
            MERGE {ids.length === lines.length ? 'ALL' : `${ids.length} OF ${lines.length}`}
          </Btn>
        </div>
      </div>
    </div>
  )
}

function Row({ children, indent, onClick }: { children: React.ReactNode; indent?: boolean; onClick: () => void }): React.ReactElement {
  return (
    <div
      onClick={onClick}
      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: indent ? '5px 0 5px 28px' : '6px 0', cursor: 'pointer', userSelect: 'none' }}
    >
      {children}
    </div>
  )
}
