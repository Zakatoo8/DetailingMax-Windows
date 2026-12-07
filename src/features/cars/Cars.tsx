import { ListSkeleton } from '../../components/ui/ListSkeleton'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { useIntroCascade } from '../../app/intro-motion'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Badge, Button, OrderPlate, Segmented } from '../../components/ui'
import { orders, type OrderSummary } from '../../db/orders'
import { getSetting, setSetting } from '../../db/settings'
import { useBackupStatus } from '../settings/use-backup-status'
import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { formatGeneration } from '../../lib/catalog'
import { filterOrders, type StatusFilter } from './car-search'
import './cars.css'

const OrderDetails = lazy(() => import('./OrderDetails'))

const copy = ru.carsScreen
const keys = ['all', 'planned', 'in_progress', 'ready', 'archived'] as const
const statusLabels: readonly string[] = [copy.all, ru.statuses[6], ru.statuses[0], copy.ready, ru.statuses[2]]
const badge = { planned: 6, in_progress: 0, ready: 1, archived: 2 } as const
export function generationText(order: OrderSummary) {
  return order.yearFrom === null ? order.generation : formatGeneration({ name: order.generation, yearFrom: order.yearFrom, yearTo: order.yearTo })
}
export function Cars({ revision, newId, active }: { revision: number; newId: number | null; active: boolean }) {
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
  const scrollPositions = useRef({ cards: 0, list: 0 })
  const viewWrites = useRef(Promise.resolve())
  const backup = useBackupStatus()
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
  const intro = useIntroCascade('cars', active && preferencesReady && !!entries)
  const rows = useVirtualizer({ count: visible.length, getScrollElement: () => scroller.current, estimateSize: () => 64, gap:10, overscan: 7, enabled: virtual })
  function changeStatus(value: string) {
    if (!preferencesReady) return
    intro.stop()
    const next = keys[statusLabels.indexOf(value)]
    setStatus(next)
    void setSetting('cars_status', next).catch(() => setSettingsError(true))
    scrollPositions.current = { cards: 0, list: 0 }
    scroller.current?.scrollTo(0, 0)
  }
  const [viewChanged, setViewChanged] = useState(false)
  function changeView(value: string) {
    if (!preferencesReady) return
    const next = value === ru.list ? 'list' : 'cards'
    if (next === view) return
    intro.stop()
    setViewChanged(true)
    scrollPositions.current[view] = scroller.current?.scrollTop ?? 0
    setView(next)
    viewWrites.current = viewWrites.current.then(() => setSetting('cars_view', next))
      .catch(() => setSettingsError(true))
  }
  useLayoutEffect(() => { scroller.current?.scrollTo(0, scrollPositions.current[view]) }, [view])
  function content(order: OrderSummary) {
    return <>
      <div className="car-card-top"><OrderPlate value={order.plate} /><Badge index={badge[order.status]} /></div>
      <div className="car-identity"><strong>{order.brand} {order.model}</strong><small>{generationText(order)}</small></div>
      <div className="car-card-bottom"><span><span className="car-number">№{order.id}</span> · <span className="car-customer">{order.name}</span></span><b>{formatMoney(order.total)}</b></div>
    </>
  }
  return <div className="cars-page">
    <div className="cars-header"><h1>{ru.headings.cars}</h1>
      <Segmented options={statusLabels} value={statusLabels[keys.indexOf(status)]} onChange={changeStatus} label={copy.status} />
      <Segmented options={[ru.cards, ru.list]} value={view === 'cards' ? ru.cards : ru.list} onChange={changeView} label={copy.view} /></div>
    <input className="cars-search" aria-label={copy.search} placeholder={copy.search} value={query}
      onChange={event => { intro.stop(); setQuery(event.target.value); scrollPositions.current = { cards: 0, list: 0 }; scroller.current?.scrollTo(0, 0) }} />
    <div className="list-feedback">
      {backup?.available === false && <p className="order-warning" role="status">{ru.backupPreferences.fallback}</p>}
      {settingsError && <p className="order-error" role="alert">{copy.preferencesError}</p>}
    </div>
    <div className="cars-scroll" ref={scroller} aria-busy={!error && (!entries || !preferencesReady)}>
      {error ? <div className="empty-state" role="alert">{error} <Button ghost onClick={() => refresh(n => n + 1)}>{ru.retry}</Button></div>
        : !entries || !preferencesReady ? <ListSkeleton className={`cars-grid ${view}`} rowClassName="car-skeleton" />
        : !visible.length ? <div className="empty-state">{query.trim() ? ru.newOrder.noResults : entries.length ? copy.noStatus : ru.carsScreen.firstOrder}</div>
        : virtual ? <div key={view} data-view-switch={viewChanged} className="cars-grid list virtual" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(row => {
            const order = visible[row.index]
            return <button key={order.id} type="button" className="car-card" data-new={highlight && newId === order.id}
              data-index={row.index} ref={rows.measureElement} style={{ position:'absolute', top: row.start, width:'100%' }}
              onClick={() => setSelected(order)}>{content(order)}</button>
          })}
        </div> : <div key={view} data-view-switch={viewChanged} className={'cars-grid ' + view}>
          {visible.map((order,index) => <button key={order.id} type="button" className="car-card" {...intro.row(index)}
            data-new={highlight && newId === order.id}
            onClick={() => setSelected(order)}>{content(order)}</button>)}
        </div>}
    </div>
    <AnimatePresence>{selected && <Suspense key="order-details" fallback={null}><OrderDetails order={selected} onClose={() => setSelected(undefined)}
      onSaved={() => { setSelected(undefined); refresh(n => n + 1) }} /></Suspense>}</AnimatePresence>
  </div>
}
