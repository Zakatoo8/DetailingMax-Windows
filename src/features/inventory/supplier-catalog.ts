import type { SpecialOrderProduct } from '../../db/records'
import { catalogKeys } from '../../lib/catalog'

export function splitHeading(title: string) {
  if (title.length <= 40) return { label: title, description: '' }
  const period = title.indexOf('.')
  if (period > 0) {
    const start = title.slice(0, period)
    const label = start.includes('(') && !start.includes(')') ? start + ')' : start
    return { label, description: title.slice(period + 1).trim() }
  }
  const parenthesis = title.indexOf('(')
  return parenthesis > 0
    ? { label: title.slice(0, parenthesis).trim(), description: title.slice(parenthesis + 1).replace(/\)$/, '') }
    : { label: title, description: '' }
}

export function supplierFilter(query: string) {
  const terms = query.trim().split(/\s+/).map(catalogKeys).filter(keys => keys.length > 0)
    .map(keys => keys.map(key => key === 'магнитола' ? 'магнитол' : key))
  if (!terms.length) return () => true
  return (item: SpecialOrderProduct) => {
    const values = [item.name, item.shortName, item.sku ?? '', item.section,
      splitHeading(item.subsection).label, splitHeading(item.detailSection).label].flatMap(catalogKeys)
    return terms.every(term => term.some(key => values.some(value => value.includes(key))))
  }
}
