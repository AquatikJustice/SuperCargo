import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, type ManualObjectiveInput } from '../state/store'
import { C, F, GLOW, fmt } from '../theme'
import { MAX_BOX_OPTIONS, calculateBoxes, boxCount } from '@shared/box'
import { isBrokenSlotToken, isSystemDestination } from '@shared/contract'
import { resolvePickups } from '@shared/markerResolve'
import { rowsOutsideRead } from '@shared/ocrParse'
import type { DeliveryObjective, MatchResult, OcrObjective, OcrEditTally } from '@shared/types'
import { Btn } from './ui'
import Typeahead from './Typeahead'
import OcrCalibrator from './OcrCalibrator'

type OcrHintInfo = { raw: string; score: number; matched: boolean; guess: boolean }

interface ObjRow extends ManualObjectiveInput {
  key: number
  /** set when ocr-filled */
  ocrCommodity?: OcrHintInfo
  ocrDestination?: OcrHintInfo
  /** ocr read a pickup for this row */
  ocrPickup?: boolean
}

let rowKey = 0
const newRow = (): ObjRow => ({ key: rowKey++, commodity: '', scuAmount: 0, destination: '' })

function seedField(m: MatchResult): { value: string; hint: OcrHintInfo } {
  const guess = !m.match && m.suggestions.length > 0
  // unmatched text stays on the hint line, never in the field
  const value = m.match ?? (guess ? m.suggestions[0] : '')
  return { value, hint: { raw: m.input, score: m.score, matched: !!m.match, guess } }
}

// broken slot names no stop; blank forces a pick
const pickupValue = (p: MatchResult): string | null =>
  p.match ?? (isBrokenSlotToken(p.input) ? '' : null)

const hasBlankPickup = (r: ObjRow): boolean => !!r.pickups?.some((p) => !p.trim())

const looksLikeContract = (text: string): boolean => {
  const t = text.toLowerCase()
  return /\bhaul/.test(t) && /\bscu\b/.test(t) && /\b(?:deliver|collect)\b/.test(t)
}

function rowFromOcr(o: OcrObjective): ObjRow {
  const pickups = o.pickups?.map(pickupValue).filter((x): x is string => x !== null)
  const commodity = seedField(o.commodity)
  const destination = seedField(o.destination)
  return {
    key: rowKey++,
    commodity: commodity.value,
    scuAmount: o.scuAmount,
    destination: destination.value,
    pickups: pickups && pickups.length ? pickups : undefined,
    ocrCommodity: commodity.hint,
    ocrDestination: destination.hint,
    ocrPickup: !!(pickups && pickups.length)
  }
}

// log names win, OCR fills the gaps
function mergePickups(marked: (string | null)[], read?: string[]): string[] {
  const spare = (read ?? []).filter((r) => !marked.some((m) => m?.toLowerCase() === r.trim().toLowerCase()))
  return marked.map((m) => m ?? spare.shift() ?? '')
}

function rowFromContract(o: DeliveryObjective): ObjRow {
  const pickups = o.pickups?.filter((p) => p.trim())
  return {
    key: rowKey++,
    commodity: o.commodity,
    scuAmount: o.scuAmount,
    destination: o.destination,
    pickups: pickups && pickups.length ? pickups : undefined
  }
}

const labelStyle: React.CSSProperties = {
  fontFamily: F.display,
  fontSize: 11,
  letterSpacing: '0.2em',
  color: C.dim,
  marginBottom: 7
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  background: 'transparent',
  border: 0,
  borderBottom: `1px solid rgba(255,255,255,0.2)`,
  color: C.text,
  fontFamily: F.body,
  fontSize: 14,
  padding: '7px 0',
  outline: 'none'
}

