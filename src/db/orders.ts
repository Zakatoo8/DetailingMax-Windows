import { invoke } from '@tauri-apps/api/core'
import type { Order } from './records'

export interface CreateOrderInput {
  name: string
  phone: string
  plate: string
  generationId: string
  items: Array<{ source: 'service' | 'stock' | 'special'; id: number; quantity: number; price: number; completed: boolean }>
}

export const orders = {
  create: (input: CreateOrderInput) => invoke<number>('create_order', { input }),
  list: () => invoke<Order[]>('list_orders'),
  get: (id: number) => invoke<Order | null>('get_order', { id }),
}
