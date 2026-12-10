import React, { useEffect, useState } from 'react'
import type { AppMessage } from '@shared/types'
import { C, F, GLOW } from '../theme'
import { Btn } from './ui'

export default function MessageBanner(): React.ReactElement | null {
  const [messages, setMessages] = useState<AppMessage[]>([])
  const [open, setOpen] = useState<AppMessage | null>(null)

  useEffect(() => {
    void window.supercargo.getMessages().then(setMessages)
    return window.supercargo.onMessages(setMessages)
  }, [])

  const first = messages[0]
  const close = (): void => {
    if (open) void window.supercargo.readMessage(open.id)
    setOpen(null)
  }

  return (
    <>
      {first && (
        <Btn
          onClick={() => setOpen(first)}
          title="Open message"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            width: '100%',
            padding: '9px 16px',
            background: C.accFill,
            border: 'none',
            borderBottom: `1px solid ${C.accBorder}`,
            color: C.text,
            textAlign: 'left',
            cursor: 'pointer'
          }}
          hoverStyle={{ background: C.accFillStrong }}
        >
          <Envelope />
          <span style={{ flex: 1, minWidth: 0, fontFamily: F.body, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {first.title}
          </span>
          {messages.length > 1 && (
            <span style={{ flex: 'none', fontFamily: F.mono, fontSize: 12, color: C.acc }}>+{messages.length - 1} more</span>
          )}
          <span style={{ flex: 'none', fontFamily: F.display, fontSize: 12, fontWeight: 600, letterSpacing: '0.14em', color: C.acc }}>
            READ
          </span>
        </Btn>
      )}
      {open && <MessageWindow message={open} onClose={close} />}
    </>
  )
}

function MessageWindow({ message, onClose }: { message: AppMessage; onClose: () => void }): React.ReactElement {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      onClick={onClose}
      style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.78)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40, zIndex: 50 }}
    >
      <div
        role="dialog"
        aria-label={message.title}
        onClick={(e) => e.stopPropagation()}
        style={{ width: 560, maxWidth: '100%', maxHeight: '100%', display: 'flex', flexDirection: 'column', background: C.black, border: `1px solid ${C.lineStrong}` }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: `1px solid ${C.lineStrong}` }}>
          <Envelope />
          <div style={{ flex: 1, minWidth: 0, fontFamily: F.display, fontSize: 18, fontWeight: 600, letterSpacing: '0.04em', color: C.text, textShadow: GLOW, overflowWrap: 'anywhere' }}>
            {message.title}
          </div>
        </div>
        <div style={{ padding: '18px 20px', overflowY: 'auto', fontFamily: F.body, fontSize: 15, lineHeight: 1.6, color: C.textBody, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {message.body}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 20px', borderTop: `1px solid ${C.line}` }}>
          {message.link && (
            <Btn
              onClick={() => window.open(message.link, '_blank')}
              style={{ ...button, border: `1px solid ${C.acc}`, background: C.accFillStrong, color: C.text, textShadow: GLOW }}
              hoverStyle={{ background: C.acc, color: C.black }}
            >
              {(message.linkLabel ?? 'OPEN LINK').toUpperCase()}
            </Btn>
          )}
          <Btn onClick={onClose} style={{ ...button, border: `1px solid ${C.lineStrong}`, background: 'transparent', color: C.body }} hoverStyle={{ border: `1px solid ${C.acc}`, color: C.text }}>
            CLOSE
          </Btn>
        </div>
      </div>
    </div>
  )
}

const button: React.CSSProperties = {
  fontFamily: F.display,
  fontSize: 12,
  fontWeight: 600,
  letterSpacing: '0.14em',
  padding: '8px 16px',
  cursor: 'pointer'
}

function Envelope(): React.ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.acc} strokeWidth="1.6" style={{ flex: 'none' }}>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M3.5 6l8.5 7 8.5-7" />
    </svg>
  )
}
