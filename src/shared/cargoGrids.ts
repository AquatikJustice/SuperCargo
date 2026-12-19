// cells, 1 cell = 1.25m: x=width, y=up, z=length

import type { ShipMarkup, BayDir, BayFaceKind } from './types'

export interface CargoGrid {
  id: string
  name: string
  /** min corner */
  x: number
  y: number
  z: number
  w: number
  l: number
  h: number
  scu: number
  /** unset = no limit */
  maxSize?: number
  /** physically separated hold */
  group?: number
  /** matches Ship.modules[].id */
  moduleId?: string
  /** false: vaults, lifts that drop cargo in QT */
  autoLoad?: boolean
  /** peel direction, derived from faces */
  exit?: { axis: 'x' | 'z'; dir: -1 | 1 }
  /** absent = deck */
  floor?: BayDir
  faces?: Partial<Record<BayDir, BayFaceKind>>
  /** visual only, degrees; packer ignores it */
  rot?: [number, number, number]
  /** markup tool only */
  hidden?: boolean
  source: 'sccargo' | 'datamine' | 'override' | 'curated'
}

export interface ShipGrids {
  ship: string
  /** non-module grids only */
  baseScu: number
  /** every module installed */
  totalScu: number
  /** minus vaults and lifts */
  loadableScu: number
  /** datamine = approximated row of bays */
  layout: 'sccargo' | 'datamine'
  grids: CargoGrid[]
}