export default function CaptureModal(): React.ReactElement | null {
  const open = useStore((s) => s.captureOpen)
  const close = useStore((s) => s.closeCapture)
  const addManualContract = useStore((s) => s.addManualContract)
  const addObjectivesToContract = useStore((s) => s.addObjectivesToContract)
  const setContractReward = useStore((s) => s.setContractReward)
  const targetId = useStore((s) => s.captureTargetId)
  const target = useStore((s) => s.contracts.find((c) => c.id === s.captureTargetId) ?? null)
  const locations = useStore((s) => s.locations)
  const commodities = useStore((s) => s.commodities)
  const locationNames = useMemo(() => locations.map((l) => l.name), [locations])
  const commodityNames = useMemo(() => commodities.map((c) => c.name), [commodities])

  const ocrResult = useStore((s) => s.ocrResult)
  const ocrStatus = useStore((s) => s.ocrStatus)
  const ocrWait = useStore((s) => s.ocrWait)
  const ocrEngine = useStore((s) => s.ocrEngine)
  const runOcr = useStore((s) => s.runOcr)
  const clearOcr = useStore((s) => s.clearOcr)
  const collecting = useStore((s) => s.settings.contributeTrainingData)
  const markerPickups = useMemo(() => target?.markerPickups ?? [], [target])

  const [tab, setTab] = useState<'manual' | 'ocr'>('manual')
  const [title, setTitle] = useState('')
  const [pickup, setPickup] = useState('')
  const [maxBox, setMaxBox] = useState(16)
  const [reward, setReward] = useState(0)
  const [rows, setRows] = useState<ObjRow[]>([newRow()])
  const [showRaw, setShowRaw] = useState(false)
  const [rawEdit, setRawEdit] = useState('')
  const [contributed, setContributed] = useState(false)
  const [calibrating, setCalibrating] = useState(false)

  // reset when snapped by hand
  const autoRetry = useRef(0)
  const userCapture = (): void => {
    autoRetry.current = 0
    void runOcr()
  }

  // seed once, else clobbers reward
  const seededRef = useRef(false)
  useEffect(() => {
    if (!open) {
      seededRef.current = false
      autoRetry.current = 0
      return
    }
    if (seededRef.current) return
    seededRef.current = true
    if (target) {
      setMaxBox(target.maxBoxSize)
      setReward(target.reward)
    }
  }, [open, target])

  useEffect(() => {
    if (ocrStatus === 'recognizing' || ocrStatus === 'capturing') setTab('ocr')
  }, [ocrStatus])

  useEffect(() => {
    if (!ocrResult || !ocrResult.ok) return
    setTab('ocr')
    setContributed(false)
    const logged = target?.objectives ?? []
    // panel reads only; the title is StarStrings-edited and never trusted for pickups
    const fillPickup = (row: ObjRow, read?: string[]): ObjRow => {
      if (row.pickups?.length) return row
      if (read?.length) return { ...row, pickups: read, ocrPickup: true }
      // nothing on screen named it; blank slot blocks add until picked
      return target?.pickup ? row : { ...row, pickups: [''] }
    }
    if (logged.length > 0) {
      setRows(
        logged.map((o) => {
          let row = rowFromContract(o)
          // match by scu, the commodity read is often just a guess ("Rg Fuel")
          const sameScu = ocrResult.objectives.filter((x) => x.scuAmount === o.scuAmount)
          const named = o.commodity.trim().toLowerCase()
          const hit =
            sameScu.find((x) => (x.commodity.match ?? x.commodity.input).trim().toLowerCase() === named) ??
            (sameScu.length === 1 ? sameScu[0] : undefined)
          // cross-system: log only names the system, pull the station off the ocr read
          if (hit && isSystemDestination(o.destination)) {
            const d = seedField(hit.destination)
            // an unmatched read must not blank the logged destination
            if (d.value) row = { ...row, destination: d.value, ocrDestination: d.hint }
          }
          const read = hit?.pickups?.map(pickupValue).filter((x): x is string => x !== null)
          return fillPickup(row, read)
        })
      )
    } else if (ocrResult.objectives.length > 0) {
      setRows(ocrResult.objectives.map(rowFromOcr))
    } else {
      setRawEdit(ocrResult.rawText)
    }
    // markers are per contract, not per row
    if (markerPickups.length) {
      const marked = resolvePickups(markerPickups, locations)
      setRows((rs) => (rs.length === 1 ? [{ ...rs[0], pickups: mergePickups(marked, rs[0].pickups) }] : rs))
    }
    if (ocrResult.maxBoxSize) setMaxBox(ocrResult.maxBoxSize)
    if (ocrResult.reward) setReward(ocrResult.reward)
  }, [ocrResult])

  // glare can blank a read, try again
  useEffect(() => {
    if (!open || !ocrResult?.ok || ocrStatus !== 'idle' || ocrWait?.active) return
    const blank = ocrResult.objectives.length === 0 && !target?.objectives?.length
    if (!blank || !looksLikeContract(ocrResult.rawText) || autoRetry.current >= 4) return
    autoRetry.current += 1
    const t = setTimeout(() => void runOcr(), 400)
    return () => clearTimeout(t)
  }, [ocrResult, ocrStatus, ocrWait, open, target, runOcr])

  // ocr-filled fields the user corrected, for the accuracy stat
  const touched = useRef(new Set<string>())

  if (!open) return null

  const reset = (): void => {
    setTitle('')
    setPickup('')
    setMaxBox(16)
    setReward(0)
    setRows([newRow()])
    setTab('manual')
    setShowRaw(false)
    setRawEdit('')
    setContributed(false)
    setCalibrating(false)
    touched.current.clear()
    clearOcr()
  }

  const onClose = (): void => {
    reset()
    close()
  }

  const update = (key: number, patch: Partial<ObjRow>): void => {
    if ('commodity' in patch) touched.current.add(`commodity:${key}`)
    if ('scuAmount' in patch) touched.current.add(`scu:${key}`)
    if ('destination' in patch) touched.current.add(`destination:${key}`)
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }
  const mutPickups = (key: number, fn: (ps: string[]) => string[]): void => {
    touched.current.add(`pickup:${key}`)
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, pickups: fn(r.pickups ?? []) } : r)))
  }
  const addRowPickup = (key: number): void => mutPickups(key, (ps) => [...ps, ''])
  const setRowPickup = (key: number, i: number, val: string): void =>
    mutPickups(key, (ps) => ps.map((p, j) => (j === i ? val : p)))
  const removeRowPickup = (key: number, i: number): void =>
    mutPickups(key, (ps) => ps.filter((_, j) => j !== i))

  const validRows = rows.filter((r) => r.commodity.trim() && r.destination.trim() && r.scuAmount > 0)
  // rows the capture can't vouch for (scrolled-off objectives the user typed in by hand)
  const outsideRead =
    ocrResult?.ok && collecting
      ? rowsOutsideRead(
          validRows.map((r) => ({ ...r, fromRead: !!(r.ocrCommodity || r.ocrDestination) })),
          ocrResult.objectives
        )
      : 0
  // half-filled rows block submit instead of silently dropping
  const incompleteRows = rows.filter(
    (r) =>
      (r.commodity.trim() || r.destination.trim() || r.scuAmount > 0) &&
      (!(r.commodity.trim() && r.destination.trim() && r.scuAmount > 0) || hasBlankPickup(r))
  )
  const canSubmit = validRows.length > 0 && incompleteRows.length === 0

  // every field ocr attempted counts; a touched one is a miss, nothing touched = 100%
  const reportOcrAccuracy = (): void => {
    let attempted = 0
    let edited = 0
    const byField: OcrEditTally = {}
    const miss = (f: keyof OcrEditTally): void => {
      byField[f] = (byField[f] ?? 0) + 1
      edited++
    }
    for (const r of rows) {
      if (!r.ocrCommodity) continue // ocr-derived rows only
      attempted++
      if (touched.current.has(`commodity:${r.key}`)) miss('commodity')
      attempted++
      if (touched.current.has(`scu:${r.key}`)) miss('scu')
      if (r.ocrDestination) {
        attempted++
        if (touched.current.has(`destination:${r.key}`)) miss('destination')
      }
      if (r.ocrPickup) {
        attempted++
        if (touched.current.has(`pickup:${r.key}`)) miss('pickup')
      }
    }
    if (ocrResult?.reward) {
      attempted++
      if (touched.current.has('reward')) miss('reward')
    }
    if (ocrResult?.maxBoxSize) {
      attempted++
      if (touched.current.has('boxSize')) miss('boxSize')
    }
    if (attempted) window.supercargo.ocrReportAccuracy({ attempted, edited, byField })
  }

  const submit = (): void => {
    if (!canSubmit) return
    const objectives = validRows.map(({ commodity, scuAmount, destination, pickups }) => ({
      commodity,
      scuAmount,
      destination,
      pickups: pickups?.map((p) => p.trim()).filter(Boolean)
    }))

    // rows the capture never saw poison the label; keep the contract, skip the sample
    if (ocrResult?.ok && ocrResult.sampleId && collecting && outsideRead === 0) {
      const text = validRows
        .map((r) => `Deliver ${r.scuAmount} SCU of ${r.commodity} to ${r.destination}`)
        .join('\n')
      void window.supercargo.ocrSaveSample({
        sampleId: ocrResult.sampleId,
        text,
        fields: { objectives, maxBoxSize: maxBox, reward }
      })
    }

    if (ocrResult?.ok) reportOcrAccuracy()

    if (targetId) {
      addObjectivesToContract(targetId, objectives, maxBox)
      if (reward > 0) setContractReward(targetId, reward)
    } else {
      addManualContract({
        title: title.trim(),
        rank: '',
        haulType: '',
        pickup: pickup.trim(),
        reward,
        maxBoxSize: maxBox,
        objectives
      })
    }
    reset()
  }

  const contribute = (): void => {
    if (!ocrResult?.ok || !ocrResult.sampleId || !rawEdit.trim()) return
    void window.supercargo.ocrSaveSample({
      sampleId: ocrResult.sampleId,
      text: rawEdit.trim(),
      fields: { kind: 'raw' }
    })
    setContributed(true)
  }

  const recognizing = ocrStatus === 'recognizing' || ocrStatus === 'capturing'
  const hasOcr = !!ocrResult && ocrResult.ok
  const isContributeMode = tab === 'ocr' && hasOcr && ocrResult!.objectives.length === 0
  const contributeDisabled = !collecting || !rawEdit.trim() || contributed
  const showEditor = tab === 'manual' || hasOcr

  return (
    <div
      style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.78)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40, zIndex: 50 }}
    >
      <div
        style={{ width: hasOcr || calibrating ? 940 : 600, maxWidth: '100%', maxHeight: '100%', overflowY: 'auto', background: C.black, border: `1px solid rgba(255,255,255,0.22)`, fontFamily: F.body }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: `1px solid ${C.lineStrong}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.acc} strokeWidth="1.6">
              <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
              <line x1="7" y1="12" x2="17" y2="12" />
            </svg>
            <div>
              <div style={{ fontFamily: F.display, fontSize: 16, fontWeight: 600, letterSpacing: '0.08em', color: C.text, textShadow: GLOW }}>
                {target ? 'ADD OBJECTIVES' : 'ADD CONTRACT'}
              </div>
              <div style={{ fontFamily: F.body, fontSize: 12, color: C.dim }}>
                {target
                  ? `${target.ref} ${target.title || 'contract'}`
                  : 'Add delivery objectives'}
              </div>
            </div>
          </div>
          <Btn onClick={onClose} style={{ border: 0, background: 'transparent', color: C.dim, cursor: 'pointer', display: 'flex', padding: 4 }} hoverStyle={{ color: C.text }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </Btn>
        </div>

        <div style={{ display: 'flex', borderBottom: `1px solid ${C.line}` }}>
          <TabButton active={tab === 'manual'} onClick={() => setTab('manual')}>
            MANUAL ENTRY
          </TabButton>
          <TabButton active={tab === 'ocr'} onClick={() => setTab('ocr')}>
            OCR CAPTURE
          </TabButton>
        </div>

        {calibrating ? (
          <div style={{ padding: '18px 20px' }}>
            <div style={{ fontFamily: F.display, fontSize: 13, letterSpacing: '0.14em', color: C.text, marginBottom: 4 }}>
              ADJUST CAPTURE AREA
            </div>
            <div style={{ fontFamily: F.body, fontSize: 12, color: C.dim, marginBottom: 14, lineHeight: 1.5 }}>
              Drag the box over the whole contract panel, Reward line included, then hit DONE.
            </div>
            <OcrCalibrator />
          </div>
        ) : tab === 'ocr' && !hasOcr ? (
          <>
            {ocrWait && ocrWait.missionId === targetId && (
              <div
                style={{
                  margin: '14px 20px 0',
                  padding: '10px 12px',
                  border: `1px solid ${C.amber}`,
                  fontFamily: F.body,
                  fontSize: 12.5,
                  color: C.text,
                  lineHeight: 1.5
                }}
              >
                Shared contract. Open your mobiGlas to its page; it captures on its own once it can
                read it, or press your capture hotkey to snap right away.
              </div>
            )}
            <OcrCapturePane
              recognizing={recognizing}
              engineLabel={ocrEngine?.label ?? 'CargOCR'}
              available={ocrEngine?.available ?? true}
              detail={ocrEngine?.detail}
              error={ocrResult && !ocrResult.ok ? ocrResult.error : undefined}
              onCapture={() => userCapture()}
              onAdjustCrop={() => setCalibrating(true)}
            />
          </>
        ) : (
          <div style={{ padding: '18px 20px' }}>
            {tab === 'ocr' && hasOcr && ocrResult && !isContributeMode && (
              <OcrReviewBanner
                imageDataUrl={ocrResult.imageDataUrl}
                confidence={ocrResult.confidence}
                ms={ocrResult.ms}
                count={ocrResult.objectives.length}
                showRaw={showRaw}
                rawText={ocrResult.rawText}
                onToggleRaw={() => setShowRaw((v) => !v)}
                onRecapture={() => userCapture()}
                onAdjustCrop={() => setCalibrating(true)}
                recognizing={recognizing}
              />
            )}

            {isContributeMode && ocrResult ? (
              <ContributePane
                imageDataUrl={ocrResult.imageDataUrl}
                confidence={ocrResult.confidence}
                ms={ocrResult.ms}
                onRecapture={() => userCapture()}
                onAdjustCrop={() => setCalibrating(true)}
                recognizing={recognizing}
                value={rawEdit}
                onChange={setRawEdit}
                collecting={collecting}
                contributed={contributed}
              />
            ) : (
              <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px 20px', marginBottom: 18 }}>
              {!target && (
                <>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div style={labelStyle}>CONTRACT TITLE (OPTIONAL)</div>
                    <input style={inputStyle} placeholder="e.g. Senior | Medium Haul | from Everus Harbor" value={title} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  <div>
                    <div style={labelStyle}>PICKUP LOCATION</div>
                    <Typeahead
                      value={pickup}
                      options={locationNames}
                      onChange={setPickup}
                      onSelect={setPickup}
                      placeholder="e.g. Everus Harbor"
                    />
                  </div>
                </>
              )}
              <div>
                <div style={labelStyle}>MAX BOX SIZE</div>
                <select
                  value={maxBox}
                  onChange={(e) => {
                    touched.current.add('boxSize')
                    setMaxBox(Number(e.target.value))
                  }}
                  style={{ ...inputStyle, cursor: 'pointer', appearance: 'none' }}
                >
                  {MAX_BOX_OPTIONS.map((s) => (
                    <option key={s} value={s} style={{ background: '#0a0c0d' }}>
                      {s} SCU
                    </option>
                  ))}
                </select>
                {ocrResult?.ok && ocrResult.maxBoxSize ? (
                  <div style={{ fontFamily: F.mono, fontSize: 10, color: C.green, marginTop: 3 }}>
                    ~ read {ocrResult.maxBoxSize} SCU
                  </div>
                ) : tab === 'ocr' && hasOcr ? (
                  <div style={{ fontFamily: F.mono, fontSize: 10, color: C.faint, marginTop: 3 }}>
                    not read, using default
                  </div>
                ) : null}
              </div>
              <div>
                <div style={labelStyle}>REWARD (aUEC)</div>
                <input
                  style={{ ...inputStyle, fontFamily: F.mono }}
                  inputMode="numeric"
                  placeholder="e.g. 50000"
                  value={reward || ''}
                  onChange={(e) => {
                    touched.current.add('reward')
                    setReward(Math.max(0, parseInt(e.target.value.replace(/[^0-9]/g, '') || '0', 10) || 0))
                  }}
                />
                {ocrResult?.ok && ocrResult.reward ? (
                  <div style={{ fontFamily: F.mono, fontSize: 10, color: C.green, marginTop: 3 }}>
                    ~ read {fmt(ocrResult.reward)} aUEC
                  </div>
                ) : tab === 'ocr' && hasOcr ? (
                  <div style={{ fontFamily: F.body, fontSize: 11, color: C.amber, marginTop: 4, lineHeight: 1.4 }}>
                    Not captured, enter it above. If this happens every time, your capture box may be
                    cutting off the Reward line.{' '}
                    <span
                      role="button"
                      onClick={() => setCalibrating(true)}
                      style={{ color: C.text, textDecoration: 'underline', cursor: 'pointer' }}
                    >
                      Adjust capture area
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1.2fr 70px 28px', gap: 12, padding: '0 0 8px', borderBottom: `1px solid ${C.lineStrong}` }}>
              {['COMMODITY', 'SCU', 'DESTINATION', 'BOXES', ''].map((h, i) => (
                <span key={h || i} style={{ fontFamily: F.display, fontSize: 10, letterSpacing: '0.18em', color: C.faint, textAlign: i === 1 || i === 3 ? 'right' : 'left' }}>
                  {h}
                </span>
              ))}
            </div>

            {rows.map((r) => {
              const boxes = r.scuAmount > 0 ? boxCount(calculateBoxes(r.scuAmount, maxBox)) : 0
              const pickups = r.pickups ?? []
              return (
                <div key={r.key} style={{ padding: '10px 0', borderBottom: `1px solid ${C.lineSoft}` }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1.2fr 70px 28px', gap: 12, alignItems: 'start' }}>
                    <div>
                      <Typeahead
                        value={r.commodity}
                        options={commodityNames}
                        onChange={(v) => update(r.key, { commodity: v })}
                        onSelect={(v) => update(r.key, { commodity: v })}
                        placeholder="Hydrogen Fuel"
                      />
                      {r.ocrCommodity && <OcrHint hint={r.ocrCommodity} />}
                    </div>
                    <div>
                      <input
                        style={{
                          ...inputStyle,
                          borderBottom: (r.commodity.trim() || r.destination.trim()) && r.scuAmount <= 0 ? `1px solid ${C.red}` : 0,
                          fontFamily: F.mono,
                          textAlign: 'right'
                        }}
                        placeholder="0"
                        inputMode="numeric"
                        value={r.scuAmount || ''}
                        onChange={(e) => update(r.key, { scuAmount: Math.max(0, parseInt(e.target.value || '0', 10) || 0) })}
                      />
                      {(r.commodity.trim() || r.destination.trim()) && r.scuAmount <= 0 && (
                        <div style={{ fontFamily: F.mono, fontSize: 10, color: C.red, marginTop: 3, textAlign: 'right' }}>
                          not read
                        </div>
                      )}
                    </div>
                    <div>
                      <Typeahead
                        value={r.destination}
                        options={locationNames}
                        onChange={(v) => update(r.key, { destination: v })}
                        onSelect={(v) => update(r.key, { destination: v })}
                        placeholder="HUR-L5 High Course Station"
                      />
                      {r.ocrDestination && <OcrHint hint={r.ocrDestination} />}
                    </div>
                    <span style={{ fontFamily: F.mono, fontSize: 13, color: boxes ? C.body : C.faint, textAlign: 'right', paddingTop: 7 }}>{boxes} box</span>
                    <Btn
                      onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : rs))}
                      style={{ border: 0, background: 'transparent', color: C.faint, cursor: 'pointer', display: 'flex', justifyContent: 'center', padding: 2, marginTop: 6 }}
                      hoverStyle={{ color: C.red }}
                      title="Remove objective"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M18 6L6 18M6 6l12 12" />
                      </svg>
                    </Btn>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8, paddingLeft: 2 }}>
                    <span style={{ fontFamily: F.display, fontSize: 9, letterSpacing: '0.18em', color: C.faint, flex: 'none' }}>PICKUP</span>
                    {pickups.map((p, i) => (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 3, width: 188 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <Typeahead
                            value={p}
                            options={locationNames}
                            onChange={(v) => setRowPickup(r.key, i, v)}
                            onSelect={(v) => setRowPickup(r.key, i, v)}
                            placeholder="Pickup location"
                          />
                        </div>
                        <Btn
                          onClick={() => removeRowPickup(r.key, i)}
                          title="Remove pickup"
                          style={{ border: 0, background: 'transparent', color: C.faint, cursor: 'pointer', display: 'flex', padding: 1 }}
                          hoverStyle={{ color: C.red }}
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                            <path d="M18 6L6 18M6 6l12 12" />
                          </svg>
                        </Btn>
                      </div>
                    ))}
                    <Btn
                      onClick={() => addRowPickup(r.key)}
                      style={{ border: `1px dashed rgba(255,255,255,0.2)`, background: 'transparent', color: C.dim, fontFamily: F.display, fontSize: 10, letterSpacing: '0.12em', padding: '4px 9px', cursor: 'pointer' }}
                      hoverStyle={{ border: `1px dashed ${C.acc}`, color: C.text }}
                    >
                      + PICKUP
                    </Btn>
                    {pickups.length === 0 && (
                      <span style={{ fontFamily: F.body, fontSize: 11, color: C.faint }}>uses contract pickup</span>
                    )}
                    {rows.length === 1 && pickups.filter((p) => p.trim()).length < markerPickups.length && (
                      <span style={{ fontFamily: F.body, fontSize: 11, color: C.amber }}>
                        {markerPickups.length} pickups on this contract
                      </span>
                    )}
                  </div>
                </div>
              )
            })}

            <Btn
              onClick={() => setRows((rs) => [...rs, newRow()])}
              style={{ marginTop: 14, border: `1px dashed rgba(255,255,255,0.22)`, background: 'transparent', color: '#b6bec0', fontFamily: F.display, fontSize: 11, letterSpacing: '0.16em', padding: '9px 14px', cursor: 'pointer', width: '100%' }}
              hoverStyle={{ border: `1px dashed ${C.acc}`, color: C.text, textShadow: GLOW }}
            >
              + ADD ANOTHER OBJECTIVE
            </Btn>
              </>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, padding: '16px 20px', borderTop: `1px solid ${C.lineStrong}` }}>
          {!calibrating && !isContributeMode && showEditor && incompleteRows.length > 0 && (
            <span style={{ fontFamily: F.body, fontSize: 12, color: C.red, marginRight: 'auto' }}>
              finish or remove the incomplete objective first
            </span>
          )}
          {!calibrating && !isContributeMode && showEditor && incompleteRows.length === 0 && outsideRead > 0 && (
            <span
              title="The objectives panel scrolls, so rows you add by hand may not be in the screenshot. The contract saves normally; only the training contribution is skipped."
              style={{ fontFamily: F.body, fontSize: 12, color: C.dim, marginRight: 'auto' }}
            >
              {outsideRead} row{outsideRead === 1 ? " isn't" : "s aren't"} in the capture, training sample won't be saved
            </span>
          )}
          {calibrating ? (
            <Btn
              onClick={() => setCalibrating(false)}
              style={{
                border: `1px solid ${C.acc}`,
                background: C.accFillStrong,
                color: C.text,
                textShadow: GLOW,
                fontFamily: F.display,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: '0.14em',
                padding: '9px 18px',
                cursor: 'pointer'
              }}
            >
              DONE, BACK TO CAPTURE
            </Btn>
          ) : (
          <>
          <Btn
            onClick={onClose}
            style={{ border: `1px solid rgba(255,255,255,0.18)`, background: 'transparent', color: C.body, fontFamily: F.display, fontSize: 12, fontWeight: 600, letterSpacing: '0.14em', padding: '9px 18px', cursor: 'pointer' }}
            hoverStyle={{ border: `1px solid #fff`, color: C.text, textShadow: GLOW }}
          >
            {isContributeMode && contributed ? 'CLOSE' : 'CANCEL'}
          </Btn>
          {isContributeMode ? (
            <Btn
              onClick={contribute}
              disabled={contributeDisabled}
              style={{
                border: `1px solid ${contributeDisabled ? 'rgba(255,255,255,0.14)' : C.acc}`,
                background: contributeDisabled ? 'transparent' : C.accFillStrong,
                color: contributeDisabled ? C.faint : C.text,
                textShadow: contributeDisabled ? 'none' : GLOW,
                fontFamily: F.display,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: '0.14em',
                padding: '9px 18px',
                cursor: contributeDisabled ? 'not-allowed' : 'pointer'
              }}
            >
              {contributed ? 'CONTRIBUTED ✓' : 'CONTRIBUTE SAMPLE'}
            </Btn>
          ) : (
            <Btn
              onClick={submit}
              disabled={!showEditor || !canSubmit}
              style={{
                border: `1px solid ${!showEditor || !canSubmit ? 'rgba(255,255,255,0.14)' : C.acc}`,
                background: !showEditor || !canSubmit ? 'transparent' : C.accFillStrong,
                color: !showEditor || !canSubmit ? C.faint : C.text,
                textShadow: !showEditor || !canSubmit ? 'none' : GLOW,
                fontFamily: F.display,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: '0.14em',
                padding: '9px 18px',
                cursor: !showEditor || !canSubmit ? 'not-allowed' : 'pointer'
              }}
            >
              ADD TO MANIFEST
            </Btn>
          )}
          </>
          )}
        </div>
      </div>
    </div>
  )
}

