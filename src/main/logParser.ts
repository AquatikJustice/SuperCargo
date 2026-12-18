import { titleRank, isHaulingContract, cleanTitle, hasBlueprintMarker } from '@shared/contract'
import type {
  ContractAcceptedEvent,
  ObjectiveEvent,
  ContractEndedEvent,
  CompletionType,
  ShareEvent,
  MarkerPoint
} from '@shared/types'

const PATTERN_TIMESTAMP = /^<([0-9T:\-.Z]+)>/
const PATTERN_MARKER =
  /CreateMarker.*missionId \[([^\]]+)\].*generator name \[([^\]]+)\].*contract \[([^\]]+)\]/
const PATTERN_MARKER_DEF_ID = /contractDefinitionId\[([^\]]+)\]/
const PATTERN_MARKER_OBJ = /objectiveId \[(dropoff|pickup)_[0-9a-f-]+_(\d+)\]/i
const PATTERN_MARKER_POS = /position \[x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*z:\s*(-?[\d.]+)\]/
const PATTERN_ACCEPTED =
  /Added notification "Contract Accepted:\s*(.*?)"\s*\[[^\]]*\].*?MissionId: \[([^\]]+)\]/
const PATTERN_OBJECTIVE =
  /Added notification "New Objective: Deliver\s+\d+\/(\d+)\s+SCU of\s+(.+?)\s+to\s+(.+?)[:."].*?MissionId: \[([^\]]+)\]/
const PATTERN_END_MISSION =
  /<EndMission>.*MissionId\[([^\]]+)\].*CompletionType\[(\w+)\](?:.*?Reason\[([^\]]+)\])?/
// the completion notice carries the real id; the Awarded line right after it has an all-zero id
const PATTERN_COMPLETE =
  /Added notification "Contract Complete:\s*.*?"\s*\[[^\]]*\].*?MissionId: \[([^\]]+)\]/
const PATTERN_AWARD = /Added notification "Awarded\s+([\d,]+)\s+aUEC/
// who am I; PlayerLeft carries a geid and only the local one means the contract is gone
const PATTERN_IDENTITY = /<AccountLoginCharacterStatus_Character>.*?\bgeid (\d+)\b.*?\bname (\S+)/
const PATTERN_VERSION = /> FileVersion: (\d+)\.(\d+)\./
// shared = owner id only; joined/left = players on your contract
const PATTERN_SHARED = /<MissionShared>.*ownerId\[([^\]]+)\].*missionId\[([^\]]+)\]/
const PATTERN_JOINED = /<PlayerJoined>.*mission_id\s+([0-9a-f-]+)\s+-\s+player_id\s+(\d+)/
const PATTERN_LEFT = /<PlayerLeft>.*mission_id\s+([0-9a-f-]+)\s+-\s+player_id\s+(\d+)/
// fires on every zone crossing; 5.0 planets nest sector_ > cluster_ > location_
const PATTERN_ZONE = /<RequestLocationInventory>.*?Location\[([^\]\s(]+)(?:\s*\(([^)]*)\))?\]/
const PATTERN_ZONE_AREA = /^(sector|cluster)_/i
const PATTERN_SHARD = /<Join PU>.*?shard\[([^\]]+)\]|<Update Shard Id> New Shard Id: ([A-Za-z0-9_]+)/
// only logged on leaving the pilot seat, never on sitting down
const PATTERN_PILOT_LEFT = /<Vehicle Control Flow>.*?Local client node \[\d+\] releasing control token for '([A-Za-z0-9_]+?)_\d+'/
const PATTERN_QUIT = /CGame::OnDisconnected Client quitting game/

export type ParsedLine =
  | { kind: 'identity'; geid: string; handle: string }
  | { kind: 'version'; version: string }
  | { kind: 'marker'; missionId: string; generator: string; contractName: string; defId?: string }
  | { kind: 'accepted'; event: ContractAcceptedEvent; isHauling: boolean }
  | { kind: 'objective'; event: ObjectiveEvent }
  | { kind: 'ended'; event: ContractEndedEvent }
  | { kind: 'completeNotice'; missionId: string }
  | { kind: 'awarded'; amount: number }
  | { kind: 'share'; event: ShareEvent }
  | { kind: 'game'; event: LogGameEvent }
  | null

export type LogGameEvent = { at: number } & (
  | { kind: 'zone'; id: string; name: string; site: boolean }
  | { kind: 'shard'; id: string }
  | { kind: 'pilotLeft'; cls: string }
  | { kind: 'quit' }
)

const byIndex = (marks?: MarkerPoint[]): MarkerPoint[] | undefined =>
  marks?.length ? [...marks].sort((a, b) => a.index - b.index) : undefined

export function parseTimestamp(line: string): string | null {
  const match = PATTERN_TIMESTAMP.exec(line)
  return match ? match[1] : null
}

