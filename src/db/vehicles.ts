import { invoke } from '../lib/track'
import { normalizePlate } from '../lib/plate'
import type { CatalogEntry, Vehicle } from './records'

export const vehicles = {
  save: (draft:{id?:number;clientId:number;generationId:string;plate?:string;notes:string}) =>
    invoke<number>('save_vehicle',{draft:{...draft,plate:draft.plate === undefined ? undefined : normalizePlate(draft.plate)}}),
  dispose: (id:number) => invoke<'archived'|'deleted'>('dispose_vehicle',{id}),
  restore: (id:number) => invoke<void>('restore_vehicle',{id}),
  list: () => invoke<Vehicle[]>('list_vehicles'),
  findByPlate: (plate: string) => invoke<Vehicle | null>('find_vehicle_by_plate', { plate: normalizePlate(plate) }),
  catalogChildren: (parentId: string | null) => invoke<CatalogEntry[]>('list_vehicle_catalog_children', { parentId }),
}