function OcrCapturePane({
  recognizing,
  engineLabel,
  available,
  detail,
  error,
  onCapture,
  onAdjustCrop
}: {
  recognizing: boolean
  engineLabel: string
  available: boolean
  detail?: string
  error?: string
  onCapture: () => void
  onAdjustCrop: () => void
}): React.ReactElement {
  return (
    <div style={{ padding: '36px 24px', textAlign: 'center', fontFamily: F.body }}>
      <div style={{ fontFamily: F.body, fontSize: 13, color: C.dim, lineHeight: 1.6, marginBottom: 22 }}>
        Capture the contract and SuperCargo reads the objectives for you to confirm.
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        <Btn
          onClick={onCapture}
          disabled={recognizing || !available}
          style={{
            border: `1px solid ${recognizing || !available ? 'rgba(255,255,255,0.16)' : C.acc}`,
            background: recognizing || !available ? 'transparent' : C.accFillStrong,
            color: recognizing || !available ? C.faint : C.text,
            textShadow: recognizing || !available ? 'none' : GLOW,
            fontFamily: F.display,
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: '0.16em',
            padding: '12px 26px',
            cursor: recognizing || !available ? 'not-allowed' : 'pointer'
          }}
          hoverStyle={recognizing || !available ? {} : { background: C.accFill }}
        >
          {recognizing ? 'RECOGNIZING...' : 'CAPTURE CONTRACT SCREEN'}
        </Btn>
        <Btn
          onClick={onAdjustCrop}
          style={{
            border: `1px solid rgba(255,255,255,0.2)`,
            background: 'transparent',
            color: C.body,
            fontFamily: F.display,
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: '0.16em',
            padding: '12px 20px',
            cursor: 'pointer'
          }}
          hoverStyle={{ border: `1px solid ${C.acc}`, color: C.text, textShadow: GLOW }}
        >
          ADJUST CAPTURE AREA
        </Btn>
      </div>
      <div style={{ marginTop: 18, fontFamily: F.mono, fontSize: 11, color: C.faint }}>
        Engine: {engineLabel}
        {detail ? `, ${detail}` : ''}
      </div>
      {!available && (
        <div style={{ marginTop: 10, fontFamily: F.body, fontSize: 12, color: C.amber }}>
          OCR engine unavailable. Use Manual Entry, or check the OCR section in Settings.
        </div>
      )}
      {error && (
        <div style={{ marginTop: 10, fontFamily: F.body, fontSize: 12, color: C.red }}>{error}</div>
      )}
    </div>
  )
}

