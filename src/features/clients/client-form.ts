import { z } from 'zod'
import { isValidPhone } from '../../lib/phone'
import { isValidPlate } from '../../lib/plate'
import { ru } from '../../i18n/ru'

const notes = z.string().max(4000, ru.clientsScreen.notesTooLong)

export const clientFields = z.object({
  name: z.string().trim().min(1, ru.newOrder.requiredName).max(80, ru.newOrder.invalidName),
  phone: z.string().refine(isValidPhone, ru.newOrder.invalidPhone),
  notes,
})

export type ClientFields = z.infer<typeof clientFields>

export const vehicleFields = z.object({
  brandId: z.string().min(1, ru.newOrder.requiredBrand),
  modelId: z.string().min(1, ru.newOrder.requiredModel),
  generationId: z.string().min(1, ru.newOrder.requiredGeneration),
  plate: z.string().refine(isValidPlate, ru.newOrder.invalidPlate),
  notes,
})

export type VehicleFields = z.infer<typeof vehicleFields>

export function vehicleFieldsForEdit(originalPlate: string | undefined) {
  return vehicleFields.extend({
    plate: z.string().refine(value => value === originalPlate || isValidPlate(value), ru.newOrder.invalidPlate),
  })
}
