// game bug prints the slot name instead of the stop
const PLACEHOLDER_RE = /^(?:location|destination)\s*\d*\s*address\s*\d*$/i

export function isBrokenSlotToken(s: string): boolean {
  return PLACEHOLDER_RE.test(s.trim())
}

// game logs cross-system drops as just "Pyro System", real station needs OCR
export function isSystemDestination(dest: string): boolean {
  return /^[a-z][a-z0-9 ]*\ssystem$/i.test(dest.trim())
}

export function cleanTitle(raw: string): string {
  return raw
    .replace(/<\/?EM[^>]*>/gi, '')
    .replace(/\[BP\]\*?/gi, '')
    .replace(/\[\s*\d+(?:\s*\/\s*\d+)*\s*rep\s*\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s:]+$/, '') // log appends a trailing ": "
    .trim()
}

export function hasBlueprintMarker(raw: string): boolean {
  return /\[BP\]/i.test(raw)
}

const RANKS = ['Trainee', 'Rookie', 'Junior', 'Experienced', 'Senior', 'Expert', 'Master']
const RANK_RE = new RegExp(`\\b(${RANKS.join('|')})\\b`, 'i')

// label only, titles differ per localization
export function titleRank(raw: string): string {
  const m = RANK_RE.exec(raw)
  return m ? (RANKS.find((r) => r.toLowerCase() === m[1].toLowerCase()) ?? m[1]) : ''
}

// event generators never say haul
export function isHaulingContract(generator: string, contractName: string, title: string): boolean {
  if (generator || contractName) return /haul/i.test(generator) || /haul/i.test(contractName)
  return /haul/i.test(title)
}

// in-game names where the humanized generator isn't right
const PARTY_NAMES: Record<string, string> = {
  covalex_hauling: 'Covalex'
}

export function contractParty(generator?: string): string {
  if (!generator) return ''
  const known = PARTY_NAMES[generator.toLowerCase()]
  if (known) return known
  return generator
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    // LingFamilyHauling_Hauling doubles up
    .replace(/\b(\w+)(?:\s+\1\b)+/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function contractRef(index: number): string {
  return 'C' + String(index + 1).padStart(2, '0')
}
