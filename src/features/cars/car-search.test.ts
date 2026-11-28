import { expect, it } from 'vitest'
import { filterOrders } from './car-search'
import type { OrderSummary } from '../../db/orders'

const order: OrderSummary = {
  id: 1, clientId: 1, vehicleId: 1, name: 'Филиппов Роман', phone: '+79050306552', plate: 'Н016КМ164',
  brand: 'LADA', model: '2114', generation: 'I', yearFrom: 2001, yearTo: 2013,
  status: 'in_progress', receivedAt: '', statusChangedAt: '', note: '', total: 1200000,
}

it('filters by status', () => {
  expect(filterOrders([order, { ...order, id: 2, status: 'ready' }], 'ready', '').map(x => x.id)).toEqual([2])
})
it.each(['фИЛИППОВ', 'abkbggjd', '030-65', 'LADA 2114', 'h016km', '016 км'])('finds a car by %s', query => {
  expect(filterOrders([order], 'all', query)).toEqual([order])
})
it('rejects unrelated queries', () => {
  expect(filterOrders([order], 'all', 'Camry')).toEqual([])
})
