import { useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Button, Modal } from '../../components/ui'
import type { SpecialOrderProduct } from '../../db/records'
import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { supplierFilter, splitHeading } from './supplier-catalog'

const copy = ru.supplierPrice
type Row = { key: string; title: string; level: number } | { key: string; item: SpecialOrderProduct }

function catalogRows(items: SpecialOrderProduct[]): Row[] {
  const rows: Row[] = []
  let previous: string[] = []
  for (const item of items) {
    const headings = [item.section, item.subsection, item.detailSection]
    let changed = false
    for (const [level, title] of headings.entries()) {
      changed ||= previous[level] !== title
      if (changed && title) rows.push({ key: `heading-${level}-${item.id}`, title, level })
    }
    rows.push({ key: `item-${item.id}`, item })
    previous = headings
  }
  return rows
}

function supplierStock(item: SpecialOrderProduct) {
  if (item.supplierStock === null) return item.availability || copy.unknown
  return item.supplierStock === 0 ? copy.noStock : copy.stock(item.supplierStock)
}

export function SupplierCatalog({ items, query, onQuery, loading, onAdd }: {
  items: SpecialOrderProduct[]
  query: string
  onQuery: (value: string) => void
  loading: boolean
  onAdd?: (item: SpecialOrderProduct) => void
}) {
  const [section, setSection] = useState<string | null>(null)
  const [selected, setSelected] = useState<SpecialOrderProduct>()
  const scroller = useRef<HTMLDivElement>(null)
  const counts = useMemo(() => {
    const totals = new Map<string, number>()
    for (const item of items) totals.set(item.section, (totals.get(item.section) ?? 0) + 1)
    return totals
  }, [items])
  const active = query.trim() || section === null || !counts.has(section) ? null : section
  const rows = useMemo(() => {
    const matches = supplierFilter(query)
    return catalogRows(items.filter(item => (active === null || item.section === active) && matches(item)))
  }, [items, active, query])
  const virtual = rows.length > 50
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: index => rows[index].key,
    estimateSize: index => 'item' in rows[index] ? 51 : 39,
    overscan: 9,
    enabled: virtual,
  })
  function choose(next: string | null) {
    setSection(next)
    onQuery('')
    scroller.current?.scrollTo(0, 0)
  }
  function render(row: Row, index: number) {
    if (!('item' in row)) {
      const heading = splitHeading(row.title)
      return <div className="supplier-catalog-heading" data-level={row.level}>
        <strong title={row.title}>{heading.label}</strong>
        {heading.description && <small>{heading.description}</small>}
      </div>
    }
    const { item } = row
    return <button type="button" className="supplier-item" data-animate={index < 10}
      style={{ animationDelay: Math.min(index, 5) * 45 + 'ms' }} onClick={() => setSelected(item)}>
      <strong title={item.name}>{item.shortName}</strong>
      <span className="supplier-stock" data-stock={item.supplierStock === null ? 'unknown' : item.supplierStock > 0 ? 'yes' : 'no'}>
        {supplierStock(item)}
      </span>
      <span className="supplier-retail">{item.price === null ? copy.onRequest : formatMoney(item.price)}</span>
    </button>
  }
  return <>
    <div className="inventory-controls supplier-search">
      <input className="cars-search" aria-label={copy.search} placeholder={copy.searchHint} value={query}
        onChange={event => { onQuery(event.target.value); scroller.current?.scrollTo(0, 0) }}/>
    </div>
    {counts.size > 0 && <nav className="supplier-chips" aria-label={copy.sections}>
      <button type="button" aria-pressed={active === null} onClick={() => choose(null)}>{copy.all}<small>{items.length}</small></button>
      {[...counts].map(([title, count]) => <button type="button" key={title} aria-pressed={active === title}
        onClick={() => choose(title)} title={title || undefined}>{title ? splitHeading(title).label : copy.unsectioned}<small>{count}</small></button>)}
    </nav>}
    <div className="inventory-scroll supplier-list" ref={scroller} key={active ?? 'all'}>
      {loading ? <div className="empty-state" aria-busy="true">{copy.loadingItems}</div>
        : !rows.length ? <div className="empty-state">{query.trim() ? copy.noMatches : copy.empty}</div>
        : virtual ? <div style={{ position: 'relative', height: list.getTotalSize() }}>
          {list.getVirtualItems().map(row => <div key={row.key} data-index={row.index} ref={list.measureElement}
            className="supplier-list-row" style={{ position: 'absolute', width: '100%', transform: `translateY(${row.start}px)` }}>
            {render(rows[row.index], row.index)}
          </div>)}
        </div> : rows.map((row, index) => <div key={row.key} className="supplier-list-row">{render(row, index)}</div>)}
    </div>
    {selected && <Modal open title={selected.name} className="inventory-modal supplier-item-detail"
      onChange={open => { if (!open) setSelected(undefined) }}>
      <dl>
        {selected.sku && <div><dt>{copy.sku}</dt><dd>{selected.sku}</dd></div>}
        <div><dt>{copy.wholesale}</dt><dd>{selected.cost === null ? copy.unknown : formatMoney(selected.cost)}</dd></div>
        <div><dt>{copy.retail}</dt><dd>{selected.price === null ? copy.onRequest : formatMoney(selected.price)}</dd></div>
        <div><dt>{copy.supplierStock}</dt><dd>{supplierStock(selected)}</dd></div>
      </dl>
      {onAdd && <Button onClick={() => { onAdd(selected); setSelected(undefined) }}>{copy.addToOrder}</Button>}
    </Modal>}
  </>
}
