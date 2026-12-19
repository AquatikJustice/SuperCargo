// re-curate on read, rule changes
import * as fs from 'node:fs'
import * as path from 'node:path'
import { app } from 'electron'
import type { Ship } from '@shared/ships'
import { withModules } from '@shared/shipModules'
import type {
  Location,
  ShipRoster,
  LocationRoster,
  Commodity,
  CommodityRoster,
  ShipMarkup,
  GridFacesRoster,
  ContractOverride
} from '@shared/types'
import { withExtraLocations, isRosterShip } from '@shared/uexMap'

const VEHICLES_FILE = 'uex-vehicles.json'
const LOCATIONS_FILE = 'uex-locations.json'
const COMMODITIES_FILE = 'uex-commodities.json'
const GRIDFACES_FILE = 'uex-grid-faces.json'
const OVERRIDES_FILE = 'uex-contract-overrides.json'
// workers/box-lookup; empty asks Supabase directly
const CROWD_LOOKUP_URL = 'https://supercargo-box-lookup.box-lookup.workers.dev'

function cachePath(file: string): string {
  return path.join(app.getPath('userData'), file)
}

// dev reads the checked-out data, not the synced cache
export function workingTreeData(file: string): string | null {
  if (app.isPackaged) return null
  const candidates = [
    path.join(app.getAppPath(), 'data', 'uex', file),
    path.join(app.getAppPath(), '..', '..', 'data', 'uex', file)
  ]
  return candidates.find((p) => fs.existsSync(p)) ?? null
}

export function loadCachedRoster(): ShipRoster | null {
  try {
    const file = workingTreeData('ships.json') ?? cachePath(VEHICLES_FILE)
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ShipRoster>
    if (Array.isArray(j.ships)) {
      return {
        ships: withModules((j.ships as Ship[]).filter((s) => isRosterShip(s.name))),
        syncedAt: typeof j.syncedAt === 'string' ? j.syncedAt : ''
      }
    }
  } catch {
    /* no cache yet */
  }
  return null
}

export function loadCachedLocations(): LocationRoster | null {
  try {
    const file = workingTreeData('locations.json') ?? cachePath(LOCATIONS_FILE)
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LocationRoster>
    if (Array.isArray(j.locations)) {
      return {
        // dedup keeps coords
        locations: withExtraLocations(j.locations as Location[]),
        syncedAt: typeof j.syncedAt === 'string' ? j.syncedAt : ''
      }
    }
  } catch {
    /* no cache yet */
  }
  return null
}

export function loadCachedCommodities(): CommodityRoster | null {
  try {
    const file = workingTreeData('commodities.json') ?? cachePath(COMMODITIES_FILE)
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CommodityRoster>
    if (Array.isArray(j.commodities)) {
      return {
        commodities: j.commodities as Commodity[],
        syncedAt: typeof j.syncedAt === 'string' ? j.syncedAt : ''
      }
    }
  } catch {
    /* no cache yet */
  }
  return null
}

export function loadCachedContractOverrides(): ContractOverride[] {
  const file = workingTreeData('contract-overrides.json') ?? cachePath(OVERRIDES_FILE)
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { contractOverrides?: ContractOverride[] }
    if (Array.isArray(j.contractOverrides)) return j.contractOverrides
  } catch {
    /* no cache yet */
  }
  return []
}

// set on main, no release: crowdBoxes false = off, crowdLookupUrl moves the edge cache
export function crowdConfig(): { on: boolean; lookupUrl: string } {
  const file = workingTreeData('contract-overrides.json') ?? cachePath(OVERRIDES_FILE)
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { crowdBoxes?: boolean; crowdLookupUrl?: string }
    return { on: j.crowdBoxes !== false, lookupUrl: typeof j.crowdLookupUrl === 'string' ? j.crowdLookupUrl : CROWD_LOOKUP_URL }
  } catch {
    return { on: true, lookupUrl: CROWD_LOOKUP_URL }
  }
}

export function loadCachedGridFaces(): GridFacesRoster | null {
  const file = workingTreeData('grid-faces.json') ?? cachePath(GRIDFACES_FILE)
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<GridFacesRoster>
    if (Array.isArray(j.gridFaces)) {
      return {
        gridFaces: j.gridFaces as ShipMarkup[],
        syncedAt: typeof j.syncedAt === 'string' ? j.syncedAt : ''
      }
    }
  } catch {
    /* no cache yet */
  }
  return null
}
