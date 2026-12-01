import { invoke } from '../lib/track'
import type { Product, Service } from './records'

type StockDraft = Omit<Product, 'id' | 'archived'> & { id?: number }
type ServiceDraft = Omit<Service, 'id' | 'archived'> & { id?: number }
export type PurchaseStatus = 'needed' | 'ordered' | 'received'
export interface Purchase {
  id: number
  orderId: number
  name: string
  quantity: number
  status: PurchaseStatus
  managedByBatch: boolean
  archived: boolean
}
export interface ImportProfile {
  sheet: string
  header: number
  mapping: Record<'name' | 'sku' | 'price' | 'availability' | 'category', number | null>
}
interface Preview { sheets: string[]; profile: ImportProfile; headers: string[]; rows: string[][]; date: string }
export interface ImportReport { added: number; updated: number; removed: number; skipped: string[] }

export const inventory = {
  saveStock: (draft: StockDraft) => invoke<void>('save_stock_product', { draft }),
  adjust: (id: number, delta: number) => invoke<void>('adjust_stock', { id, delta }),
  deleteStock: (id: number) => invoke<void>('delete_stock_product', { id }),
  saveService: (draft: ServiceDraft) => invoke<void>('save_service', { draft }),
  archiveService: (id: number) => invoke<void>('archive_service', { id }),
  purchases: () => invoke<Purchase[]>('list_purchases'),
  purchaseStatus: (id: number, status: PurchaseStatus) => invoke<void>('set_purchase_status', { id, status }),
  preview: (filename: string, bytes: number[], modifiedMs: number, sheet?: string, header?: number) =>
    invoke<Preview>('preview_price_list', { filename, bytes, modifiedMs, sheet: sheet ?? null, header: header ?? null }),
  import: (filename: string, bytes: number[], profile: ImportProfile, draft: {date: string; expectedCurrent: number | null; allowOlder: boolean}) =>
    invoke<ImportReport>('import_price_list', { filename, bytes, profile, draft }),
}
