import { invoke } from '@tauri-apps/api/core'
import { normalizePlate } from '../lib/plate'
import type { CatalogEntry, Vehicle } from './records'

export const vehicles = {
  list: () => invoke<Vehicle[]>('list_vehicles'),
  findByPlate: (plate: string) => invoke<Vehicle | null>('find_vehicle_by_plate', { plate: normalizePlate(plate) }),
  catalogChildren: (parentId: string | null) => invoke<CatalogEntry[]>('list_vehicle_catalog_children', { parentId }),
}
