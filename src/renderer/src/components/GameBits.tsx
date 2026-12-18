import React, { useEffect, useState } from 'react'
import { useStore } from '../state/store'
import { C, F, GLOW } from '../theme'
import { shardLabel } from '@shared/gameMatch'

export function useCountdown(arriveAt?: number): number | null {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!arriveAt) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [arriveAt])
  return arriveAt ? Math.max(0, Math.ceil((arriveAt - now) / 1000)) : null
}

export const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`

/** the jump you're in, or null */
export function useJump(): { dest: string; sec: number | null } | null {
  const qt = useStore((s) => s.game.qt)
  const sec = useCountdown(qt?.state === 'QUANTUM_TRAVEL_STATE_TRAVELING' ? qt.arriveAt : undefined)
  if (!qt || (qt.state !== 'QUANTUM_TRAVEL_STATE_TRAVELING' && qt.state !== 'QUANTUM_TRAVEL_STATE_ALIGNING')) return null
  return { dest: qt.dest?.name ?? '', sec }
}

export function QtTimer({ size = 14 }: { size?: number }): React.ReactElement | null {
  const jump = useJump()
  if (!jump) return null
  return (
    <span
      title={jump.dest ? `Quantum to ${jump.dest}` : 'In quantum'}
      style={{ display: 'inline-flex', alignItems: 'baseline', gap: 7, whiteSpace: 'nowrap', minWidth: 0 }}
    >
      <span style={{ fontFamily: F.display, fontSize: size - 3, letterSpacing: '0.2em', color: C.acc }}>QT</span>
      {jump.dest && (
        <span style={{ fontFamily: F.body, fontSize: size, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
          {jump.dest}
        </span>
      )}
      <span style={{ fontFamily: F.mono, fontSize: size, color: C.text, textShadow: GLOW, flex: 'none' }}>
        {jump.sec == null ? 'spooling' : clock(jump.sec)}
      </span>
    </span>
  )
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** seconds left when the jump is to this stop */
export function useStopEta(name: string): number | null {
  const jump = useJump()
  if (!jump?.dest || jump.sec == null || norm(jump.dest) !== norm(name)) return null
  return jump.sec
}

export function StopQt({ name }: { name: string }): React.ReactElement | null {
  const sec = useStopEta(name)
  if (sec == null) return null
  return (
    <span
      title="Quantum ETA"
      style={{ flex: 'none', display: 'inline-flex', alignItems: 'baseline', gap: 6, border: `1px solid ${C.accBorder}`, background: C.accFill, padding: '3px 9px' }}
    >
      <span style={{ fontFamily: F.display, fontSize: 10, fontWeight: 600, letterSpacing: '0.16em', color: C.acc }}>QT</span>
      <span style={{ fontFamily: F.mono, fontSize: 13, color: C.text, textShadow: GLOW }}>{clock(sec)}</span>
    </span>
  )
}

export function ShardChip(): React.ReactElement | null {
  const shard = useStore((s) => s.game.shard)
  if (!shard) return null
  return (
    <span title={shard.id} style={{ display: 'inline-flex', alignItems: 'baseline', gap: 7, whiteSpace: 'nowrap' }}>
      <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.2em', color: C.dim }}>SHARD</span>
      <span style={{ fontFamily: F.mono, fontSize: 13, color: C.text }}>{shardLabel(shard.id)}</span>
      {shard.name && <span style={{ fontFamily: F.body, fontSize: 12.5, color: C.dim }}>{shard.name}</span>}
    </span>
  )
}
