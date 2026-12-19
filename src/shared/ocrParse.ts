import { bestMatch, similarity } from './fuzzy'
import { matchCommodity } from './commodity'
import type { Commodity, Location, MatchResult, OcrObjective, OcrWord } from './types'

export interface RawObjective {
  commodity: string
  scuAmount: number
  destination: string
  pickups?: string[]
}

export interface ParsedOcr {
  objectives: RawObjective[]
  maxBoxSize?: number
  reward?: number
}

// slash look-alikes; one char so totals parse
const FRAC = '[\\/71|lI]'
// group 1 is total, not done
const RE_DELIVER_TO = new RegExp(`deliver\\s+\\d+?\\s*${FRAC}\\s*(\\d+)\\s*scu\\s+of\\s+(.+?)\\s+to\\s+([^.\\n]+)`, 'gi')
// glare eats the count, scu 0 = review
const RE_DELIVER_NOAMT = /deliver\b[^a-z0-9\n]*scu\s+of\s+(.+?)\s+to\s+([^.\n]+)/gi
// 5.0 wording, item first
const RE_DELIVER_ITEM = new RegExp(`deliver\\s+([a-z](?:(?!\\bscu\\b)[^:\\n])*?)\\s+to\\s+([^:\\n]+?):\\s*\\d+?\\s*${FRAC}\\s*(\\d+)\\s*scu`, 'gi')
const RE_DELIVER_ITEM_NOAMT = /deliver\s+([a-z](?:(?!\bscu\b)[^:\n])*?)\s+to\s+([^:\n]+?):[^a-z\n]*scu/gi
const RE_DELIVERED_TO = /(\d+)\s*scu\s+of\s+(.+?)\s+delivered\s+to\s+([^.\n]+)/gi
const RE_GENERIC = /(\d+)\s*scu\s+of\s+(.+?)\s+to\s+([^.\n]+)/gi
// commodity is the line above
const RE_PANEL_LINE = new RegExp(`^(.+?):\\s*\\d+?\\s*${FRAC}\\s*(\\d+)\\s*scu\\b`, 'i')
// bullet bleeds in: Deollect, Dcolect, LCollect
const COLLECT = '\\b(?:[a-z]{0,2}(?:co|c|o)i?l{1,2}|[a-z]{0,3}ll)ect\\b'
// never a commodity name
const RE_NOISE_LINE = new RegExp(`scu|deliver|${COLLECT}|objective|reward|elevator|^\\s*[-•]`, 'i')
const RE_COLLECT = new RegExp(`${COLLECT}\\s+(.+?)\\s+from\\s+([^.\\n]+)`, 'gi')
// details list wins; order shows broken slots
const RE_PICKUP_LIST =
  /pick\s*-?\s*up\s+locations?\s*(?:\([^)]*\))?\s*:?\s*([\s\S]*?)(?=drop\s*-?\s*off\s+location|primary\s+objectives|reputation\s+awarded|by\s+the\s+way|and\s+don|thanks\s+in|contract\s+deadline|reward\b|$)/i
const RE_LIST_SPLIT = /[-•·]?\s*(?:freight\s+)?\w{0,2}levator\s+at\s+/i

// most specific first
const BOX_PATTERNS = [
  /(\d+)\s*scu\s+(?:cargo\s+)?containers?/i,
  /(?:all\s+)?(\d+)\s*scu\s+(?:in\s+size\s+)?or\s+smaller/i,
  /max(?:imum)?\s+(?:container|box)[^0-9]{0,24}(\d+)\s*scu/i,
  /max(?:imum)?\s+size\s+of\s+(?:the\s+)?(?:cargo\s+)?containers?\s+is\s+(\d+)\s*scu/i,
  // names a container; any number snaps
  /containers?\b[^.\d]{0,24}?\b(?:up\s+to|at\s+most|as\s+big\s+as|(?:no\s+)?(?:bigger|larger)\s+than)\s+(\d+)\s*scu/i,
  /(?:largest|biggest)\s+(?:cargo\s+)?container\b[^.\d]{0,60}?\bis\s+(\d+)\s*scu/i,
  /container\s+size\s+(?:at|of|is)\s+(\d+)\s*scu/i,
  /anything\s+(?:bigger|larger)\s+than\s+(\d+)\s*scu/i,
  /ship\s+that\s+can\s+(?:carry|handle)\s+(?:a\s+)?(\d+)\s*scu\b(?!\s+of\b)/i,
  /can\s+store\s+(\d+)\s*scu\s+at\s+the\s+very\s+least/i,
  /(?:be|will\s+be)\s+(\d+)\s*scu/i
]