function ContributePane({
  imageDataUrl,
  confidence,
  ms,
  onRecapture,
  onAdjustCrop,
  recognizing,
  value,
  onChange,
  collecting,
  contributed
}: {
  imageDataUrl?: string
  confidence: number
  ms: number
  onRecapture: () => void
  onAdjustCrop: () => void
  recognizing: boolean
  value: string
  onChange: (v: string) => void
  collecting: boolean
  contributed: boolean
}): React.ReactElement {
  const conf = Math.round(confidence)
  const confColor = conf >= 80 ? C.green : conf >= 55 ? C.amber : C.red

  if (contributed) {
    return (
      <div
        style={{
          border: `1px solid ${C.green}`,
          padding: '24px 16px',
          textAlign: 'center',
          fontFamily: F.body,
          fontSize: 13,
          color: C.green,
          lineHeight: 1.6
        }}
      >
        ✓ Sample contributed. Thanks, this helps train the OCR for everyone.
      </div>
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
        <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.16em', color: C.text }}>
          {looksLikeContract(value) ? 'OBJECTIVES NOT READ' : 'NO HAULING OBJECTIVES'}
        </span>
        <span style={{ fontFamily: F.mono, fontSize: 11, color: confColor }}>{conf}% confidence</span>
        <span style={{ fontFamily: F.mono, fontSize: 11, color: C.faint }}>{ms} ms</span>
        <span style={{ flex: 1 }} />
        <MiniBtn onClick={onAdjustCrop}>ADJUST CROP</MiniBtn>
        <MiniBtn onClick={onRecapture} disabled={recognizing}>
          {recognizing ? 'RECAPTURING...' : 'RECAPTURE'}
        </MiniBtn>
      </div>
      <div style={{ fontFamily: F.body, fontSize: 12, color: C.dim, marginBottom: 12, lineHeight: 1.5 }}>
        {looksLikeContract(value)
          ? "This looks like a hauling contract, but the objectives didn't read (glare or faint text). Recapture or adjust the crop; fixing the text below still helps train the OCR."
          : "Not a hauling contract, so nothing's added. You can still help train the OCR by fixing the text below."}
      </div>

      <div style={labelStyle}>CAPTURED PANEL</div>
      {imageDataUrl ? (
        <img
          src={imageDataUrl}
          alt="captured contract panel"
          style={{
            display: 'block',
            width: '100%',
            maxHeight: 420,
            objectFit: 'contain',
            objectPosition: 'top',
            background: '#000',
            border: `1px solid ${C.lineStrong}`,
            marginBottom: 16
          }}
        />
      ) : (
        <div style={{ fontFamily: F.body, fontSize: 12, color: C.amber, marginBottom: 16 }}>
          No preview yet. Recapture to try again.
        </div>
      )}
      <div style={{ fontFamily: F.body, fontSize: 11, color: C.faint, marginTop: -8, marginBottom: 16, lineHeight: 1.5 }}>
        Not framed right? Adjust the crop, then recapture.
      </div>

      <div style={labelStyle}>CONTRACT TEXT (CORRECT TO MATCH THE SCREEN)</div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        rows={10}
        style={{
          width: '100%',
          boxSizing: 'border-box',
          background: 'rgba(255,255,255,0.03)',
          border: `1px solid rgba(255,255,255,0.2)`,
          color: C.text,
          fontFamily: F.mono,
          fontSize: 13,
          lineHeight: 1.55,
          padding: 12,
          outline: 'none',
          resize: 'vertical'
        }}
        placeholder="Text not found, please enter it manually."
      />
      <div style={{ fontFamily: F.body, fontSize: 11, color: collecting ? C.dim : C.amber, marginTop: 8, lineHeight: 1.5 }}>
        {collecting
          ? 'Fix any misreads, then contribute. Only the cropped image and your text are saved.'
          : 'Turn on "Contribute training data" in Settings to keep this. Otherwise contributing does nothing.'}
      </div>
    </div>
  )
}

function OcrReviewBanner({
  imageDataUrl,
  confidence,
  ms,
  count,
  showRaw,
  rawText,
  onToggleRaw,
  onRecapture,
  onAdjustCrop,
  recognizing
}: {
  imageDataUrl?: string
  confidence: number
  ms: number
  count: number
  showRaw: boolean
  rawText: string
  onToggleRaw: () => void
  onRecapture: () => void
  onAdjustCrop: () => void
  recognizing: boolean
}): React.ReactElement {
  const conf = Math.round(confidence)
  const confColor = conf >= 80 ? C.green : conf >= 55 ? C.amber : C.red
  return (
    <div style={{ border: `1px solid ${C.lineStrong}`, padding: 12, marginBottom: 18, display: 'flex', gap: 14 }}>
      {imageDataUrl && (
        <img
          src={imageDataUrl}
          alt="captured contract panel"
          style={{ width: 200, maxHeight: 240, objectFit: 'contain', objectPosition: 'top', background: '#000', border: `1px solid ${C.line}`, flex: 'none' }}
        />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: F.display, fontSize: 11, letterSpacing: '0.16em', color: C.text }}>
            READ {count} OBJECTIVE{count === 1 ? '' : 'S'}
          </span>
          <span style={{ fontFamily: F.mono, fontSize: 11, color: confColor }}>{conf}% confidence</span>
          <span style={{ fontFamily: F.mono, fontSize: 11, color: C.faint }}>{ms} ms</span>
        </div>
        <div style={{ fontFamily: F.body, fontSize: 12, color: C.dim, margin: '7px 0 10px', lineHeight: 1.5 }}>
          Review and correct below, then confirm.
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <MiniBtn onClick={onRecapture} disabled={recognizing}>
            {recognizing ? 'RECAPTURING...' : 'RECAPTURE'}
          </MiniBtn>
          <MiniBtn onClick={onAdjustCrop}>ADJUST CROP</MiniBtn>
          <MiniBtn onClick={onToggleRaw}>{showRaw ? 'HIDE RAW TEXT' : 'SHOW RAW TEXT'}</MiniBtn>
        </div>
        {showRaw && (
          <pre
            style={{
              marginTop: 10,
              maxHeight: 120,
              overflow: 'auto',
              background: 'rgba(255,255,255,0.03)',
              border: `1px solid ${C.lineSoft}`,
              padding: 8,
              fontFamily: F.mono,
              fontSize: 11,
              color: C.body,
              whiteSpace: 'pre-wrap'
            }}
          >
            {rawText || '(no text recognized)'}
          </pre>
        )}
      </div>
    </div>
  )
}

function OcrHint({ hint }: { hint: OcrHintInfo }): React.ReactElement {
  const pct = Math.round(hint.score * 100)
  const color = hint.matched ? (pct >= 85 ? C.green : C.amber) : hint.guess ? C.amber : C.red
  const label = hint.matched ? `~ ${pct}%` : hint.guess ? '≈ best guess' : '⚠ unmatched'
  return (
    <div style={{ fontFamily: F.mono, fontSize: 10, color, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={`read: "${hint.raw}", ${pct}% match`}>
      {label} "{hint.raw}"
    </div>
  )
}

function MiniBtn({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: React.ReactNode }): React.ReactElement {
  return (
    <Btn
      onClick={onClick}
      disabled={disabled}
      style={{
        border: `1px solid rgba(255,255,255,0.18)`,
        background: 'transparent',
        color: disabled ? C.faint : C.body,
        fontFamily: F.display,
        fontSize: 10,
        letterSpacing: '0.14em',
        padding: '5px 10px',
        cursor: disabled ? 'not-allowed' : 'pointer'
      }}
      hoverStyle={disabled ? {} : { border: `1px solid ${C.acc}`, color: C.text }}
    >
      {children}
    </Btn>
  )
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }): React.ReactElement {
  return (
    <Btn
      onClick={onClick}
      style={{
        border: 0,
        background: 'transparent',
        color: active ? C.text : C.dim,
        textShadow: active ? GLOW : 'none',
        fontFamily: F.display,
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '0.16em',
        padding: '12px 20px',
        cursor: 'pointer',
        borderBottom: `2px solid ${active ? C.acc : 'transparent'}`
      }}
      hoverStyle={active ? {} : { color: C.body }}
    >
      {children}
    </Btn>
  )
}
