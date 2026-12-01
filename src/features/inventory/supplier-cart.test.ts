import { expect, it } from 'vitest'
import { supplierRequest, supplierSum } from './supplier-cart'

it('formats the supplier request with wholesale unit prices and a per-line total', () => {
  const items = [
    { name: 'Плёнка', quantity: 1, cost: 4900000 },
    { name: 'Шумоизоляция', quantity: 3, cost: 58000 },
  ]
  expect(supplierRequest(items, new Date(2026, 11, 1, 12))).toBe([
    '#ЗАЯВКА',
    '📅 Дата заявки: 01.12.2026',
    'Состав заказа:',
    '1. Плёнка — 1 шт. × 49 000 ₽ = 49 000 ₽',
    '2. Шумоизоляция — 3 шт. × 580 ₽ = 1 740 ₽',
    '📊 Всего позиций: 2 (4 шт.)',
    '💰 Итого: 50 740 ₽',
  ].join('\n'))
})

it('leaves the total unknown when a quote is missing or the amount overflows', () => {
  expect(supplierSum([{ name: 'Плёнка', quantity: 1, cost: null }], line=>line.cost)).toBeNull()
  expect(supplierSum([{ name: 'Плёнка', quantity: 3, cost: Number.MAX_SAFE_INTEGER }], line=>line.cost)).toBeNull()
})