const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32]

// no spaces, can't bridge two figures
const NUM = '([0-9][0-9.,]*[0-9]|[0-9])'
// ocr slop: rewarc, rewerd, rewald
const REWARD_LABEL = 'rew[ae][rl][a-z]?'
const RE_REWARD_LABEL_CUR = new RegExp(`${REWARD_LABEL}[^0-9]{0,18}${NUM}\\s*a?\\s*u\\s?ec`, 'i')
// so stray scu counts can't win
const RE_REWARD_LABEL_NUM = new RegExp(
  `${REWARD_LABEL}[^0-9]{0,18}([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,})`,
  'i'
)
const RE_AUEC = new RegExp(`${NUM}\\s*a?\\s*u\\s?ec`, 'gi')
const RE_AUEC_PRE = new RegExp(`a?\\s*u\\s?ec\\s*${NUM}`, 'gi')
// last resort, biggest money-shaped figure
const RE_MONEY = /(?<![\d/.,])(\d{1,3}(?:[.,]\d{3})+|\d{5,})(?!\s*\/)(?!\s*scu)/gi

function toAmount(s: string): number {
  const n = parseInt(s.replace(/[^0-9]/g, ''), 10)
  return Number.isFinite(n) ? n : 0
}

export function parseReward(text: string): number | undefined {
  for (const re of [RE_REWARD_LABEL_CUR, RE_REWARD_LABEL_NUM]) {
    const m = re.exec(text)
    if (m) {
      const n = toAmount(m[1])
      if (n > 0) return n
    }
  }
  let best = 0
  for (const re of [RE_AUEC, RE_AUEC_PRE]) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const n = toAmount(m[1])
      if (n > best) best = n
    }
  }
  if (best > 0) return best
  RE_MONEY.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = RE_MONEY.exec(text)) !== null) {
    const n = toAmount(m[1])
    if (n > best) best = n
  }
  return best > 0 ? best : undefined
}

const BODY_CODE: Record<string, string> = {
  hurston: 'HUR',
  crusader: 'CRU',
  arccorp: 'ARC',
  microtech: 'MIC',
  pyro: 'PYR'
}
// L5 reads as LS, so one char
const RE_LAGRANGE_ADDRESS =
  /^(.+?)\s+at\s+(hurston|crusader|arccorp|micro\s?tech|pyro)['']?\s*s?\s+L\s?([1-5sSiIlLzZaA])\s+lagrange\s+point/i

function lagDigit(ch: string): string | null {
  switch (ch.toLowerCase()) {
    case '1':
    case 'i':
    case 'l':
      return '1'
    case '2':
    case 'z':
      return '2'
    case '3':
      return '3'
    case '4':
    case 'a':
      return '4'
    case '5':
    case 's':
      return '5'
    default:
      return null
  }
}

// capital after ". " so "Inc." survives
function cutSentence(s: string): string {
  return s.replace(/\.\s+[A-Z].*$/s, '')
}

function cleanFragment(s: string): string {
  return s
    .replace(/<\/?EM[^>]*>/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[•·|>]+/g, ' ')
    .replace(/[.,;:]+$/, '')
    .trim()
}

// ocr drops the C of Contractor
const DEST_TAIL = new RegExp(
  `\\b(?:rewar\\w*|accept\\w*|abandon\\w*|share\\w*|a?uec|scu|deliver\\w*|objective\\w*|complete\\w*|active|tracked|c?ontract\\w*|mission\\w*|location|for\\s+(?:you|a|an|the)|is\\s+(?:a|an|the))\\b|${COLLECT}`,
  'i'
)

// body-scoped, can't eat real locations
const DEST_BODY_SUFFIX =
  /\s+(?:on\s+(?:hurston|crusader|arccorp|micro\s?tech|pyro|magnus|terra|nyx|stanton)|above|within)\b.*$/i

// flavor words, never in location names
const DEST_PROSE =
  /\b(?:seems|like|currently|whatever|smaller|cargo|separated|delivered|spots?|encourage|contractors?|please|expect|greetings|thanks|prompt|anything|anywhere|folks|waiting|distributed)\b/i

