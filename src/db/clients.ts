import { invoke } from '@tauri-apps/api/core'
import { normalizePhone } from '../lib/phone'
import type { Client } from './records'

export const clients = {
  update: (id:number,name:string,phone:string,notes:string) => invoke<void>('update_client',{id,name,phone,notes}),
  remove: (id:number) => invoke<void>('delete_client',{id}),
  list: () => invoke<Client[]>('list_clients'),
  findByPhone: (phone: string) => invoke<Client | null>('find_client_by_phone', { phone: normalizePhone(phone) }),
}
