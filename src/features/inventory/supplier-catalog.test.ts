import { describe, expect, it } from 'vitest'
import type { SpecialOrderProduct } from '../../db/records'
import { splitHeading, supplierFilter } from './supplier-catalog'

const item: SpecialOrderProduct = {
  id: 1, name: '9" - 2/32', shortName: '9" - 2/32', sku: 'FIS-09',
  section: 'андройд магнитолы', subsection: 'серия FIS 4 ядра. Процессор Spreadtrum UIS8141E',
  detailSection: '', supplierStock: 0, cost: 100, price: null, availability: '',
}

describe('supplier catalog', () => {
  it('matches terms across titles, sections and SKUs in either keyboard layout', () => {
    expect(supplierFilter('магнитола 9')(item)).toBe(true)
    expect(supplierFilter('vfuybnjkf 9')(item)).toBe(true)
    expect(supplierFilter('FiS-09')(item)).toBe(true)
    expect(supplierFilter('магнитола 18')(item)).toBe(false)
    expect(supplierFilter('')(item)).toBe(true)
  })

  it('shows technical descriptions separately from the series title', () => {
    expect(splitHeading('серия A8ProMax (8 ядер. Процессор Spreadtrum UIS7862S)')).toEqual({
      label: 'серия A8ProMax (8 ядер)',
      description: 'Процессор Spreadtrum UIS7862S)',
    })
    expect(splitHeading('Усилители')).toEqual({ label: 'Усилители', description: '' })
  })
})
