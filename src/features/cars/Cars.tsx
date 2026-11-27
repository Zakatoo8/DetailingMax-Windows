import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Badge, Button, Plate, Segmented } from '../../components/ui'
import { orders, type OrderSummary } from '../../db/orders'
import { getSetting, setSetting } from '../../db/settings'
import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { formatPlate } from '../../lib/plate'
import { formatGeneration } from '../../lib/catalog'
import { filterOrders, type StatusFilter } from './car-search'
import './cars.css'

const OrderDetails = lazy(() => import('./OrderDetails'))

const copy = ru.carsScreen
const keys = ['all', 'in_progress', 'ready', 'archived'] as const
const statusLabels: readonly string[] = [copy.all, ru.statuses[0], copy.ready, ru.statuses[2]]
const badge = { in_progress: 0, ready: 1, archived: 2 } as const
export function generationText(order: OrderSummary) {
  return order.yearFrom === null ? order.generation : formatGeneration({ name: order.generation, yearFrom: order.yearFrom, yearTo: order.yearTo })
}
export function Cars({ revision, newId, accept }: { revision: number; newId: number | null; accept: () => void }) {
  const [entries, setEntries] = useState<OrderSummary[]>()
  const [error, setError] = useState('')
  const [settingsError, setSettingsError] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [view, setView] = useState<'cards' | 'list'>('cards')
  const [preferencesReady, setPreferencesReady] = useState(false)
  const [selected, setSelected] = useState<OrderSummary>()
  const [localRevision, refresh] = useState(0)
  const [highlight, setHighlight] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  useEffect(() => {
    let alive = true
    orders.summaries().then(list => { if (alive) { setEntries(list); setError('') } },
      () => { if (alive) setError(ru.newOrder.ordersError) })
    return () => { alive = false }
  }, [revision, localRevision])
  useEffect(() => {
    let alive = true
    Promise.all([getSetting('cars_status'), getSetting('cars_view')]).then(([savedStatus,savedView]) => {
      if (!alive) return
      if (keys.includes(savedStatus as StatusFilter)) setStatus(savedStatus as StatusFilter)
      if (savedView === 'list') setView('list')
    }, () => { if (alive) setSettingsError(true) }).finally(() => { if (alive) setPreferencesReady(true) })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (newId === null) return
    setHighlight(true)
    const timer = setTimeout(() => setHighlight(false), 1900)
    return () => clearTimeout(timer)
  }, [newId])
  const visible = useMemo(() => filterOrders(entries ?? [], status, query), [entries, status, query])
  const virtual = view === 'list' && visible.length > 100
  const rows = useVirtualizer({ count: visible.length, getScrollElement: () => scroller.current, estimateSize: () => 74, overscan: 7, enabled: virtual })
  function changeStatus(value: string) {
    if (!preferencesReady) return
    const next = keys[statusLabels.indexOf(value)]
    setStatus(next)
    void setSetting('cars_status', next).catch(() => setSettingsError(true))
    scroller.current?.scrollTo(0, 0)
  }
  function changeView(value: string) {
    if (!preferencesReady) return
    const next = value === ru.list ? 'list' : 'cards'
    setView(next)
    void setSetting('cars_view', next).catch(() => setSettingsError(true))
    scroller.current?.scrollTo(0, 0)
  }
  function content(order: OrderSummary) {
    return <>
      <div className="car-card-top"><Plate>{formatPlate(order.plate)}</Plate><Badge index={badge[order.status]} /></div>
      <div className="car-identity"><strong>{order.brand} {order.model}</strong><small>{generationText(order)}</small></div>
      <div className="car-card-bottom"><span>{order.name}</span><b>{formatMoney(order.total)}</b></div>
    </>
  }
  return <div className="cars-page">
    <div className="cars-header"><h1>{ru.headings.cars}</h1>
      <Segmented options={statusLabels} value={statusLabels[keys.indexOf(status)]} onChange={changeStatus} label={copy.status} />
      <Segmented options={[ru.cards, ru.list]} value={view === 'cards' ? ru.cards : ru.list} onChange={changeView} label={copy.view} />
      <Button onClick={accept}>{ru.newOrder.accept}</Button></div>
    <input className="cars-search" aria-label={copy.search} placeholder={copy.search} value={query}
      onChange={event => { setQuery(event.target.value); scroller.current?.scrollTo(0, 0) }} />
    {settingsError && <p className="order-error" role="alert">{copy.preferencesError}</p>}
    <div className="cars-scroll" ref={scroller}>
      {error ? <div className="empty-state" role="alert">{error} <Button ghost onClick={() => refresh(n => n + 1)}>{ru.retry}</Button></div>
        : !entries || !preferencesReady ? <div className="cars-grid" aria-busy="true">{Array.from({length:4}, (_,i) => <div key={i} className="car-skeleton" />)}</div>
        : !visible.length ? <div className="empty-state">{query.trim() ? ru.newOrder.noResults : entries.length ? copy.noStatus : ru.empty.cars}
          {!entries.length && !query.trim() && <Button ghost onClick={accept}>{ru.newOrder.accept}</Button>}</div>
        : virtual ? <div className="cars-grid list virtual" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(row => {
            const order = visible[row.index]
            return <button key={order.id} type="button" className="car-card" data-new={highlight && newId === order.id}
              style={{ position:'absolute', top: row.start, height:64, width:'100%' }}
              onClick={() => setSelected(order)}>{content(order)}</button>
          })}
        </div> : <div className={'cars-grid ' + view}><AnimatePresence mode="popLayout">
          {visible.map((order, index) => <motion.button key={order.id} type="button" className="car-card"
            data-new={highlight && newId === order.id} layout={!reduced}
            initial={{ opacity: 0, y: reduced ? 0 : 16, scale: reduced ? 1 : .97 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition:{ duration:reduced ? .1 : .6, delay:reduced ? 0 : Math.min(index, 5) * .11, ease:[.2,.8,.2,1] } }}
            exit={{ opacity:0, transition:{ duration:.16 } }} onClick={() => setSelected(order)}>{content(order)}</motion.button>)}
        </AnimatePresence></div>}
    </div>
    {selected && <Suspense fallback={null}><OrderDetails order={selected} onClose={() => setSelected(undefined)}
      onSaved={() => { setSelected(undefined); refresh(n => n + 1) }} /></Suspense>}
  </div>
}
