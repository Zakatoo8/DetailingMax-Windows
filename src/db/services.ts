import { invoke } from '../lib/track'
import type { Service } from './records'

export const services = {
  list: () => invoke<Service[]>('list_services'),
}
