import { describe, expect, it } from 'vitest'
import { catalogSelection, orderBreakdown, orderFields, orderTotal, type Line } from './order-draft'

const valid = {
  name: ' Филиппов Роман ', phone: '+7 (905) 030-65-52', brandId: 'lada',
  modelId: 'lada/2114', generationId: 'lada/2114/I-2001', plate: 'Н 016 КМ 164',
}
const line: Line = {
  source: 'service', id: 1, name: 'Полировка', defaultPrice: 1_200_000,
  quantity: 1, priceText: '12000', completed: false,
}

describe('order breakdown', () => {
  it.each([[0, 'позиций'], [1, 'позиция'], [2, 'позиции'], [5, 'позиций'], [11, 'позиций'], [21, 'позиция'], [24, 'позиции'], [30, 'позиций']])(
    'declines the label for %i positions', (count, label) => {
      expect(orderBreakdown(Array.from({ length: count }, () => line)).positionLabel).toBe(label)
    },
  )

  it('totals services and goods in kopecks, including custom lines', () => {
    expect(orderBreakdown([
      line,
      { ...line, source: 'custom', priceText: '5,10', quantity: 2 },
      { ...line, source: 'stock', priceText: '25,50', quantity: 3 },
      { ...line, source: 'special', priceText: '10' },
    ])).toEqual({ count: 4, positionLabel: 'позиции', services: 1_201_020, products: 7650 + 1000 })
    expect(orderBreakdown([])).toMatchObject({ count: 0, services: 0, products: 0 })
    expect(orderBreakdown([{ ...line, priceText: '' }])).toMatchObject({ services: null, products: 0 })
  })
})

describe('new order draft', () => {
  it('accepts only complete valid fields and trims the name', () => {
    expect(orderFields.parse(valid).name).toBe('Филиппов Роман')
    expect(orderFields.safeParse({ ...valid, name: ' ' }).success).toBe(false)
    expect(orderFields.safeParse({ ...valid, name: 'а'.repeat(81) }).success).toBe(false)
    expect(orderFields.safeParse({ ...valid, phone: '905' }).success).toBe(false)
    expect(orderFields.safeParse({ ...valid, plate: 'А000ББ77' }).success).toBe(false)
    expect(orderFields.safeParse({ ...valid, generationId: '' }).success).toBe(false)
  })

  it('resets descendants when a brand or model changes', () => {
    expect(catalogSelection('brandId', 'toyota')).toEqual({ brandId: 'toyota', modelId: '', generationId: '' })
    expect(catalogSelection('modelId', 'lada/vesta')).toEqual({ modelId: 'lada/vesta', generationId: '' })
    expect(catalogSelection('generationId', valid.generationId)).toEqual({ generationId: valid.generationId })
  })

  it('uses quantity and the actual line price in kopecks', () => {
    expect(orderTotal([line, { ...line, quantity: 3, priceText: '60 000,50' }])).toBe(19_200_150)
    expect(orderTotal([{ ...line, priceText: '-1' }])).toBeNull()
    expect(orderTotal([{ ...line, priceText: '12,345' }])).toBeNull()
    expect(orderTotal([{ ...line, quantity: Number.MAX_SAFE_INTEGER }])).toBeNull()
  })
})
