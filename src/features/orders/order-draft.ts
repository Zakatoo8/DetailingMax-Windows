import { z } from 'zod'
import { isValidPhone } from '../../lib/phone'
import { isValidPlate } from '../../lib/plate'
import { parseMoney } from '../../lib/money'
import { ru } from '../../i18n/ru'

const copy = ru.newOrder
export const noteLimit = 4000
const noteText = z.string().max(noteLimit)
const scopedNote = z.object({ key: z.string(), text: noteText })
export const orderNotes = z.object({
  clientNote: scopedNote.optional(),
  vehicleNote: scopedNote.optional(),
  orderNote: noteText.optional(),
})

export const orderFields = z.object({
  name: z.string().trim().min(1, copy.requiredName).refine(name => [...name].length <= 80, copy.invalidName),
  phone: z.string().refine(isValidPhone, copy.invalidPhone),
  brandId: z.string().min(1, copy.requiredBrand),
  modelId: z.string().min(1, copy.requiredModel),
  generationId: z.string().min(1, copy.requiredGeneration),
  plate: z.string().refine(isValidPlate, copy.invalidPlate),
}).extend(orderNotes.shape)

export type OrderFields = z.infer<typeof orderFields>
export type Source = 'service' | 'stock' | 'special' | 'custom'
export type Choice = {
  source: Source
  id: number
  name: string
  defaultPrice: number | null
  stock?: number
}
export type Line = Choice & { quantity: number; priceText: string; completed: boolean; originalName?: string }

export function catalogSelection(field: 'brandId' | 'modelId' | 'generationId', value: string) {
  switch (field) {
    case 'brandId': return { brandId: value, modelId: '', generationId: '' }
    case 'modelId': return { modelId: value, generationId: '' }
    case 'generationId': return { generationId: value }
  }
}

export function orderTotal(items: readonly Line[]): number | null {
  let total = 0
  for (const line of items) {
    const price = parseMoney(line.priceText)
    if (price === null || price < 0 || !Number.isSafeInteger(line.quantity) || line.quantity < 1) return null
    total += price * line.quantity
    if (!Number.isSafeInteger(total)) return null
  }
  return total
}

const positionPlural = new Intl.PluralRules('ru')

export function orderBreakdown(items: readonly Line[]) {
  const count = items.length
  const form = positionPlural.select(count)
  return {
    count,
    positionLabel: form === 'one' ? 'позиция' : form === 'few' ? 'позиции' : 'позиций',
    services: orderTotal(items.filter(line => line.source === 'service' || line.source === 'custom')),
    products: orderTotal(items.filter(line => line.source === 'stock' || line.source === 'special')),
  }
}
