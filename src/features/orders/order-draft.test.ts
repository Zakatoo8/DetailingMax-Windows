import { describe, expect, it } from 'vitest'
import { catalogSelection, editablePrice, orderFields, orderTotal, type Line } from './order-draft'

const valid = {
  name: ' Филиппов Роман ', phone: '+7 (905) 030-65-52', brandId: 'lada',
  modelId: 'lada/2114', generationId: 'lada/2114/I-2001', plate: 'Н 016 КМ 164',
}
const line: Line = {
  source: 'service', id: 1, name: 'Полировка', defaultPrice: 1_200_000,
  quantity: 1, priceText: '12000', completed: false,
}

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
    expect(editablePrice(120050)).toBe('1200,50')
    expect(orderTotal([line, { ...line, quantity: 3, priceText: '60 000,50' }])).toBe(19_200_150)
    expect(orderTotal([{ ...line, priceText: '-1' }])).toBeNull()
    expect(orderTotal([{ ...line, priceText: '12,345' }])).toBeNull()
    expect(orderTotal([{ ...line, quantity: Number.MAX_SAFE_INTEGER }])).toBeNull()
  })
})
