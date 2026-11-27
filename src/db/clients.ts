import { invoke } from '@tauri-apps/api/core'
import { normalizePhone } from '../lib/phone'
import type { Client } from './records'

export const clients = {
  list: () => invoke<Client[]>('list_clients'),
  findByPhone: (phone: string) => invoke<Client | null>('find_client_by_phone', { phone: normalizePhone(phone) }),
}
