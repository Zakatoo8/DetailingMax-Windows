import { invoke } from '@tauri-apps/api/core'
import type { Service } from './records'

export const services = {
  list: () => invoke<Service[]>('list_services'),
}