// stops wrapped prose, keeps pad codes
const STATION_SUFFIX =
  /\b(?:station|spaceport|outpost|depot|harbou?r|hub|gateway|complex|platform|plant|refinery|processing|workcenter|cent(?:er|re))\b/i
const PAD_CODE = /^\s+[A-Z0-9][A-Z0-9-]{1,7}\b/

function anchorToStation(s: string): string {
  const m = STATION_SUFFIX.exec(s)
  if (!m) return s
  const end = m.index + m[0].length
  const after = s.slice(end)
  // lagrange form, rebuilt later
  if (/^\s+at\s/i.test(after)) return s
  // body qualifier disambiguates, not prose
  if (/^\s+on\s+\S/i.test(after)) return s
  const pad = PAD_CODE.exec(after)
  return s.slice(0, end + (pad ? pad[0].length : 0))
}

function trimDestinationTail(s: string): string {
  return anchorToStation(
    s.split(DEST_TAIL)[0].replace(DEST_BODY_SUFFIX, '')
  )
    // trailing reward; spares "L1" and "Area18"
    .replace(/\s+\d{1,3}(?:[.,]\d{3})+\s*$/g, '')
    .replace(/\s+\d{4,}\s*$/g, '')
    .replace(/[\s,;:.\-•·|>]+$/g, '')
    .trim()
}

function normalizeDestination(dest: string): string {
  const m = RE_LAGRANGE_ADDRESS.exec(dest)
  if (!m) return dest
  const station = m[1].trim()
  const body = BODY_CODE[m[2].replace(/\s+/g, '').toLowerCase()]
  const lag = lagDigit(m[3])
  // bare station still fuzzy-matches
  if (body && lag) return `${body}-L${lag} ${station}`
  return station || dest
}

function snapBoxSize(n: number): number | undefined {
  if (!Number.isFinite(n) || n <= 0) return undefined
  let best = BOX_SIZES[0]
  for (const s of BOX_SIZES) if (Math.abs(s - n) < Math.abs(best - n)) best = s
  return best
}

// ocr reads across the two columns
export function reorderColumns(words: OcrWord[]): string | null {
  if (words.length < 6) return null
  const maxX = Math.max(...words.map((w) => w.x1))
  if (maxX <= 0) return null
  const avgHeight = words.reduce((s, w) => s + (w.y1 - w.y0), 0) / words.length

  const cols = 40
  const density = new Array(cols).fill(0)
  for (const w of words) density[Math.min(cols - 1, Math.floor((w.x0 / maxX) * cols))]++
  let split = -1
  let lowest = Infinity
  for (let i = Math.floor(cols * 0.34); i <= Math.floor(cols * 0.62); i++) {
    if (density[i] < lowest) {
      lowest = density[i]
      split = i
    }
  }
  const gutter = (split / cols) * maxX

  const lines: string[] = []
  for (const inColumn of [(w: OcrWord) => w.x0 < gutter, (w: OcrWord) => w.x0 >= gutter]) {
    const col = words.filter(inColumn).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
    let row: OcrWord[] = []
    let lastY: number | null = null
    const flush = (): void => {
      if (row.length) lines.push(row.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(' '))
      row = []
    }
    for (const w of col) {
      if (lastY !== null && w.y0 - lastY > avgHeight * 0.6) flush()
      row.push(w)
      lastY = w.y0
    }
    flush()
  }
  return lines.join('\n')
}

