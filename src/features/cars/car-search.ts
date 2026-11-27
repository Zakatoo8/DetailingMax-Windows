import { catalogKeys } from '../../lib/catalog'
import type { OrderSummary } from '../../db/orders'

export type StatusFilter = 'all' | OrderSummary['status']

export function filterOrders(entries: readonly OrderSummary[], status: StatusFilter, query: string) {
  const keys = catalogKeys(query)
  const digits = query.replace(/[^0-9]/g, '')
  const plateChars = 'АВЕКМНОРСТУХ'
  const latinPlate = 'ABEKMHOPCTYX'
  const plateQuery = query.toUpperCase().replace(/\s/g, '').replace(/[ABEKMHOPCTYX]/g, letter => plateChars[latinPlate.indexOf(letter)])
  const wordSearch = keys.length > 0
  return entries.filter(entry => {
    if (status !== 'all' && entry.status !== status) return false
    if (!wordSearch) return true
    const fields = catalogKeys([entry.plate, entry.brand, entry.model, entry.name].join(' '))
    return (!!plateQuery && entry.plate.includes(plateQuery)) || keys.some(key => fields.some(field => field.includes(key)))
      || (!!digits && /^[+0-9()\s-]+$/.test(query) && entry.phone.includes(digits))
  })
}
