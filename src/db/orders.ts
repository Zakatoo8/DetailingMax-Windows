import { invoke } from '../lib/track'
import type { PurchaseStatus } from './inventory'
import type { Order } from './records'

export interface CreateOrderInput {
  name: string
  phone: string
  plate: string
  generationId: string
  draftKey?: string
  clientNote?: string
  vehicleNote?: string
  orderNote?: string
  items: Array<{ source: 'service' | 'stock' | 'special' | 'custom'; id: number; name?: string; quantity: number; price: number; completed: boolean }>
}

export interface OrderSummary extends Pick<Order, 'id' | 'status' | 'receivedAt' | 'statusChangedAt' | 'note'> {
  clientId: number
  vehicleId: number
  name: string
  phone: string
  plate: string
  brand: string
  model: string
  generation: string
  yearFrom: number | null
  yearTo: number | null
  total: number
  legacyPriceAdjustment?: number
}
type DraftItem = CreateOrderInput['items'][number]
export interface OrderChanges {
  id: number
  actor: string
  changedAt: string
  kind: 'status' | 'price' | 'identity'
  previousValue: string | null
  newValue: string | null
}
interface Details {
  revision: number
  items: Array<Omit<DraftItem, 'id'> & { id: number; sourceId: number; name: string; defaultPrice: number; stock: number | null; purchaseStatus: PurchaseStatus | null }>
  changes: OrderChanges[]
}
interface Edit {
  revision: number
  vehicle_id?: number
  id: number
  note: string
  status: OrderSummary['status']
  items: Array<DraftItem & { itemId?: number; purchaseStatus?: PurchaseStatus }>
}
export const orders = {
  changeStatus: (id: number, expected: Order['status'], next: Order['status']) => invoke<void>('change_order_status', { id, expected, next }),
  remove: (id: number) => invoke<void>('delete_order', { id }),
  summaries: () => invoke<OrderSummary[]>('list_order_summaries'),
  details: (id: number) => invoke<Details>('read_order_details', { id }),
  update: (edit: Edit) => invoke<void>('update_order', { edit }),
  create: (input: CreateOrderInput) => invoke<number>('create_order', { input }),
  list: () => invoke<Order[]>('list_orders'),
  get: (id: number) => invoke<Order | null>('get_order', { id }),
}
