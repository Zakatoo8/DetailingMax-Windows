import { useEffect, useState } from 'react'
import { vehicles } from '../../db/vehicles'
import { products } from '../../db/products'
import { services } from '../../db/services'
import { formatGeneration } from '../../lib/catalog'
import { ru } from '../../i18n/ru'
import type { PickerOption } from './CatalogPicker'
import type { Choice } from './order-draft'

export function useCatalogOptions(parentId: string | null | undefined) {
  const [state, setState] = useState<{ parentId: string | null; options: PickerOption[]; error: boolean }>()
  useEffect(() => {
    if (parentId === undefined) return
    let active = true
    vehicles.catalogChildren(parentId).then(entries => {
      if (!active) return
      setState({ parentId, error: false, options: entries.map(entry => ({
        id: entry.id,
        aliases: entry.aliases,
        name: entry.kind === 'generation' && entry.yearFrom !== null
          ? formatGeneration({ name: entry.name, yearFrom: entry.yearFrom, yearTo: entry.yearTo }) : entry.name,
      })) })
    }, () => {
      if (active) setState({ parentId, options: [], error: true })
    })
    return () => { active = false }
  }, [parentId])
  return state?.parentId === parentId ? state : undefined
}

export function useOrderChoices() {
  const [choices, setChoices] = useState<Choice[]>([])
  const [catalogError, setCatalogError] = useState(false)
  const [loadingChoices, setLoadingChoices] = useState(true)
  useEffect(() => {
    let active = true
    Promise.all([services.list(), products.list(), products.listSpecialOrders()]).then(([services, stock, special]) => {
      if (!active) return
      setChoices([
        ...services.map(item => ({ source: 'service' as const, id: item.id, name: item.name, defaultPrice: item.defaultPrice })),
        ...stock.map(item => ({ source: 'stock' as const, id: item.id, name: item.name, defaultPrice: item.salePrice, stock: item.stock })),
        ...special.map(item => ({ source: 'special' as const, id: item.id, name: item.name, defaultPrice: item.price })),
      ])
      setLoadingChoices(false)
    }, () => {
      if (active) {
        setCatalogError(true)
        setLoadingChoices(false)
      }
    })
    return () => { active = false }
  }, [])
  return { choices, loadingChoices, catalogError }
}

export function choiceDetail(source: Choice['source']) {
  return source === 'stock' ? ru.newOrder.stock : source === 'special' ? ru.statuses[3] : undefined
}