export const CARGO_GRIDS: Record<string, ShipGrids> = {
  "Aegis Avenger Titan": {"ship":"Aegis Avenger Titan","baseScu":8,"totalScu":8,"loadableScu":8,"layout":"datamine","grids":[{"id":"titan","name":"Titan","x":0,"y":0,"z":0,"w":2,"l":4,"h":1,"scu":8,"group":0,"source":"datamine"}]},
  "Aegis Avenger Titan Renegade": {"ship":"Aegis Avenger Titan Renegade","baseScu":8,"totalScu":8,"loadableScu":8,"layout":"datamine","grids":[{"id":"titan","name":"Titan","x":0,"y":0,"z":0,"w":2,"l":4,"h":1,"scu":8,"group":0,"source":"datamine"}]},
  "Aegis Hammerhead": {"ship":"Aegis Hammerhead","baseScu":40,"totalScu":40,"loadableScu":40,"layout":"datamine","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":4,"l":5,"h":2,"scu":40,"group":0,"source":"datamine"}]},
  "Aegis Idris-M": {"ship":"Aegis Idris-M","baseScu":1326,"totalScu":1326,"loadableScu":1326,"layout":"sccargo","grids":[{"id":"hangar-1","name":"Hangar 1","x":0,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-2","name":"Hangar 2","x":0,"y":0,"z":6,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-3","name":"Hangar 3","x":0,"y":0,"z":11,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-4","name":"Hangar 4","x":0,"y":0,"z":19,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-5","name":"Hangar 5","x":0,"y":0,"z":24,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-6","name":"Hangar 6","x":0,"y":0,"z":32,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-7","name":"Hangar 7","x":0,"y":0,"z":37,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-8","name":"Hangar 8","x":0,"y":0,"z":47,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-9","name":"Hangar 9","x":16,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-10","name":"Hangar 10","x":16,"y":0,"z":6,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-11","name":"Hangar 11","x":16,"y":0,"z":11,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-12","name":"Hangar 12","x":16,"y":0,"z":19,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-13","name":"Hangar 13","x":16,"y":0,"z":24,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-14","name":"Hangar 14","x":16,"y":0,"z":32,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-15","name":"Hangar 15","x":16,"y":0,"z":37,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-16","name":"Hangar 16","x":16,"y":0,"z":47,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"cargo-room-back","name":"Cargo Room Back","x":23,"y":0,"z":7,"w":18,"l":4,"h":2,"scu":144,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-front","name":"Cargo Room Front","x":25,"y":0,"z":1,"w":14,"l":5,"h":2,"scu":140,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-small-1","name":"Cargo Room Small 1","x":25,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-medium","name":"Cargo Room Medium","x":29.5,"y":0,"z":0,"w":5,"l":1,"h":2,"scu":10,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-small-2","name":"Cargo Room Small 2","x":37,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":1,"source":"sccargo","maxSize":16}]},
  "Aegis Idris-P": {"ship":"Aegis Idris-P","baseScu":1374,"totalScu":1374,"loadableScu":1374,"layout":"sccargo","grids":[{"id":"hangar-1","name":"Hangar 1","x":0,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-2","name":"Hangar 2","x":0,"y":0,"z":6,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-3","name":"Hangar 3","x":0,"y":0,"z":11,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-4","name":"Hangar 4","x":0,"y":0,"z":19,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-5","name":"Hangar 5","x":0,"y":0,"z":24,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-6","name":"Hangar 6","x":0,"y":0,"z":32,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-7","name":"Hangar 7","x":0,"y":0,"z":37,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-8","name":"Hangar 8","x":0,"y":0,"z":47,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-9","name":"Hangar 9","x":16,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-10","name":"Hangar 10","x":16,"y":0,"z":6,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-11","name":"Hangar 11","x":16,"y":0,"z":11,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-12","name":"Hangar 12","x":16,"y":0,"z":19,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-13","name":"Hangar 13","x":16,"y":0,"z":24,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-14","name":"Hangar 14","x":16,"y":0,"z":32,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-15","name":"Hangar 15","x":16,"y":0,"z":37,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"hangar-16","name":"Hangar 16","x":16,"y":0,"z":47,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"cargo-room-back","name":"Cargo Room Back","x":23,"y":0,"z":7,"w":18,"l":4,"h":2,"scu":144,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-front","name":"Cargo Room Front","x":25,"y":0,"z":1,"w":14,"l":5,"h":2,"scu":140,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-small-1","name":"Cargo Room Small 1","x":25,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-medium","name":"Cargo Room Medium","x":29.5,"y":0,"z":0,"w":5,"l":1,"h":2,"scu":10,"group":1,"source":"sccargo","maxSize":16},{"id":"cargo-room-small-2","name":"Cargo Room Small 2","x":37,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":1,"source":"sccargo","maxSize":16},{"id":"bay-3-1","name":"Bay 3.1","x":23,"y":0,"z":14,"w":3,"l":4,"h":2,"scu":24,"group":2,"source":"sccargo","maxSize":2},{"id":"bay-3-2","name":"Bay 3.2","x":27,"y":0,"z":14,"w":3,"l":4,"h":2,"scu":24,"group":2,"source":"sccargo","maxSize":2}]},
  "Aegis Reclaimer": {"ship":"Aegis Reclaimer","baseScu":420,"totalScu":420,"loadableScu":420,"layout":"sccargo","grids":[{"id":"salvage-front-temp-1","name":"Salvage Front TEMP 1","x":0,"y":0,"z":0,"w":5,"l":7,"h":2,"scu":70,"group":0,"source":"sccargo","maxSize":16},{"id":"salvage-front-temp-2","name":"Salvage Front TEMP 2","x":7,"y":0,"z":0,"w":5,"l":7,"h":2,"scu":70,"group":0,"source":"sccargo","maxSize":16},{"id":"salvage-rear-temp-1","name":"Salvage Rear TEMP 1","x":0,"y":0,"z":11,"w":5,"l":5,"h":2,"scu":50,"group":0,"source":"sccargo","maxSize":16},{"id":"salvage-rear-temp-2","name":"Salvage Rear TEMP 2","x":7,"y":0,"z":11,"w":5,"l":5,"h":2,"scu":50,"group":0,"source":"sccargo","maxSize":16},{"id":"small-1","name":"Small 1","x":15,"y":0,"z":0,"w":3,"l":2,"h":3,"scu":18,"group":1,"source":"sccargo","maxSize":16},{"id":"hold-1","name":"Hold 1","x":15,"y":0,"z":4,"w":3,"l":3,"h":3,"scu":27,"group":1,"source":"sccargo","maxSize":16},{"id":"hold-2","name":"Hold 2","x":15,"y":0,"z":9,"w":3,"l":3,"h":3,"scu":27,"group":1,"source":"sccargo","maxSize":16},{"id":"small-2","name":"Small 2","x":15,"y":0,"z":14,"w":3,"l":2,"h":3,"scu":18,"group":1,"source":"sccargo","maxSize":16},{"id":"small-3","name":"Small 3","x":20,"y":0,"z":0,"w":3,"l":2,"h":3,"scu":18,"group":1,"source":"sccargo","maxSize":16},{"id":"hold-3","name":"Hold 3","x":20,"y":0,"z":4,"w":3,"l":3,"h":3,"scu":27,"group":1,"source":"sccargo","maxSize":16},{"id":"hold-4","name":"Hold 4","x":20,"y":0,"z":9,"w":3,"l":3,"h":3,"scu":27,"group":1,"source":"sccargo","maxSize":16},{"id":"small-4","name":"Small 4","x":20,"y":0,"z":14,"w":3,"l":2,"h":3,"scu":18,"group":1,"source":"sccargo","maxSize":16}]},
  "Aegis Redeemer": {"ship":"Aegis Redeemer","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":1,"l":1,"h":2,"scu":2,"group":0,"source":"sccargo"}]},
  "Aegis Retaliator": {"ship":"Aegis Retaliator","baseScu":0,"totalScu":74,"loadableScu":74,"layout":"sccargo","grids":[{"id":"bay-1","name":"Bay 1","x":0,"y":0,"z":0,"w":3,"l":6,"h":2,"scu":36,"group":0,"source":"sccargo","moduleId":"aegis-retaliator-stern"},{"id":"bay-2-1","name":"Bay 2.1","x":1,"y":0,"z":10,"w":2,"l":6,"h":2,"scu":24,"group":1,"source":"sccargo","moduleId":"aegis-retaliator-bow"},{"id":"bay-2-2","name":"Bay 2.2","x":1,"y":0,"z":9,"w":2,"l":1,"h":2,"scu":4,"group":1,"source":"sccargo","moduleId":"aegis-retaliator-bow"},{"id":"bay-2-3","name":"Bay 2.3","x":0,"y":0,"z":10,"w":1,"l":5,"h":2,"scu":10,"group":1,"source":"sccargo","moduleId":"aegis-retaliator-bow"}]},
  "Aegis Tiburon": {"ship":"Aegis Tiburon","baseScu":64,"totalScu":64,"loadableScu":64,"layout":"sccargo","grids":[{"id":"ic","name":"IC","x":0,"y":0,"z":0,"w":4,"l":8,"h":2,"scu":64,"group":0,"source":"sccargo"}]},
  "Anvil Asgard": {"ship":"Anvil Asgard","baseScu":180,"totalScu":180,"loadableScu":180,"layout":"datamine","grids":[{"id":"ic","name":"IC","x":0,"y":0,"z":0,"w":5,"l":9,"h":4,"scu":180,"group":0,"source":"datamine"}]},
  "Anvil C8 Pisces": {"ship":"Anvil C8 Pisces","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"sccargo","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"},{"id":"hold-2","name":"Hold 2","x":2,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Anvil C8X Pisces Expedition": {"ship":"Anvil C8X Pisces Expedition","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"sccargo","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"},{"id":"hold-2","name":"Hold 2","x":2,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Anvil Carrack": {"ship":"Anvil Carrack","baseScu":456,"totalScu":456,"loadableScu":456,"layout":"sccargo","grids":[{"id":"large-1","name":"Large 1","x":0,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"medium-1","name":"Medium 1","x":5,"y":0,"z":0,"w":4,"l":3,"h":2,"scu":24,"group":0,"source":"sccargo","maxSize":8},{"id":"large-2","name":"Large 2","x":10,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"large-3","name":"Large 3","x":0,"y":0,"z":7,"w":4,"l":4,"h":4,"scu":64,"group":1,"source":"sccargo"},{"id":"medium-2","name":"Medium 2","x":5,"y":0,"z":7,"w":4,"l":3,"h":2,"scu":24,"group":1,"source":"sccargo","maxSize":8},{"id":"large-4","name":"Large 4","x":10,"y":0,"z":7,"w":4,"l":4,"h":4,"scu":64,"group":1,"source":"sccargo"},{"id":"large-5","name":"Large 5","x":0,"y":0,"z":14,"w":4,"l":4,"h":4,"scu":64,"group":2,"source":"sccargo"},{"id":"medium-3","name":"Medium 3","x":5,"y":0,"z":14,"w":4,"l":3,"h":2,"scu":24,"group":2,"source":"sccargo","maxSize":8},{"id":"large-6","name":"Large 6","x":10,"y":0,"z":14,"w":4,"l":4,"h":4,"scu":64,"group":2,"source":"sccargo"}]},
  "Anvil Carrack Expedition": {"ship":"Anvil Carrack Expedition","baseScu":456,"totalScu":456,"loadableScu":456,"layout":"sccargo","grids":[{"id":"large-1","name":"Large 1","x":0,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"medium-1","name":"Medium 1","x":5,"y":0,"z":0,"w":4,"l":3,"h":2,"scu":24,"group":0,"source":"sccargo","maxSize":8},{"id":"large-2","name":"Large 2","x":10,"y":0,"z":0,"w":4,"l":4,"h":4,"scu":64,"group":0,"source":"sccargo"},{"id":"large-3","name":"Large 3","x":0,"y":0,"z":7,"w":4,"l":4,"h":4,"scu":64,"group":1,"source":"sccargo"},{"id":"medium-2","name":"Medium 2","x":5,"y":0,"z":7,"w":4,"l":3,"h":2,"scu":24,"group":1,"source":"sccargo","maxSize":8},{"id":"large-4","name":"Large 4","x":10,"y":0,"z":7,"w":4,"l":4,"h":4,"scu":64,"group":1,"source":"sccargo"},{"id":"large-5","name":"Large 5","x":0,"y":0,"z":14,"w":4,"l":4,"h":4,"scu":64,"group":2,"source":"sccargo"},{"id":"medium-3","name":"Medium 3","x":5,"y":0,"z":14,"w":4,"l":3,"h":2,"scu":24,"group":2,"source":"sccargo","maxSize":8},{"id":"large-6","name":"Large 6","x":10,"y":0,"z":14,"w":4,"l":4,"h":4,"scu":64,"group":2,"source":"sccargo"}]},
  "Anvil F7C Hornet Mk II": {"ship":"Anvil F7C Hornet Mk II","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":2,"l":1,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Anvil Paladin": {"ship":"Anvil Paladin","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":1,"l":4,"h":1,"scu":4,"group":0,"source":"sccargo"}]},
  "Anvil Valkyrie": {"ship":"Anvil Valkyrie","baseScu":90,"totalScu":90,"loadableScu":90,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":5,"l":6,"h":3,"scu":90,"group":0,"source":"sccargo"}]},
  "Argo MOLE": {"ship":"Argo MOLE","baseScu":32,"totalScu":32,"loadableScu":32,"layout":"sccargo","grids":[{"id":"elevator","name":"Elevator","x":0,"y":0,"z":0,"w":4,"l":4,"h":2,"scu":32,"group":0,"source":"sccargo"}]},
  "Argo MOTH": {"ship":"Argo MOTH","baseScu":224,"totalScu":224,"loadableScu":224,"layout":"datamine","grids":[{"id":"elevator","name":"Elevator","x":0,"y":0,"z":0,"w":4,"l":4,"h":2,"scu":32,"group":0,"source":"datamine"},{"id":"side","name":"Side","x":5,"y":0,"z":0,"w":4,"l":6,"h":4,"scu":96,"group":1,"source":"datamine"},{"id":"right","name":"Right","x":10,"y":0,"z":0,"w":6,"l":4,"h":4,"scu":96,"group":2,"source":"datamine"}]},
  "Argo MPUV Cargo": {"ship":"Argo MPUV Cargo","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Argo MPUV Tractor": {"ship":"Argo MPUV Tractor","baseScu":16,"totalScu":16,"loadableScu":16,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo"}]},
  "Argo RAFT": {"ship":"Argo RAFT","baseScu":192,"totalScu":192,"loadableScu":192,"layout":"sccargo","grids":[{"id":"ic-192","name":"IC 192","x":0,"y":0,"z":0,"w":8,"l":12,"h":2,"scu":192,"group":0,"source":"sccargo"}]},
  "Argo SRV": {"ship":"Argo SRV","baseScu":12,"totalScu":12,"loadableScu":12,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":4,"l":3,"h":1,"scu":12,"group":0,"source":"sccargo"}]},
  "C.O. Mustang Alpha": {"ship":"C.O. Mustang Alpha","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"datamine","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":4,"l":1,"h":1,"scu":4,"group":0,"source":"datamine"}]},
  "C.O. Nomad": {"ship":"C.O. Nomad","baseScu":24,"totalScu":24,"loadableScu":24,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":3,"l":4,"h":2,"scu":24,"group":0,"source":"sccargo"}]},
  "Crusader A2 Hercules Starlifter": {"ship":"Crusader A2 Hercules Starlifter","baseScu":216,"totalScu":216,"loadableScu":216,"layout":"sccargo","grids":[{"id":"small-a2","name":"Small A2","x":0,"y":0,"z":0,"w":6,"l":18,"h":2,"scu":216,"group":0,"source":"sccargo"}]},
  "Crusader C1 Spirit": {"ship":"Crusader C1 Spirit","baseScu":64,"totalScu":64,"loadableScu":64,"layout":"datamine","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"datamine"},{"id":"hold-2","name":"Hold 2","x":3,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"datamine"}]},
  "Crusader C2 Hercules Starlifter": {"ship":"Crusader C2 Hercules Starlifter","baseScu":696,"totalScu":696,"loadableScu":696,"layout":"sccargo","grids":[{"id":"large-c2","name":"Large C2","x":0,"y":0,"z":0,"w":8,"l":15,"h":4,"scu":480,"group":0,"source":"sccargo"},{"id":"small-c2","name":"Small C2","x":1,"y":0,"z":16,"w":6,"l":9,"h":4,"scu":216,"group":0,"source":"sccargo"}]},
  "Crusader Intrepid": {"ship":"Crusader Intrepid","baseScu":8,"totalScu":8,"loadableScu":8,"layout":"sccargo","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":1,"l":4,"h":1,"scu":4,"group":0,"source":"sccargo"},{"id":"hold-2","name":"Hold 2","x":3,"y":0,"z":0,"w":1,"l":4,"h":1,"scu":4,"group":0,"source":"sccargo"}]},
  "Crusader M2 Hercules Starlifter": {"ship":"Crusader M2 Hercules Starlifter","baseScu":522,"totalScu":522,"loadableScu":522,"layout":"sccargo","grids":[{"id":"large-m2","name":"Large M2","x":0,"y":0,"z":0,"w":8,"l":15,"h":3,"scu":360,"group":0,"source":"sccargo"},{"id":"small-m2","name":"Small M2","x":1,"y":0,"z":16,"w":6,"l":9,"h":3,"scu":162,"group":0,"source":"sccargo"}]},
  "Crusader Mercury Star Runner": {"ship":"Crusader Mercury Star Runner","baseScu":114,"totalScu":114,"loadableScu":114,"layout":"sccargo","grids":[{"id":"large","name":"Large","x":2,"y":0,"z":0,"w":6,"l":6,"h":3,"scu":108,"group":0,"source":"sccargo"},{"id":"small","name":"Small","x":0,"y":0,"z":0,"w":1,"l":3,"h":2,"scu":6,"group":0,"source":"sccargo"}]},
  "Drake Caterpillar": {"ship":"Drake Caterpillar","baseScu":576,"totalScu":576,"loadableScu":576,"layout":"sccargo","grids":[{"id":"bay-1-1","name":"Bay 1.1","x":1,"y":0,"z":0,"w":5,"l":6,"h":2,"scu":60,"group":0,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-ladder-1","name":"DRAK Caterpillar Cargo Inventory Module Ladder 1","x":1,"y":2,"z":0,"w":5,"l":4,"h":1,"scu":20,"group":0,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-walkway-1","name":"DRAK Caterpillar Cargo Inventory Module Walkway 1","x":0,"y":0,"z":9,"w":1,"l":4,"h":2,"scu":8,"group":1,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-1","name":"DRAK Caterpillar Cargo Inventory Module 1","x":1,"y":0,"z":9,"w":6,"l":4,"h":4,"scu":96,"group":1,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-ladder-2","name":"DRAK Caterpillar Cargo Inventory Module Ladder 2","x":2,"y":0,"z":13,"w":5,"l":1,"h":4,"scu":20,"group":1,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-walkway-2","name":"DRAK Caterpillar Cargo Inventory Module Walkway 2","x":0,"y":0,"z":18,"w":1,"l":4,"h":2,"scu":8,"group":2,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-2","name":"DRAK Caterpillar Cargo Inventory Module 2","x":1,"y":0,"z":18,"w":6,"l":4,"h":4,"scu":96,"group":2,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-ladder-3","name":"DRAK Caterpillar Cargo Inventory Module Ladder 3","x":2,"y":0,"z":22,"w":5,"l":1,"h":4,"scu":20,"group":2,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-walkway-3","name":"DRAK Caterpillar Cargo Inventory Module Walkway 3","x":0,"y":0,"z":27,"w":1,"l":4,"h":2,"scu":8,"group":3,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-3","name":"DRAK Caterpillar Cargo Inventory Module 3","x":1,"y":0,"z":27,"w":6,"l":4,"h":4,"scu":96,"group":3,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-ladder-4","name":"DRAK Caterpillar Cargo Inventory Module Ladder 4","x":2,"y":0,"z":31,"w":5,"l":1,"h":4,"scu":20,"group":3,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-walkway-4","name":"DRAK Caterpillar Cargo Inventory Module Walkway 4","x":0,"y":0,"z":36,"w":1,"l":4,"h":2,"scu":8,"group":4,"source":"sccargo"},{"id":"drak-caterpillar-cargo-inventory-module-4","name":"DRAK Caterpillar Cargo Inventory Module 4","x":1,"y":0,"z":36,"w":6,"l":4,"h":4,"scu":96,"group":4,"source":"sccargo"},{"id":"bay-5-3","name":"Bay 5.3","x":2,"y":0,"z":40,"w":5,"l":1,"h":4,"scu":20,"group":4,"source":"sccargo"}]},
  "Drake Clipper": {"ship":"Drake Clipper","baseScu":12,"totalScu":12,"loadableScu":12,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":2,"l":3,"h":2,"scu":12,"group":0,"source":"sccargo","maxSize":2}]},
  "Drake Corsair": {"ship":"Drake Corsair","baseScu":72,"totalScu":72,"loadableScu":72,"layout":"datamine","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":4,"l":9,"h":2,"scu":72,"group":0,"source":"datamine"}]},
  "Drake Cutlass Black": {"ship":"Drake Cutlass Black","baseScu":46,"totalScu":46,"loadableScu":46,"layout":"sccargo","grids":[{"id":"rear","name":"Rear","x":1.5,"y":0,"z":0,"w":1,"l":3,"h":2,"scu":6,"group":0,"source":"sccargo"},{"id":"main","name":"Main","x":0,"y":0,"z":4,"w":4,"l":5,"h":2,"scu":40,"group":0,"source":"sccargo"}]},
  "Drake Cutlass Blue": {"ship":"Drake Cutlass Blue","baseScu":12,"totalScu":12,"loadableScu":12,"layout":"sccargo","grids":[{"id":"right","name":"Right","x":0,"y":0,"z":0,"w":1,"l":3,"h":2,"scu":6,"group":0,"source":"sccargo"},{"id":"left","name":"Left","x":3,"y":0,"z":0,"w":1,"l":3,"h":2,"scu":6,"group":0,"source":"sccargo"}]},
  "Drake Cutlass Red": {"ship":"Drake Cutlass Red","baseScu":12,"totalScu":12,"loadableScu":12,"layout":"sccargo","grids":[{"id":"right","name":"Right","x":0,"y":0,"z":0,"w":1,"l":3,"h":2,"scu":6,"group":0,"source":"sccargo"},{"id":"left","name":"Left","x":3,"y":0,"z":0,"w":1,"l":3,"h":2,"scu":6,"group":0,"source":"sccargo"}]},
  "Drake Cutter": {"ship":"Drake Cutter","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"datamine","grids":[{"id":"4scu","name":"4SCU","x":0,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":0,"source":"datamine"}]},
  "Drake Cutter Rambler": {"ship":"Drake Cutter Rambler","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"2scu","name":"2SCU","x":0,"y":0,"z":0,"w":1,"l":1,"h":2,"scu":2,"group":0,"source":"sccargo"}]},
  "Drake Cutter Scout": {"ship":"Drake Cutter Scout","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"2scu","name":"2SCU","x":0,"y":0,"z":0,"w":1,"l":1,"h":2,"scu":2,"group":0,"source":"sccargo"}]},
  "Drake Golem Ox": {"ship":"Drake Golem Ox","baseScu":64,"totalScu":64,"loadableScu":64,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":4,"l":8,"h":2,"scu":64,"group":0,"source":"sccargo"}]},
  "Drake Ironclad": {"ship":"Drake Ironclad","baseScu":2216,"totalScu":2216,"loadableScu":2160,"layout":"sccargo","grids":[{"id":"hold-center-1","name":"Hold Center 1","x":0,"y":0,"z":0,"w":6,"l":20,"h":6,"scu":720,"group":0,"source":"sccargo"},{"id":"hold-center-2","name":"Hold Center 2","x":8,"y":0,"z":0,"w":6,"l":20,"h":6,"scu":720,"group":0,"source":"sccargo"},{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":21,"w":6,"l":10,"h":6,"scu":360,"group":0,"source":"sccargo"},{"id":"hold-2","name":"Hold 2","x":8,"y":0,"z":21,"w":6,"l":10,"h":6,"scu":360,"group":0,"source":"sccargo"},{"id":"secure-hold-1","name":"Secure Hold 1","x":17,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo","maxSize":1,"autoLoad":false},{"id":"secure-hold-2","name":"Secure Hold 2","x":20,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo","maxSize":1,"autoLoad":false},{"id":"secure-hold-center","name":"Secure Hold Center","x":23,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo","maxSize":1,"autoLoad":false},{"id":"secure-hold-3","name":"Secure Hold 3","x":17,"y":0,"z":3,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo","maxSize":1,"autoLoad":false},{"id":"secure-hold-4","name":"Secure Hold 4","x":23,"y":0,"z":3,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo","maxSize":1,"autoLoad":false},{"group":0,"id":"lift-1","name":"Lift 1","x":-4,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"source":"override","autoLoad":false},{"group":0,"id":"lift-2","name":"Lift 2","x":-4,"y":0,"z":21,"w":2,"l":2,"h":2,"scu":8,"source":"override","autoLoad":false}]},
  "Drake Ironclad Assault": {"ship":"Drake Ironclad Assault","baseScu":1456,"totalScu":1456,"loadableScu":1440,"layout":"sccargo","grids":[{"id":"hold-center-1","name":"Hold Center 1","x":0,"y":0,"z":0,"w":6,"l":20,"h":6,"scu":720,"group":0,"source":"sccargo"},{"id":"hold-center-2","name":"Hold Center 2","x":8,"y":0,"z":0,"w":6,"l":20,"h":6,"scu":720,"group":0,"source":"sccargo"},{"group":0,"id":"lift-1","name":"Lift 1","x":-4,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"source":"override","autoLoad":false},{"group":0,"id":"lift-2","name":"Lift 2","x":-4,"y":0,"z":8,"w":2,"l":2,"h":2,"scu":8,"source":"override","autoLoad":false}]},
  "Drake Vulture": {"ship":"Drake Vulture","baseScu":12,"totalScu":12,"loadableScu":12,"layout":"datamine","grids":[{"id":"drak-vulture-cargo-inventory-main","name":"DRAK Vulture Cargo Inventory Main","x":0,"y":0,"z":0,"w":2,"l":3,"h":2,"scu":12,"group":0,"source":"datamine"}]},
  "Esperia Prowler Utility": {"ship":"Esperia Prowler Utility","baseScu":32,"totalScu":32,"loadableScu":32,"layout":"sccargo","grids":[{"id":"main-1","name":"Main 1","x":0,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo"},{"id":"main-2","name":"Main 2","x":4,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo"}]},
  "Gatac Railen": {"ship":"Gatac Railen","baseScu":640,"totalScu":640,"loadableScu":640,"layout":"sccargo","grids":[{"id":"is-128-1","name":"IS 128 1","x":4,"y":0,"z":0,"w":4,"l":8,"h":4,"scu":128,"group":0,"source":"sccargo"},{"id":"is-128-2","name":"IS 128 2","x":10,"y":0,"z":0,"w":4,"l":8,"h":4,"scu":128,"group":1,"source":"sccargo"},{"id":"is-128-3","name":"IS 128 3","x":4,"y":0,"z":10,"w":4,"l":8,"h":4,"scu":128,"group":2,"source":"sccargo"},{"id":"is-128-4","name":"IS 128 4","x":10,"y":0,"z":10,"w":4,"l":8,"h":4,"scu":128,"group":3,"source":"sccargo"},{"id":"is-64-1","name":"IS 64 1","x":0,"y":0,"z":0,"w":2,"l":8,"h":4,"scu":64,"group":4,"source":"sccargo"},{"id":"is-64-2","name":"IS 64 2","x":16,"y":0,"z":0,"w":2,"l":8,"h":4,"scu":64,"group":5,"source":"sccargo"}]},
  "Gatac Syulen": {"ship":"Gatac Syulen","baseScu":6,"totalScu":6,"loadableScu":6,"layout":"sccargo","grids":[{"id":"bay-1","name":"Bay 1","x":0,"y":0,"z":0,"w":3,"l":2,"h":1,"scu":6,"group":0,"source":"sccargo","maxSize":1}]},
  "Gatac Tyilui": {"ship":"Gatac Tyilui","baseScu":96,"totalScu":96,"loadableScu":96,"layout":"sccargo","grids":[{"id":"is-48-1","name":"IS 48 1","x":0,"y":0,"z":0,"w":4,"l":6,"h":2,"scu":48,"group":0,"source":"sccargo"},{"id":"is-48-2","name":"IS 48 2","x":7,"y":0,"z":0,"w":4,"l":6,"h":2,"scu":48,"group":1,"source":"sccargo"}]},
  "Grey's Market Shiv": {"ship":"Grey's Market Shiv","baseScu":32,"totalScu":32,"loadableScu":32,"layout":"sccargo","grids":[{"id":"bay-1","name":"Bay 1","x":0,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"}]},
  "MISC Fortune": {"ship":"MISC Fortune","baseScu":16,"totalScu":16,"loadableScu":16,"layout":"datamine","grids":[{"id":"lift","name":"Lift","x":0,"y":0,"z":0,"w":2,"l":2,"h":1,"scu":4,"group":0,"source":"datamine"},{"id":"side-1","name":"Side 1","x":3,"y":0,"z":0,"w":2,"l":3,"h":1,"scu":6,"group":1,"source":"datamine"},{"id":"side-2","name":"Side 2","x":6,"y":0,"z":0,"w":2,"l":3,"h":1,"scu":6,"group":2,"source":"datamine"}]},
  "MISC Freelancer": {"ship":"MISC Freelancer","baseScu":66,"totalScu":66,"loadableScu":66,"layout":"sccargo","grids":[{"id":"mid-1","name":"Mid 1","x":0,"y":0,"z":0,"w":1,"l":2,"h":3,"scu":6,"group":0,"source":"sccargo"},{"id":"mid-2","name":"Mid 2","x":3,"y":0,"z":0,"w":1,"l":2,"h":3,"scu":6,"group":0,"source":"sccargo"},{"id":"rear","name":"Rear","x":1,"y":0,"z":5,"w":2,"l":9,"h":3,"scu":54,"group":1,"source":"sccargo"}]},
  "MISC Freelancer DUR": {"ship":"MISC Freelancer DUR","baseScu":36,"totalScu":36,"loadableScu":36,"layout":"sccargo","grids":[{"id":"mid-1","name":"Mid 1","x":0,"y":0,"z":0,"w":1,"l":2,"h":3,"scu":6,"group":0,"source":"sccargo"},{"id":"mid-2","name":"Mid 2","x":3,"y":0,"z":0,"w":1,"l":2,"h":3,"scu":6,"group":0,"source":"sccargo"},{"id":"dur-rear","name":"DUR Rear","x":1,"y":0,"z":5,"w":2,"l":4,"h":3,"scu":24,"group":1,"source":"sccargo"}]},
  "MISC Freelancer MAX": {"ship":"MISC Freelancer MAX","baseScu":120,"totalScu":120,"loadableScu":120,"layout":"datamine","grids":[{"id":"max-rear","name":"MAX Rear","x":0,"y":0,"z":0,"w":4,"l":9,"h":3,"scu":108,"group":0,"source":"datamine"},{"id":"mid-1","name":"Mid 1","x":5,"y":0,"z":0,"w":2,"l":1,"h":3,"scu":6,"group":1,"source":"datamine"},{"id":"mid-2","name":"Mid 2","x":8,"y":0,"z":0,"w":2,"l":1,"h":3,"scu":6,"group":2,"source":"datamine"}]},
  "MISC Freelancer MIS": {"ship":"MISC Freelancer MIS","baseScu":36,"totalScu":36,"loadableScu":36,"layout":"sccargo","grids":[{"id":"mid-1","name":"Mid 1","x":0,"y":0,"z":0,"w":1,"l":2,"h":3,"scu":6,"group":0,"source":"sccargo"},{"id":"mid-2","name":"Mid 2","x":3,"y":0,"z":0,"w":1,"l":2,"h":3,"scu":6,"group":0,"source":"sccargo"},{"id":"dur-rear","name":"DUR Rear","x":1,"y":0,"z":5,"w":2,"l":4,"h":3,"scu":24,"group":1,"source":"sccargo"}]},
  "MISC Hull A": {"ship":"MISC Hull A","baseScu":64,"totalScu":64,"loadableScu":64,"layout":"datamine","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"datamine"},{"id":"hold-2","name":"Hold 2","x":3,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":1,"source":"datamine"},{"id":"hold-3","name":"Hold 3","x":6,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":2,"source":"datamine"},{"id":"hold-4","name":"Hold 4","x":9,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":3,"source":"datamine"}]},
  "MISC Hull B": {"ship":"MISC Hull B","baseScu":512,"totalScu":512,"loadableScu":512,"layout":"sccargo","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-2","name":"Hold 2","x":2,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-3","name":"Hold 3","x":6,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-4","name":"Hold 4","x":8,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-5","name":"Hold 5","x":12,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-6","name":"Hold 6","x":14,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-7","name":"Hold 7","x":18,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-8","name":"Hold 8","x":20,"y":0,"z":0,"w":2,"l":8,"h":2,"scu":32,"group":0,"source":"sccargo"},{"id":"hold-9","name":"Hold 9","x":0,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-10","name":"Hold 10","x":2,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-11","name":"Hold 11","x":6,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-12","name":"Hold 12","x":8,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-13","name":"Hold 13","x":12,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-14","name":"Hold 14","x":14,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-15","name":"Hold 15","x":18,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"},{"id":"hold-16","name":"Hold 16","x":20,"y":0,"z":11,"w":2,"l":8,"h":2,"scu":32,"group":1,"source":"sccargo"}]},
  "MISC Hull C": {"ship":"MISC Hull C","baseScu":4608,"totalScu":4608,"loadableScu":4608,"layout":"sccargo","grids":[{"id":"bay-1-1","name":"Bay 1.1","x":0,"y":0,"z":0,"w":12,"l":8,"h":6,"scu":576,"group":0,"source":"sccargo"},{"id":"bay-1-2","name":"Bay 1.2","x":14,"y":0,"z":0,"w":12,"l":8,"h":6,"scu":576,"group":0,"source":"sccargo"},{"id":"bay-1-3","name":"Bay 1.3","x":28,"y":0,"z":0,"w":12,"l":8,"h":6,"scu":576,"group":0,"source":"sccargo"},{"id":"bay-1-4","name":"Bay 1.4","x":42,"y":0,"z":0,"w":12,"l":8,"h":6,"scu":576,"group":0,"source":"sccargo"},{"id":"bay-2-1","name":"Bay 2.1","x":0,"y":0,"z":11,"w":12,"l":8,"h":6,"scu":576,"group":1,"source":"sccargo"},{"id":"bay-2-2","name":"Bay 2.2","x":14,"y":0,"z":11,"w":12,"l":8,"h":6,"scu":576,"group":1,"source":"sccargo"},{"id":"bay-2-3","name":"Bay 2.3","x":28,"y":0,"z":11,"w":12,"l":8,"h":6,"scu":576,"group":1,"source":"sccargo"},{"id":"bay-2-4","name":"Bay 2.4","x":42,"y":0,"z":11,"w":12,"l":8,"h":6,"scu":576,"group":1,"source":"sccargo"}]},
  "MISC Reliant Kore": {"ship":"MISC Reliant Kore","baseScu":6,"totalScu":6,"loadableScu":6,"layout":"sccargo","grids":[{"id":"kore-1","name":"KORE 1","x":0,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo"},{"id":"kore-2","name":"KORE 2","x":2,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo"}]},
  "MISC Reliant Tana": {"ship":"MISC Reliant Tana","baseScu":1,"totalScu":1,"loadableScu":1,"layout":"sccargo","grids":[{"id":"tana","name":"TANA","x":0,"y":0,"z":0,"w":1,"l":1,"h":1,"scu":1,"group":0,"source":"sccargo"}]},
  "MISC Starfarer": {"ship":"MISC Starfarer","baseScu":291,"totalScu":291,"loadableScu":291,"layout":"sccargo","grids":[{"id":"center","name":"Center","x":5,"y":0,"z":0,"w":5,"l":7,"h":5,"scu":175,"group":0,"source":"sccargo"},{"id":"side-alcove-1","name":"Side Alcove 1","x":0,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo"},{"id":"side-1","name":"Side 1","x":0,"y":0,"z":2,"w":2,"l":5,"h":5,"scu":50,"group":1,"source":"sccargo"},{"id":"side-alcove-2","name":"Side Alcove 2","x":13,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":2,"source":"sccargo"},{"id":"side-2","name":"Side 2","x":13,"y":0,"z":2,"w":2,"l":5,"h":5,"scu":50,"group":2,"source":"sccargo"}]},
  "MISC Starfarer Gemini": {"ship":"MISC Starfarer Gemini","baseScu":291,"totalScu":291,"loadableScu":291,"layout":"sccargo","grids":[{"id":"center","name":"Center","x":5,"y":0,"z":0,"w":5,"l":7,"h":5,"scu":175,"group":0,"source":"sccargo"},{"id":"side-alcove-1","name":"Side Alcove 1","x":0,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":1,"source":"sccargo"},{"id":"side-1","name":"Side 1","x":0,"y":0,"z":2,"w":2,"l":5,"h":5,"scu":50,"group":1,"source":"sccargo"},{"id":"side-alcove-2","name":"Side Alcove 2","x":13,"y":0,"z":0,"w":2,"l":2,"h":2,"scu":8,"group":2,"source":"sccargo"},{"id":"side-2","name":"Side 2","x":13,"y":0,"z":2,"w":2,"l":5,"h":5,"scu":50,"group":2,"source":"sccargo"}]},
  "MISC Starlancer MAX": {"ship":"MISC Starlancer MAX","baseScu":224,"totalScu":224,"loadableScu":224,"layout":"datamine","grids":[{"id":"template-1","name":"Template 1","x":0,"y":0,"z":0,"w":2,"l":8,"h":3,"scu":48,"group":0,"source":"datamine"},{"id":"template-2","name":"Template 2","x":3,"y":0,"z":0,"w":2,"l":8,"h":3,"scu":48,"group":1,"source":"datamine"},{"id":"max-template-1","name":"Max Template 1","x":6,"y":0,"z":0,"w":2,"l":16,"h":2,"scu":64,"group":2,"source":"datamine"},{"id":"max-template-2","name":"Max Template 2","x":9,"y":0,"z":0,"w":2,"l":16,"h":2,"scu":64,"group":3,"source":"datamine"}]},
  "MISC Starlancer TAC": {"ship":"MISC Starlancer TAC","baseScu":96,"totalScu":96,"loadableScu":96,"layout":"datamine","grids":[{"id":"template-1","name":"Template 1","x":0,"y":0,"z":0,"w":2,"l":8,"h":3,"scu":48,"group":0,"source":"datamine"},{"id":"template-2","name":"Template 2","x":3,"y":0,"z":0,"w":2,"l":8,"h":3,"scu":48,"group":1,"source":"datamine"}]},
  "Origin 100i": {"ship":"Origin 100i","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Origin 125a": {"ship":"Origin 125a","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Origin 135c": {"ship":"Origin 135c","baseScu":6,"totalScu":6,"loadableScu":6,"layout":"sccargo","grids":[{"id":"hold-1","name":"Hold 1","x":0,"y":0,"z":0,"w":1,"l":4,"h":1,"scu":4,"group":0,"source":"sccargo"},{"id":"hold-2","name":"Hold 2","x":0,"y":0,"z":5,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "Origin 300i": {"ship":"Origin 300i","baseScu":8,"totalScu":8,"loadableScu":8,"layout":"sccargo","grids":[{"id":"front","name":"Front","x":0,"y":0,"z":0,"w":2,"l":4,"h":1,"scu":8,"group":0,"source":"sccargo"}]},
  "Origin 315p": {"ship":"Origin 315p","baseScu":12,"totalScu":12,"loadableScu":12,"layout":"sccargo","grids":[{"id":"rear","name":"Rear","x":0,"y":0,"z":0,"w":2,"l":2,"h":1,"scu":4,"group":0,"source":"sccargo"},{"id":"front","name":"Front","x":0,"y":0,"z":3,"w":2,"l":4,"h":1,"scu":8,"group":0,"source":"sccargo"}]},
  "Origin 325a": {"ship":"Origin 325a","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"sccargo","grids":[{"id":"rear","name":"Rear","x":0,"y":0,"z":0,"w":2,"l":2,"h":1,"scu":4,"group":0,"source":"sccargo"}]},
  "Origin 350r": {"ship":"Origin 350r","baseScu":4,"totalScu":4,"loadableScu":4,"layout":"sccargo","grids":[{"id":"rear","name":"Rear","x":0,"y":0,"z":0,"w":2,"l":2,"h":1,"scu":4,"group":0,"source":"sccargo"}]},
  "Origin 400i": {"ship":"Origin 400i","baseScu":42,"totalScu":42,"loadableScu":42,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":3,"l":7,"h":2,"scu":42,"group":0,"source":"sccargo"}]},
  "Origin 600i Explorer": {"ship":"Origin 600i Explorer","baseScu":44,"totalScu":44,"loadableScu":44,"layout":"sccargo","grids":[{"id":"bay-1-1","name":"Bay 1.1","x":0,"y":0,"z":0,"w":1,"l":4,"h":2,"scu":8,"group":0,"source":"sccargo"},{"id":"bay-1-2","name":"Bay 1.2","x":7,"y":0,"z":0,"w":1,"l":4,"h":2,"scu":8,"group":0,"source":"sccargo"},{"id":"bay-1-3","name":"Bay 1.3","x":2,"y":0,"z":4,"w":1,"l":1,"h":2,"scu":2,"group":0,"source":"sccargo"},{"id":"bay-1-4","name":"Bay 1.4","x":5,"y":0,"z":4,"w":1,"l":1,"h":2,"scu":2,"group":0,"source":"sccargo"},{"id":"bay-2-1","name":"Bay 2.1","x":0,"y":0,"z":10,"w":1,"l":2,"h":3,"scu":6,"group":1,"source":"sccargo"},{"id":"bay-2-2","name":"Bay 2.2","x":2,"y":0,"z":8,"w":4,"l":1,"h":3,"scu":12,"group":1,"source":"sccargo"},{"id":"bay-2-3","name":"Bay 2.3","x":7,"y":0,"z":10,"w":1,"l":2,"h":3,"scu":6,"group":1,"source":"sccargo"}]},
  "Origin 600i Touring": {"ship":"Origin 600i Touring","baseScu":20,"totalScu":20,"loadableScu":20,"layout":"datamine","grids":[{"id":"main-1","name":"Main 1","x":0,"y":0,"z":0,"w":4,"l":1,"h":2,"scu":8,"group":0,"source":"datamine"},{"id":"main-2","name":"Main 2","x":5,"y":0,"z":0,"w":4,"l":1,"h":2,"scu":8,"group":1,"source":"datamine"},{"id":"main-small-1","name":"Main Small 1","x":10,"y":0,"z":0,"w":1,"l":1,"h":2,"scu":2,"group":2,"source":"datamine"},{"id":"main-small-2","name":"Main Small 2","x":12,"y":0,"z":0,"w":1,"l":1,"h":2,"scu":2,"group":3,"source":"datamine"}]},
  "Origin 890 Jump": {"ship":"Origin 890 Jump","baseScu":388,"totalScu":388,"loadableScu":388,"layout":"sccargo","grids":[{"id":"rear","name":"Rear","x":2,"y":0,"z":0,"w":6,"l":12,"h":4,"scu":288,"group":0,"source":"sccargo"},{"id":"hangar-wide-1","name":"Hangar Wide 1","x":0,"y":0,"z":15,"w":3,"l":5,"h":2,"scu":30,"group":1,"source":"sccargo"},{"id":"hangar-wide-2","name":"Hangar Wide 2","x":7,"y":0,"z":15,"w":3,"l":5,"h":2,"scu":30,"group":1,"source":"sccargo"},{"id":"hangar-1","name":"Hangar 1","x":2,"y":0,"z":23,"w":1,"l":5,"h":2,"scu":10,"group":2,"source":"sccargo"},{"id":"hangar-2","name":"Hangar 2","x":7,"y":0,"z":23,"w":1,"l":5,"h":2,"scu":10,"group":2,"source":"sccargo"},{"id":"hangar-3","name":"Hangar 3","x":3,"y":0,"z":31,"w":1,"l":5,"h":2,"scu":10,"group":3,"source":"sccargo"},{"id":"hangar-4","name":"Hangar 4","x":6,"y":0,"z":31,"w":1,"l":5,"h":2,"scu":10,"group":3,"source":"sccargo"}]},
  "Origin M80": {"ship":"Origin M80","baseScu":2,"totalScu":2,"loadableScu":2,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":1,"l":2,"h":1,"scu":2,"group":0,"source":"sccargo"}]},
  "RSI Apollo Medivac": {"ship":"RSI Apollo Medivac","baseScu":32,"totalScu":32,"loadableScu":32,"layout":"sccargo","grids":[{"id":"rsi-apollo-cargo-inventory-main-1","name":"RSI Apollo Cargo Inventory Main 1","x":0,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo","maxSize":2},{"id":"rsi-apollo-cargo-inventory-main-2","name":"RSI Apollo Cargo Inventory Main 2","x":4,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo","maxSize":2}]},
  "RSI Apollo Triage": {"ship":"RSI Apollo Triage","baseScu":32,"totalScu":32,"loadableScu":32,"layout":"sccargo","grids":[{"id":"rsi-apollo-cargo-inventory-main-1","name":"RSI Apollo Cargo Inventory Main 1","x":0,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo","maxSize":2},{"id":"rsi-apollo-cargo-inventory-main-2","name":"RSI Apollo Cargo Inventory Main 2","x":4,"y":0,"z":0,"w":2,"l":4,"h":2,"scu":16,"group":0,"source":"sccargo","maxSize":2}]},
  "RSI Aurora Mk I CL": {"ship":"RSI Aurora Mk I CL","baseScu":6,"totalScu":6,"loadableScu":6,"layout":"sccargo","grids":[{"id":"rsi-aurora-cl-cargo-inventory-main","name":"RSI Aurora CL Cargo Inventory Main","x":0,"y":0,"z":0,"w":1,"l":6,"h":1,"scu":6,"group":0,"source":"sccargo"}]},
  "RSI Aurora Mk I ES": {"ship":"RSI Aurora Mk I ES","baseScu":3,"totalScu":3,"loadableScu":3,"layout":"sccargo","grids":[{"id":"rsi-aurora-es-cargo-inventory-main","name":"RSI Aurora ES Cargo Inventory Main","x":0,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo"}]},
  "RSI Aurora Mk I LN": {"ship":"RSI Aurora Mk I LN","baseScu":3,"totalScu":3,"loadableScu":3,"layout":"sccargo","grids":[{"id":"rsi-aurora-es-cargo-inventory-main","name":"RSI Aurora ES Cargo Inventory Main","x":0,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo"}]},
  "RSI Aurora Mk I LX": {"ship":"RSI Aurora Mk I LX","baseScu":3,"totalScu":3,"loadableScu":3,"layout":"sccargo","grids":[{"id":"rsi-aurora-es-cargo-inventory-main","name":"RSI Aurora ES Cargo Inventory Main","x":0,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo"}]},
  "RSI Aurora Mk I MR": {"ship":"RSI Aurora Mk I MR","baseScu":3,"totalScu":3,"loadableScu":3,"layout":"sccargo","grids":[{"id":"rsi-aurora-es-cargo-inventory-main","name":"RSI Aurora ES Cargo Inventory Main","x":0,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo"}]},
  "RSI Aurora Mk I SE": {"ship":"RSI Aurora Mk I SE","baseScu":6,"totalScu":6,"loadableScu":6,"layout":"sccargo","grids":[{"id":"rsi-aurora-cl-cargo-inventory-main","name":"RSI Aurora CL Cargo Inventory Main","x":0,"y":0,"z":0,"w":1,"l":6,"h":1,"scu":6,"group":0,"source":"sccargo"}]},
  "RSI Aurora Mk II": {"ship":"RSI Aurora Mk II","baseScu":2,"totalScu":8,"loadableScu":8,"layout":"sccargo","grids":[{"id":"rack-1","name":"Rack 1","x":1,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo","moduleId":"aurora-mkii-cargo"},{"id":"rack-2","name":"Rack 2","x":2,"y":0,"z":0,"w":1,"l":3,"h":1,"scu":3,"group":0,"source":"sccargo","moduleId":"aurora-mkii-cargo"},{"id":"side-1","name":"Side 1","x":0,"y":0,"z":6,"w":1,"l":1,"h":1,"scu":1,"group":1,"source":"sccargo"},{"id":"side-2","name":"Side 2","x":3,"y":0,"z":6,"w":1,"l":1,"h":1,"scu":1,"group":1,"source":"sccargo"}]},
  "RSI Constellation Andromeda": {"ship":"RSI Constellation Andromeda","baseScu":96,"totalScu":96,"loadableScu":96,"layout":"sccargo","grids":[{"id":"main","name":"Main","x":0,"y":0,"z":0,"w":4,"l":8,"h":3,"scu":96,"group":0,"source":"sccargo"}]},
  "RSI Constellation Aquila": {"ship":"RSI Constellation Aquila","baseScu":96,"totalScu":96,"loadableScu":96,"layout":"sccargo","grids":[{"id":"main","name":"Main","x":0,"y":0,"z":0,"w":4,"l":8,"h":3,"scu":96,"group":0,"source":"sccargo"}]},
  "RSI Constellation Phoenix": {"ship":"RSI Constellation Phoenix","baseScu":80,"totalScu":80,"loadableScu":80,"layout":"sccargo","grids":[{"id":"main","name":"Main","x":0,"y":0,"z":0,"w":5,"l":8,"h":2,"scu":80,"group":0,"source":"sccargo"}]},
  "RSI Constellation Phoenix Emerald": {"ship":"RSI Constellation Phoenix Emerald","baseScu":80,"totalScu":80,"loadableScu":80,"layout":"sccargo","grids":[{"id":"main","name":"Main","x":0,"y":0,"z":0,"w":5,"l":8,"h":2,"scu":80,"group":0,"source":"sccargo"}]},
  "RSI Constellation Taurus": {"ship":"RSI Constellation Taurus","baseScu":174,"totalScu":174,"loadableScu":174,"layout":"sccargo","grids":[{"id":"main","name":"Main","x":0,"y":0,"z":0,"w":4,"l":14,"h":3,"scu":168,"group":0,"source":"sccargo"},{"id":"tail","name":"Tail","x":1,"y":0,"z":17,"w":2,"l":3,"h":1,"scu":6,"group":1,"source":"sccargo","maxSize":2}]},
  "RSI Hermes": {"ship":"RSI Hermes","baseScu":288,"totalScu":288,"loadableScu":288,"layout":"datamine","grids":[{"id":"rsi-hermes-cargo-inventory-main-1","name":"RSI Hermes Cargo Inventory Main 1","x":0,"y":0,"z":0,"w":4,"l":18,"h":2,"scu":144,"group":0,"source":"datamine"},{"id":"rsi-hermes-cargo-inventory-main-2","name":"RSI Hermes Cargo Inventory Main 2","x":5,"y":0,"z":0,"w":4,"l":18,"h":2,"scu":144,"group":1,"source":"datamine"}]},
  "RSI Perseus": {"ship":"RSI Perseus","baseScu":96,"totalScu":96,"loadableScu":96,"layout":"sccargo","grids":[{"id":"hold","name":"Hold","x":0,"y":0,"z":0,"w":8,"l":6,"h":2,"scu":96,"group":0,"source":"sccargo"}]},
  "RSI Polaris": {"ship":"RSI Polaris","baseScu":576,"totalScu":576,"loadableScu":576,"layout":"sccargo","grids":[{"id":"main-1","name":"Main 1","x":0,"y":0,"z":0,"w":6,"l":12,"h":4,"scu":288,"group":0,"source":"sccargo"},{"id":"main-2","name":"Main 2","x":8,"y":0,"z":0,"w":6,"l":12,"h":4,"scu":288,"group":0,"source":"sccargo"}]},
  "RSI Salvation": {"ship":"RSI Salvation","baseScu":6,"totalScu":6,"loadableScu":6,"layout":"sccargo","grids":[{"id":"template","name":"Template","x":0,"y":0,"z":0,"w":2,"l":3,"h":1,"scu":6,"group":0,"source":"sccargo","maxSize":1}]},
  "RSI Zeus Mk II CL": {"ship":"RSI Zeus Mk II CL","baseScu":128,"totalScu":128,"loadableScu":128,"layout":"datamine","grids":[{"id":"cargo-main","name":"Cargo Main","x":0,"y":0,"z":0,"w":5,"l":8,"h":3,"scu":120,"group":0,"source":"datamine"},{"id":"cargo-left","name":"Cargo Left","x":6,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":1,"source":"datamine"},{"id":"cargo-right","name":"Cargo Right","x":9,"y":0,"z":0,"w":2,"l":1,"h":2,"scu":4,"group":2,"source":"datamine"}]},
  "RSI Zeus Mk II ES": {"ship":"RSI Zeus Mk II ES","baseScu":32,"totalScu":32,"loadableScu":32,"layout":"sccargo","grids":[{"id":"base-main","name":"Base Main","x":0,"y":0,"z":0,"w":4,"l":4,"h":2,"scu":32,"group":0,"source":"sccargo"}]}
}

// empty until roster sync, packer goes dense
type BayInfo = Partial<Pick<CargoGrid, 'faces' | 'name' | 'maxSize' | 'autoLoad' | 'group' | 'x' | 'y' | 'z' | 'w' | 'l' | 'h' | 'rot' | 'hidden' | 'moduleId'>>
let RAW: Record<string, ShipMarkup> = {}
let MARKUP: Record<string, Record<string, BayInfo>> = {}
let FRAMES: Record<string, NonNullable<ShipMarkup['frame']>> = {}
let OFF_GRIDS: Record<string, NonNullable<ShipMarkup['offGrid']>> = {}
let ANCHORED: Record<string, boolean> = {}
let SYNCED: ShipMarkup[] = []
// a crew member draws the leader's markup
let PINNED: { ship: string; markup: ShipMarkup | null } | null = null

export const OFF_GRID_DEFAULT = { w: 16, l: 10, h: 6 }

/** markup never changes mid-load */
export function setGridFaces(ships: ShipMarkup[], keep?: string): boolean {
  SYNCED = ships
  const raw: Record<string, ShipMarkup> = {}
  for (const s of ships) raw[s.ship] = s
  let held = false
  if (keep) {
    const k = canonShip(keep)
    if (JSON.stringify(RAW[k]) !== JSON.stringify(raw[k])) {
      held = true
      if (RAW[k]) raw[k] = RAW[k]
      else delete raw[k]
    }
  }
  if (PINNED?.markup) raw[PINNED.ship] = PINNED.markup
  else if (PINNED) delete raw[PINNED.ship]
  const map: Record<string, Record<string, BayInfo>> = {}
  const frames: Record<string, NonNullable<ShipMarkup['frame']>> = {}
  const offGrids: Record<string, NonNullable<ShipMarkup['offGrid']>> = {}
  const anchored: Record<string, boolean> = {}
  for (const s of Object.values(raw)) {
    const bays: Record<string, BayInfo> = {}
    for (const b of s.bays) bays[b.id] = { faces: b.faces, name: b.name, maxSize: b.maxSize, autoLoad: b.autoLoad, group: b.group, x: b.x, y: b.y, z: b.z, w: b.w, l: b.l, h: b.h, rot: b.rot, hidden: b.hidden, moduleId: b.moduleId }
    map[s.ship] = bays
    if (s.frame) frames[s.ship] = s.frame
    if (s.offGrid) offGrids[s.ship] = s.offGrid
    if (s.anchored) anchored[s.ship] = true
  }
  RAW = raw
  MARKUP = map
  FRAMES = frames
  OFF_GRIDS = offGrids
  ANCHORED = anchored
  return held
}

/** null unpins */
export function pinShipMarkup(pin: { ship: string; markup: ShipMarkup | null } | null): boolean {
  if (JSON.stringify(pin) === JSON.stringify(PINNED)) return false
  PINNED = pin
  setGridFaces(SYNCED)
  return true
}

export function shipMarkup(ship: string): { ship: string; markup: ShipMarkup | null } {
  const key = canonShip(ship)
  return { ship: key, markup: RAW[key] ?? null }
}

// 4.10.2 renamed the Connies "Mk IV"
function canonShip(ship: string): string {
  if (CARGO_GRIDS[ship] || MARKUP[ship]) return ship
  const bare = ship.replace(/ Mk I?V /, ' ')
  return CARGO_GRIDS[bare] || MARKUP[bare] ? bare : ship
}

export function shipFrame(ship: string): NonNullable<ShipMarkup['frame']> | undefined {
  return FRAMES[canonShip(ship)]
}

/** bays authored around world 0 */
export function shipAnchored(ship: string): boolean {
  return !!ANCHORED[canonShip(ship)]
}

export function offGridFor(ship: string): { w: number; l: number; h: number; x?: number; y?: number; z?: number } | null {
  const o = OFF_GRIDS[canonShip(ship)]
  if (o && !o.on) return null
  return {
    w: o?.w ?? OFF_GRID_DEFAULT.w,
    l: o?.l ?? OFF_GRID_DEFAULT.l,
    h: o?.h ?? OFF_GRID_DEFAULT.h,
    x: o?.x, y: o?.y, z: o?.z
  }
}

/** without it the packer goes dense */
export function hasGridMarkup(ship: string): boolean {
  const key = canonShip(ship)
  if (FRAMES[key]) return true
  const bays = MARKUP[key]
  return !!bays && Object.values(bays).some((b) => b.faces && Object.keys(b.faces).length > 0)
}

const DIR_TO_EXIT: Record<BayDir, { axis: 'x' | 'z'; dir: -1 | 1 }> = {
  'x+': { axis: 'x', dir: 1 },
  'x-': { axis: 'x', dir: -1 },
  'z+': { axis: 'z', dir: 1 },
  'z-': { axis: 'z', dir: -1 },
  'y+': { axis: 'z', dir: -1 }, // roof isn't a peel direction
  'y-': { axis: 'z', dir: -1 }
}

// can't peel through what cargo rests on
function deriveExit(faces?: Partial<Record<BayDir, BayFaceKind>>): CargoGrid['exit'] {
  if (!faces) return undefined
  const floorAx = deriveFloor(faces)?.[0]
  const horiz: BayDir[] = ['x+', 'x-', 'z+', 'z-']
  const pick = (kind: BayFaceKind): BayDir | undefined =>
    horiz.find((d) => faces[d] === kind && d[0] !== floorAx) ?? horiz.find((d) => faces[d] === kind)
  const exit = pick('exit')
  if (exit) return DIR_TO_EXIT[exit]
  const aisle = pick('aisle')
  return aisle ? DIR_TO_EXIT[aisle] : undefined
}

function deriveFloor(faces?: Partial<Record<BayDir, BayFaceKind>>): BayDir | undefined {
  if (!faces) return undefined
  return (Object.keys(faces) as BayDir[]).find((d) => faces[d] === 'floor')
}

export const bayLabel = (id: string): string => id.replace(/-/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase())

const fitted = (moduleId: string | undefined, installed?: string[]): boolean =>
  !moduleId || !installed || installed.includes(moduleId)

// new ships and bays need no release
function baysFromMarkup(bays: [string, BayInfo][], installed?: string[]): CargoGrid[] {
  const out: CargoGrid[] = []
  for (const [id, m] of bays) {
    // unsized, nothing to pack into
    if (m.hidden || m.w === undefined || m.l === undefined || m.h === undefined) continue
    if (!fitted(m.moduleId, installed)) continue
    out.push({
      id,
      name: m.name ?? bayLabel(id),
      x: m.x ?? 0,
      y: m.y ?? 0,
      z: m.z ?? 0,
      w: m.w,
      l: m.l,
      h: m.h,
      scu: m.w * m.l * m.h,
      ...(m.maxSize !== undefined ? { maxSize: m.maxSize } : {}),
      ...(m.autoLoad !== undefined ? { autoLoad: m.autoLoad } : {}),
      ...(m.group !== undefined ? { group: m.group } : {}),
      ...(m.rot !== undefined ? { rot: m.rot } : {}),
      ...(m.moduleId !== undefined ? { moduleId: m.moduleId } : {}),
      faces: m.faces,
      exit: deriveExit(m.faces),
      ...(deriveFloor(m.faces) ? { floor: deriveFloor(m.faces) } : {}),
      source: 'override'
    })
  }
  return out
}

export function gridsFor(ship: string, installed?: string[]): CargoGrid[] {
  const key = canonShip(ship)
  const bays = MARKUP[key]
  const rec = CARGO_GRIDS[key]
  if (!rec) return bays ? baysFromMarkup(Object.entries(bays), installed) : []
  const known = new Set(rec.grids.map((g) => g.id))
  const extra = bays ? baysFromMarkup(Object.entries(bays).filter(([id]) => !known.has(id)), installed) : []
  return rec.grids
    .filter((g) => fitted(bays?.[g.id]?.moduleId ?? g.moduleId, installed))
    .filter((g) => !bays?.[g.id]?.hidden)
    .map((g) => {
      const m = bays && bays[g.id]
      if (!m) return g
      return {
        ...g,
        ...(m.x !== undefined ? { x: m.x } : {}),
        ...(m.y !== undefined ? { y: m.y } : {}),
        ...(m.z !== undefined ? { z: m.z } : {}),
        ...(m.w !== undefined ? { w: m.w } : {}),
        ...(m.l !== undefined ? { l: m.l } : {}),
        ...(m.h !== undefined ? { h: m.h } : {}),
        ...(m.maxSize !== undefined ? { maxSize: m.maxSize } : {}),
        ...(m.autoLoad !== undefined ? { autoLoad: m.autoLoad } : {}),
        ...(m.group !== undefined ? { group: m.group } : {}),
        ...(m.rot !== undefined ? { rot: m.rot } : {}),
        ...(m.moduleId !== undefined ? { moduleId: m.moduleId } : {}),
        faces: m.faces,
        exit: deriveExit(m.faces),
        ...(deriveFloor(m.faces) ? { floor: deriveFloor(m.faces) } : {})
      }
    })
    .concat(extra)
}

export function loadableGrids(ship: string, installed?: string[]): CargoGrid[] {
  return gridsFor(ship, installed).filter((g) => g.autoLoad !== false)
}

// Ironclad: ~2160, not the 2200 nominal
export function gridCapacity(ship: string, installed?: string[]): number {
  return loadableGrids(ship, installed).reduce((a, g) => a + g.w * g.l * g.h, 0)
}
