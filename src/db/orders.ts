import { invoke } from '@tauri-apps/api/core'
import type { Order } from './records'

export const orders = {
  list: () => invoke<Order[]>('list_orders'),
  get: (id: number) => invoke<Order | null>('get_order', { id }),
}
