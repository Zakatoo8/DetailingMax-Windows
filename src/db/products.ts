import { invoke } from '@tauri-apps/api/core'
import type { Product, SpecialOrderProduct } from './records'

export const products = {
  list: () => invoke<Product[]>('list_products'),
  listSpecialOrders: () => invoke<SpecialOrderProduct[]>('list_special_order_products'),
}