export function parseOcrText(rawText: string): ParsedOcr {
  const text = rawText.replace(/\r/g, '').replace(/[ \t]+/g, ' ')
  const found: RawObjective[] = []
  const seen = new Set<string>()

  const add = (commodityRaw: string, scuAmount: number, destinationRaw: string, allowZero = false): void => {
    const commodity = cleanFragment(commodityRaw)
    const destination = normalizeDestination(trimDestinationTail(cleanFragment(destinationRaw)))
    if (!commodity || !destination || !Number.isFinite(scuAmount) || scuAmount < (allowZero ? 0 : 1)) return
    // real destinations never span to/from
    if (/\b(?:to|from)\b/i.test(destination) || DEST_PROSE.test(destination)) return
    // longest real commodity is 5 words
    if (/\b(?:to|from)\b/i.test(commodity) || DEST_PROSE.test(commodity) || commodity.split(/\s+/).length > 5) return
    const key = `${commodity.toLowerCase()}|${destination.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    found.push({ commodity, scuAmount, destination })
  }

  // "<dest>: <n>/<total> SCU" panel lines
  const lines = text.split('\n').map((l) => l.trim())
  for (let i = 0; i < lines.length; i++) {
    const m = RE_PANEL_LINE.exec(lines[i])
    if (!m) continue
    let commodity = ''
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      if (lines[j] && !RE_NOISE_LINE.test(lines[j])) {
        commodity = lines[j]
        break
      }
    }
    if (commodity) add(commodity, parseInt(m[2], 10), m[1])
  }

  // wrapped destinations span the newline
  const inlineText = text
    .replace(/\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(new RegExp(`\\s(?=(?:deliver\\b|${COLLECT}|\\d+\\s*scu))`, 'gi'), '\n')
  const collect = (re: RegExp, amtIdx: number, comIdx: number, dstIdx: number): void => {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(inlineText)) !== null) add(m[comIdx], parseInt(m[amtIdx], 10), m[dstIdx])
  }
  collect(RE_DELIVER_TO, 1, 2, 3)
  collect(RE_DELIVER_ITEM, 3, 1, 2)
  collect(RE_DELIVERED_TO, 1, 2, 3)
  collect(RE_GENERIC, 1, 2, 3)
  // last so real counts win dedupe
  for (const re of [RE_DELIVER_NOAMT, RE_DELIVER_ITEM_NOAMT]) {
    re.lastIndex = 0
    let nm: RegExpExecArray | null
    while ((nm = re.exec(inlineText)) !== null) add(nm[1], 0, nm[2], true)
  }

  const pickupsByCommodity = new Map<string, string[]>()
  RE_COLLECT.lastIndex = 0
  let pm: RegExpExecArray | null
  while ((pm = RE_COLLECT.exec(inlineText)) !== null) {
    const commodity = cleanFragment(pm[1])
    const pickup = normalizeDestination(trimDestinationTail(cleanFragment(cutSentence(pm[2]))))
    if (!commodity || !pickup) continue
    const key = commodity.toLowerCase()
    const arr = pickupsByCommodity.get(key) ?? []
    // dup names mark a broken pickup slot
    arr.push(pickup)
    pickupsByCommodity.set(key, arr)
  }
  // multi-drop prints one line per objective
  for (const [key, lines] of pickupsByCommodity) {
    if (!lines.length) continue
    const objs = found.filter((o) => o.commodity.toLowerCase() === key)
    if (objs.length <= 1) {
      if (objs[0]) objs[0].pickups = lines
    } else if (new Set(lines.map((l) => l.toLowerCase())).size === 1) {
      for (const o of objs) o.pickups = [lines[0]]
    } else if (lines.length === objs.length) {
      objs.forEach((o, i) => (o.pickups = [lines[i]]))
    } else {
      for (const o of objs) o.pickups = lines
    }
  }
  // ocr can drop a collect line
  const allPickups = [...pickupsByCommodity.values()].flat()
  if (allPickups.length && allPickups.every((p) => p.toLowerCase() === allPickups[0].toLowerCase())) {
    for (const o of found) if (!o.pickups?.length) o.pickups = [allPickups[0]]
  }
  // details list beats collect lines
  const list = RE_PICKUP_LIST.exec(inlineText)
  if (list) {
    const entries = list[1]
      .split(RE_LIST_SPLIT)
      .slice(1)
      .map((s) => normalizeDestination(trimDestinationTail(cleanFragment(cutSentence(s)))))
      .filter((s) => s.length >= 3 && !DEST_PROSE.test(s))
    // half-read list can't shrink the set
    if (entries.length) {
      for (const o of found) if (entries.length >= (o.pickups?.length ?? 0)) o.pickups = entries
    }
  }

  let maxBoxSize: number | undefined
  for (const re of BOX_PATTERNS) {
    const m = re.exec(text)
    if (m) {
      maxBoxSize = snapBoxSize(parseInt(m[1], 10))
      if (maxBoxSize) break
    }
  }

  return { objectives: found, maxBoxSize, reward: parseReward(text) }
}

// screen omits the gateway's system tag
function preferSameSystem(p: MatchResult, destName: string | null, locations: Location[]): MatchResult {
  if (!p.match || !destName) return p
  // spelled-out tag is trusted
  if (p.input.includes('(')) return p
  const dest = locations.find((l) => l.name === destName)
  if (!dest?.system) return p
  const base = p.match.replace(/\s*\([^)]*\)\s*$/, '')
  if (base === p.match) return p
  const sibling = locations.find(
    (l) => l.system === dest.system && l.name.toLowerCase().startsWith(base.toLowerCase() + ' (')
  )
  return sibling && sibling.name !== p.match ? { ...p, match: sibling.name } : p
}

// operator+body picks the facility
const ON_BODY = /\bon\s+(?:the\s+)?([A-Za-z][A-Za-z0-9 ]*?)\s*$/i
// from "the <Company>, Inc. outpost"
const OP_HEAD = /^(?:the\s+)?(.+?)(?:[,.]?\s*(?:inc|corp|ltd|co)\b|\s+outpost\b|[,.]|$)/i

// shared across names, useless as anchors
const ANCHOR_STOP = new Set([
  'station', 'outpost', 'depot', 'harbor', 'harbour', 'hub', 'gateway', 'complex',
  'platform', 'plant', 'refinery', 'processing', 'workcenter', 'center', 'centre',
  'point', 'port', 'mining', 'area', 'distribution', 'orbital', 'space', 'city',
  'hurston', 'crusader', 'arccorp', 'microtech', 'micro', 'tech', 'pyro', 'magnus',
  'terra', 'nyx', 'stanton', 'lagrange', 'the', 'and', 'hur', 'cru', 'arc', 'mic', 'pyr'
])

function anchorTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !ANCHOR_STOP.has(t))
}

interface AnchorIndex {
  unigram: Map<string, string>
  bigram: Map<string, string>
}
let anchorCache: { locs: Location[]; idx: AnchorIndex } | null = null

// only words unique to one location
function anchorIndex(locations: Location[]): AnchorIndex {
  if (anchorCache && anchorCache.locs === locations) return anchorCache.idx
  const uni = new Map<string, Set<string>>()
  const bi = new Map<string, Set<string>>()
  const add = (m: Map<string, Set<string>>, key: string, name: string): void => {
    const set = m.get(key)
    if (set) set.add(name)
    else m.set(key, new Set([name]))
  }
  for (const l of locations) {
    const toks = anchorTokens(l.name)
    for (const t of toks) add(uni, t, l.name)
    for (let i = 0; i + 1 < toks.length; i++) add(bi, `${toks[i]} ${toks[i + 1]}`, l.name)
  }
  const unique = (m: Map<string, Set<string>>): Map<string, string> => {
    const out = new Map<string, string>()
    for (const [k, set] of m) if (set.size === 1) out.set(k, [...set][0])
    return out
  }
  const idx = { unigram: unique(uni), bigram: unique(bi) }
  anchorCache = { locs: locations, idx }
  return idx
}

// null means defer
function anchorMatch(input: string, locations: Location[]): { name: string; score: number } | null {
  const idx = anchorIndex(locations)
  const toks = anchorTokens(input)
  if (!toks.length) return null
  for (let i = 0; i + 1 < toks.length; i++) {
    const name = idx.bigram.get(`${toks[i]} ${toks[i + 1]}`)
    if (name) return { name, score: 0.97 }
  }
  let best: { name: string; score: number } | null = null
  for (const t of toks) {
    const exact = idx.unigram.get(t)
    if (exact) return { name: exact, score: 0.95 }
    if (t.length < 5) continue
    for (const [anchor, name] of idx.unigram) {
      if (Math.abs(anchor.length - t.length) > 2) continue
      const s = similarity(anchor, t)
      if (s >= 0.82 && (!best || s > best.score)) best = { name, score: 0.8 * s }
    }
  }
  return best
}

export function resolveLocation(raw: string, locations: Location[]): MatchResult {
  const names = locations.map((l) => l.name)
  const input = raw.trim()
  const bm = ON_BODY.exec(input)
  const bodyHint = bm ? bm[1].trim() : ''
  const core = bm ? input.slice(0, bm.index).trim() : input

  // loose names latch onto operator-named facilities
  if (bodyHint) {
    const onBody = locations.filter((l) => l.body && similarity(l.body, bodyHint) >= 0.8)
    if (onBody.length) {
      const opm = OP_HEAD.exec(core)
      const opHint = opm ? opm[1].trim() : ''
      if (opHint) {
        const ranked = onBody
          .map((l) => ({ l, s: l.operator ? similarity(l.operator, opHint) : 0 }))
          .sort((a, b) => b.s - a.s)
        if (ranked[0] && ranked[0].s >= 0.6)
          return {
            input,
            match: ranked[0].l.name,
            score: Math.max(0.85, ranked[0].s),
            suggestions: onBody.slice(0, 5).map((l) => l.name)
          }
      }
      // no operator, match within the body
      const inBody = bestMatch(core, onBody.map((l) => l.name))
      if (inBody.match) return { ...inBody, input }
      if (onBody.length === 1)
        return { input, match: onBody[0].name, score: 0.85, suggestions: onBody.slice(0, 5).map((l) => l.name) }
      // ambiguous, let the user pick
      return { input, match: null, score: 0, suggestions: onBody.slice(0, 5).map((l) => l.name) }
    }
    // unknown body, plain name match only
    const direct = bestMatch(core, names)
    if (direct.match) return { ...direct, input }
    return { input, match: null, score: 0, suggestions: bestMatch(input, names).suggestions }
  }

  // strict: jump points differ by one word
  const owner = new Map(locations.flatMap((l) => (l.aliases ?? []).map((a) => [a, l.name] as const)))
  if (owner.size) {
    const alias = bestMatch(input, [...owner.keys()], { threshold: 0.85 })
    if (alias.match) {
      const name = owner.get(alias.match) as string
      return { input, match: name, score: alias.score, suggestions: [name] }
    }
  }

  const anchor = anchorMatch(input, locations)
  if (anchor) return { input, match: anchor.name, score: anchor.score, suggestions: [anchor.name] }
  return bestMatch(input, names)
}

// untagged reads vote the contract system
function preferContractSystem(objs: OcrObjective[], locations: Location[]): OcrObjective[] {
  const sysOf = (name: string | null | undefined): string | undefined =>
    name ? locations.find((l) => l.name === name)?.system : undefined
  const votes = new Map<string, number>()
  for (const o of objs) {
    for (const m of [o.destination, ...(o.pickups ?? [])]) {
      if (!m.match || m.match.includes('(')) continue
      const s = sysOf(m.match)
      if (s) votes.set(s, (votes.get(s) ?? 0) + 1)
    }
  }
  let system: string | undefined
  let top = 0
  for (const [s, n] of votes) {
    if (n > top) {
      system = s
      top = n
    }
  }
  if (!system) return objs
  const fix = (m: MatchResult): MatchResult => {
    if (!m.match || !/\([^)]*\)\s*$/.test(m.match)) return m
    if (sysOf(m.match) === system) return m
    const base = m.match.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase()
    // paired gateways differ only by tag
    const sibling = locations.find((l) => l.system === system && l.name.toLowerCase().startsWith(base + ' ('))
    return sibling ? { ...m, match: sibling.name } : m
  }
  return objs.map((o) => ({ ...o, destination: fix(o.destination), pickups: o.pickups?.map(fix) }))
}

// panel scrolls past what capture saw
export function rowsOutsideRead(
  rows: Array<{ scuAmount: number; commodity: string; destination: string; fromRead?: boolean }>,
  reads: OcrObjective[]
): number {
  const free = [...reads]
  const claim = (r: (typeof rows)[number]): boolean => {
    const i = free.findIndex((o) => {
      let agree = 0
      if (o.scuAmount === r.scuAmount) agree++
      if ((o.commodity.match ?? o.commodity.input).trim().toLowerCase() === r.commodity.trim().toLowerCase()) agree++
      if ((o.destination.match ?? '').trim().toLowerCase() === r.destination.trim().toLowerCase()) agree++
      return agree >= 2
    })
    if (i < 0) return false
    free.splice(i, 1)
    return true
  }
  // hand-added twins can't steal a read
  for (const r of rows) if (r.fromRead) claim(r)
  let outside = 0
  for (const r of rows) if (!r.fromRead && !claim(r)) outside++
  return outside
}

export function matchObjectives(
  raw: RawObjective[],
  commodities: Commodity[],
  locations: Location[]
): OcrObjective[] {
  const objs = raw.map((o) => {
    const destination = resolveLocation(o.destination, locations)
    return {
      commodity: matchCommodity(o.commodity, commodities),
      scuAmount: o.scuAmount,
      destination,
      pickups: o.pickups?.map((p) => preferSameSystem(resolveLocation(p, locations), destination.match, locations))
    }
  })
  return preferContractSystem(objs, locations)
}
