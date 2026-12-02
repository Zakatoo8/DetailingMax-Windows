import { invoke } from '../../lib/track'
import { useIntroCascade } from '../../app/intro-motion'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Button, Modal, Toast } from '../../components/ui'
import type { SpecialOrderProduct } from '../../db/records'
import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { importLegacyCart } from './supplier-cart'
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

function category(item: SpecialOrderProduct) {
  const section = item.section.toLowerCase()
  if (/камер.*(зад|вид)|задн.*вид/.test([item.name,section,item.subsection].join(' ').toLowerCase())) return 'Камеры заднего вида'
  if (/магнитол|андро[йи]д/.test(section)) return 'Магнитолы'
  if (/усилител|процессор/.test(section)) return 'Усилители'
  if (/сабвуфер/.test(section)) return 'Сабвуферы'
  if (/акустик|динамик|твитер/.test(section)) return 'Динамики'
  if (/провод|кабел|предохран|шумоизоляц|пленк|плёнк|сетк/.test(section)) return 'Расходники'
  return section ? splitHeading(item.section).label : copy.unsectioned
}

export function SupplierCatalog({ items, query, onQuery, loading }: {
  items: SpecialOrderProduct[]
  query: string
  onQuery: (value: string) => void
  loading: boolean
}) {
  const savingCart = useRef(false)
  const [cartBusy,setCartBusy] = useState(false)
  const [cartError,setCartError] = useState('')
  const [cartNotice,setCartNotice] = useState(0)
  useEffect(() => {
    if (!cartNotice) return
    const timer = setTimeout(()=>setCartNotice(0), 2400)
    return ()=>clearTimeout(timer)
  }, [cartNotice])
  async function addToCart(productId: number) {
    if (savingCart.current) return
    savingCart.current = true
    setCartError('')
    setCartBusy(true)
    try {
      await importLegacyCart()
      await invoke('adjust_supplier_cart', { productId, delta: 1 })
      setSelected(undefined)
      setCartNotice(Date.now())
    } catch (cause) {
      setCartError(typeof cause === 'string' ? cause : ru.supplierBatches.error)
    } finally {
      savingCart.current = false
      setCartBusy(false)
    }
  }
  const [section, setSection] = useState<string | null>(null)
  const [linkError, setLinkError] = useState(false)
  const [selected, setSelected] = useState<SpecialOrderProduct>()
  const scroller = useRef<HTMLDivElement>(null)
  const counts = useMemo(() => {
    const totals = new Map<string, number>()
    for (const item of items) totals.set(category(item), (totals.get(category(item)) ?? 0) + 1)
    return totals
  }, [items])
  const active = query.trim() || section === null || !counts.has(section) ? null : section
  const rows = useMemo(() => {
    const matches = supplierFilter(query)
    return catalogRows(items.filter(item => (active === null || category(item) === active) && matches(item)))
  }, [items, active, query])
  const virtual = rows.length > 50
  const intro = useIntroCascade('supplier', !loading)
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: index => rows[index].key,
    estimateSize: index => 'item' in rows[index] ? 51 : 39,
    overscan: 9,
    enabled: virtual,
  })
  function choose(next: string | null) {
    intro.stop()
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
    return <div className="supplier-item" {...(!virtual && intro.row(index))}>
      <button type="button" className="supplier-item-name" title={item.name}
        data-link={!!item.sourceUrl} onClick={() => {
          setLinkError(false)
          setCartError('')
          if (item.sourceUrl) void invoke('open_supplier_link',{value:item.sourceUrl}).catch(()=>setLinkError(true))
          else setSelected(item)
        }}>{item.shortName}</button>
      <button type="button" className="supplier-retail" aria-label={'Подробнее: '+item.shortName} onClick={()=>{setCartError('');setSelected(item)}}>
        {item.price === null ? copy.onRequest : formatMoney(item.price)}
      </button>
    </div>
  }
  return <>
    <div className="inventory-controls supplier-search">
      <input className="cars-search" aria-label={copy.search} placeholder={copy.searchHint} value={query}
        onChange={event => { intro.stop(); onQuery(event.target.value); scroller.current?.scrollTo(0, 0) }}/>
    </div>
    {counts.size > 0 && <nav className="supplier-chips" aria-label={copy.sections}>
      <button type="button" aria-pressed={active === null} onClick={() => choose(null)}>{copy.all}<small>{items.length}</small></button>
      {[...counts].map(([title, count]) => <button type="button" key={title} aria-pressed={active === title}
        onClick={() => choose(title)} title={title || undefined}>{title ? splitHeading(title).label : copy.unsectioned}<small>{count}</small></button>)}
    </nav>}
    {linkError&&<p role="alert" className="order-error">Не удалось открыть страницу товара.</p>}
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
    {cartNotice && <Toast>{ru.supplierCart.added}</Toast>}
    {selected && <Modal open title={selected.name} className="inventory-modal supplier-item-detail"
      onChange={open => { if (!open && !savingCart.current) setSelected(undefined) }}>
      <dl>
        {selected.sku && <div><dt>{copy.sku}</dt><dd>{selected.sku}</dd></div>}
        <div><dt>{copy.wholesale}</dt><dd>{selected.cost === null ? copy.unknown : formatMoney(selected.cost)}</dd></div>
        <div><dt>{copy.retail}</dt><dd>{selected.price === null ? copy.onRequest : formatMoney(selected.price)}</dd></div>
      </dl>
      {cartError && <p className="order-error" role="alert">{cartError}</p>}
      <Button disabled={cartBusy} onClick={()=>void addToCart(selected.id)}>{ru.supplierCart.add}</Button>
    </Modal>}
  </>
}