// kept to backfill generator/title later
export interface MarkerEntry {
  generator: string
  contractName: string
  defId?: string
  /** one CreateMarker line per objective, so these accumulate across lines */
  dropoffs: MarkerPoint[]
  pickups: MarkerPoint[]
}

// mutates the markers map
export function parseLine(line: string, markers: Map<string, MarkerEntry>): ParsedLine {
  let match: RegExpExecArray | null

  if ((match = PATTERN_IDENTITY.exec(line))) {
    return { kind: 'identity', geid: match[1], handle: match[2] }
  }

  if ((match = PATTERN_VERSION.exec(line))) {
    return { kind: 'version', version: `${match[1]}.${match[2]}` }
  }

  if ((match = PATTERN_MARKER.exec(line))) {
    const [, missionId, generator, contractName] = match
    const defMatch = PATTERN_MARKER_DEF_ID.exec(line)
    const defId = defMatch ? defMatch[1] : undefined
    let entry = markers.get(missionId)
    if (!entry) {
      entry = { generator, contractName, defId, dropoffs: [], pickups: [] }
      markers.set(missionId, entry)
    }
    const objMatch = PATTERN_MARKER_OBJ.exec(line)
    const posMatch = PATTERN_MARKER_POS.exec(line)
    if (objMatch && posMatch) {
      const index = parseInt(objMatch[2], 10)
      const slots = objMatch[1].toLowerCase() === 'pickup' ? entry.pickups : entry.dropoffs
      if (!slots.some((d) => d.index === index)) {
        slots.push({ index, x: parseFloat(posMatch[1]), y: parseFloat(posMatch[2]), z: parseFloat(posMatch[3]) })
      }
    }
    return { kind: 'marker', missionId, generator, contractName, defId }
  }

  if ((match = PATTERN_ACCEPTED.exec(line))) {
    const [, rawTitle, missionId] = match
    const marker = markers.get(missionId)
    const generator = marker?.generator ?? ''
    const ts = parseTimestamp(line) ?? new Date().toISOString()
    const event: ContractAcceptedEvent = {
      missionId,
      title: cleanTitle(rawTitle),
      generator,
      contractName: marker?.contractName ?? '',
      rank: titleRank(rawTitle),
      acceptedAt: ts,
      blueprint: hasBlueprintMarker(rawTitle),
      markerDropoffs: byIndex(marker?.dropoffs),
      markerPickups: byIndex(marker?.pickups)
    }
    const isHauling = isHaulingContract(generator, event.contractName, rawTitle)
    return { kind: 'accepted', event, isHauling }
  }

  if ((match = PATTERN_OBJECTIVE.exec(line))) {
    const [, scu, commodity, destination, missionId] = match
    return {
      kind: 'objective',
      event: {
        missionId,
        scuAmount: parseInt(scu, 10),
        commodity: commodity.trim(),
        destination: destination.trim()
      }
    }
  }

  if ((match = PATTERN_END_MISSION.exec(line))) {
    const [, missionId, completion, reason] = match
    return { kind: 'ended', event: { missionId, completion: completion as CompletionType, reason } }
  }

  if ((match = PATTERN_COMPLETE.exec(line))) {
    return { kind: 'completeNotice', missionId: match[1] }
  }

  if ((match = PATTERN_AWARD.exec(line))) {
    return { kind: 'awarded', amount: parseInt(match[1].replace(/,/g, ''), 10) }
  }

  if ((match = PATTERN_SHARED.exec(line))) {
    return { kind: 'share', event: { missionId: match[2], kind: 'shared', actorId: match[1] } }
  }

  if ((match = PATTERN_JOINED.exec(line))) {
    return { kind: 'share', event: { missionId: match[1], kind: 'joined', actorId: match[2] } }
  }

  if ((match = PATTERN_LEFT.exec(line))) {
    return { kind: 'share', event: { missionId: match[1], kind: 'left', actorId: match[2] } }
  }

  return parseGameLine(line)
}

const lineTime = (line: string): number => Date.parse(parseTimestamp(line) ?? '') || Date.now()

export function parseGameLine(line: string): ParsedLine {
  let match: RegExpExecArray | null
  if ((match = PATTERN_ZONE.exec(line))) {
    const id = match[1]
    const name = match[2]?.trim() || id.replace(/_/g, ' ')
    return { kind: 'game', event: { kind: 'zone', id, name, site: !PATTERN_ZONE_AREA.test(id), at: lineTime(line) } }
  }
  if ((match = PATTERN_SHARD.exec(line))) {
    return { kind: 'game', event: { kind: 'shard', id: match[1] ?? match[2], at: lineTime(line) } }
  }
  if ((match = PATTERN_PILOT_LEFT.exec(line))) {
    return { kind: 'game', event: { kind: 'pilotLeft', cls: match[1], at: lineTime(line) } }
  }
  if (PATTERN_QUIT.test(line)) return { kind: 'game', event: { kind: 'quit', at: lineTime(line) } }
  return null
}
