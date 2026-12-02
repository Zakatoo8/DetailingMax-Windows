import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { invoke } from '../../lib/track'

export interface SupplierLine {
  name: string
  quantity: number
  cost: number | null
}

export function supplierAmount(value: number | null) {
  return value !== null && Number.isSafeInteger(value) ? formatMoney(value) : ru.supplierBatches.unknown
}

export function supplierSum<T extends SupplierLine>(items: readonly T[], price: (item: T) => number | null) {
  let total = 0
  for (const item of items) {
    const unit = price(item)
    if (unit === null) return null
    const line = unit * item.quantity
    total += line
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(total)) return null
  }
  return total
}

export function supplierRequest(items: readonly SupplierLine[], date: Date) {
  const text = ru.supplierCart
  return [
    text.requestTitle,
    text.requestDate(date.toLocaleDateString('ru-RU')),
    text.requestContents,
    ...items.map((item, index) => {
      const name = item.name.replace(/[\r\n]+/g, ' ').trim()
      return `${index + 1}. ${name} — ${item.quantity} ${text.unit} × ${supplierAmount(item.cost)} = ${supplierAmount(item.cost === null ? null : item.cost * item.quantity)}`
    }),
    text.requestCount(items.length, items.reduce((sum, item) => sum + item.quantity, 0)),
    text.requestTotal(supplierAmount(supplierSum(items, item => item.cost))),
  ].join('\n')
}

let legacyImport: Promise<void> | undefined

export function importLegacyCart() {
  legacyImport ??= (async () => {
    let stored: unknown
    try { stored = JSON.parse(localStorage.getItem('supplier-cart') ?? 'null') }
    catch { return }
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return
    const lines = Object.entries(stored)
      .filter(([id, quantity]) => /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0
        && Number.isInteger(quantity) && quantity > 0 && quantity <= 10000)
      .map(([id, quantity]) => ({ id: Number(id), quantity: Number(quantity) }))
    for (let offset=0;offset<lines.length;offset+=1000) {
      await invoke('save_supplier_cart', { lines: lines.slice(offset,offset+1000), ignoreMissing: true })
    }
    localStorage.removeItem('supplier-cart')
  })().catch(error => {
    legacyImport = undefined
    throw error
  })
  return legacyImport
}

let pendingChanges = Promise.resolve()

export function adjustSupplierCart(productId: number, delta: number) {
  const result = pendingChanges.then(async () => {
    await importLegacyCart()
    return invoke<number>('adjust_supplier_cart', { productId, delta })
  })
  pendingChanges = result.then(() => {}, () => {})
  return result
}

export function waitForSupplierCart() {
  return pendingChanges
}
