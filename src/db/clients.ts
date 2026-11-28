import { invoke } from '../lib/track'
import { normalizePhone } from '../lib/phone'
import type { Client } from './records'

export const clients = {
  save: (draft:{id?:number;name:string;phone:string;notes:string}) => invoke<number>('save_client',{draft:{...draft,phone:normalizePhone(draft.phone)}}),
  dispose: (id:number) => invoke<'archived'|'deleted'>('dispose_client',{id}),
  restore: (id:number) => invoke<void>('restore_client',{id}),
  list: () => invoke<Client[]>('list_clients'),
  findByPhone: (phone: string) => invoke<Client | null>('find_client_by_phone', { phone: normalizePhone(phone) }),
}
