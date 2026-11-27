import { z } from 'zod'
import { isValidPhone } from '../../lib/phone'
import { isValidPlate } from '../../lib/plate'
import { parseMoney } from '../../lib/money'
import { ru } from '../../i18n/ru'

const copy = ru.newOrder

export const orderFields = z.object({
  name: z.string().trim().refine(name => name.length > 0 && [...name].length <= 80, copy.invalidName),
  phone: z.string().refine(isValidPhone, copy.invalidPhone),
  brandId: z.string().min(1, copy.selectFromList),
  modelId: z.string().min(1, copy.selectFromList),
  generationId: z.string().min(1, copy.selectFromList),
  plate: z.string().refine(isValidPlate, copy.invalidPlate),
})

export type OrderFields = z.infer<typeof orderFields>
export type Source = 'service' | 'stock' | 'special'
export type Choice = {
  source: Source
  id: number
  name: string
  defaultPrice: number
  stock?: number
}
export type Line = Choice & { quantity: number; priceText: string; completed: boolean }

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

export function editablePrice(kopecks: number) {
  const amount = BigInt(kopecks)
  const rest = amount % 100n
  return (amount / 100n).toString() + (rest ? ',' + rest.toString().padStart(2, '0') : '')
}
