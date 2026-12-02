import { Payments } from '../payments/Payments'
import { useEffect, useRef, useState } from 'react'
import { useCloseDraft } from '../../app/app-close'
import { Badge, Button, Modal, OrderPlate } from '../../components/ui'
import type { PurchaseStatus } from '../../db/inventory'
import { orders, type OrderSummary } from '../../db/orders'
import { ru } from '../../i18n/ru'
import { track } from '../../lib/track'
import { formatGeneration } from '../../lib/catalog'
import { formatMoneyNumber, parseMoney } from '../../lib/money'
import { formatPhone } from '../../lib/phone'
import { OrderAmount, OrderChecklist } from '../orders/OrderChecklist'
import { orderTotal, type Choice, type Line } from '../orders/order-draft'
import { useOrderChoices } from '../orders/use-order-catalog'

type DetailLine = Line & { itemId?: number; purchaseStatus?: PurchaseStatus }
type Status = OrderSummary['status']
const copy = ru.carsScreen
const badge = { planned: 6, in_progress: 0, ready: 1, archived: 2 } as const
const stamp = new Intl.DateTimeFormat('ru-RU',{ dateStyle:'short', timeStyle:'short' })

export default function OrderDetails({ order, onClose, onSaved }: { order: OrderSummary; onClose: () => void; onSaved: () => void }) {
  const { choices, loadingChoices, catalogError } = useOrderChoices()
  const [revision, setRevision] = useState(0)
  const [items, setItems] = useState<DetailLine[]>()
  const [note, setNote] = useState(order.note)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const originalItems = useRef('')
  const draft = useCloseDraft({
    id: 'order:' + order.id, busy: saving, ready: items !== undefined,
    dirty: note !== order.note || (items !== undefined && JSON.stringify(items) !== originalItems.current),
    read: () => ({note, items}),
    restore: value => { setNote(value.note); if (value.items) setItems(value.items) },
  })
  useEffect(() => {
    let alive = true
    orders.details(order.id).then(result => {
      if (!alive) return
      const loaded = result.items.map(item => ({
        itemId:item.id, originalName:item.name, id:item.sourceId, source:item.source, name:item.name, defaultPrice:item.defaultPrice,
        quantity:item.quantity, completed:item.completed, priceText:formatMoneyNumber(item.price),
        purchaseStatus:item.purchaseStatus ?? undefined,
        stock:item.stock === null ? undefined : item.stock+item.quantity,
      }))
      originalItems.current = JSON.stringify(loaded)
      setItems(loaded)
      setRevision(result.revision)
    }, () => { if (alive) setError(copy.detailError) })
    return () => { alive = false }
  }, [order.id])
  const same = (a: Choice,b: Choice) => a.id===b.id && a.source===b.source
  const total = orderTotal(items ?? [])
  function add(choice: Choice) {
    setItems(previous => previous?.some(line=>same(line,choice))
      ? previous.map(line=>same(line,choice) ? {...line,quantity:Math.min(Number.MAX_SAFE_INTEGER,line.quantity+1)} : line)
      : [...(previous ?? []),{...choice,originalName:choice.name,quantity:1,priceText:choice.source==='custom'||choice.defaultPrice===null?'':formatMoneyNumber(choice.defaultPrice),completed:false}])
  }
  async function save(status: Status) {
    if (!items || total === null || busy.current) return
    track(status === order.status ? 'edit_order_submit' : 'order_status_'+status)
    busy.current = true
    setSaving(true)
    setError('')
    try {
      await orders.update({ id:order.id,revision,note,status,items:items.map(line=>({
        itemId:line.itemId,source:line.source,id:line.id,quantity:line.quantity,
        name:line.source==='custom'||line.name!==line.originalName?line.name:undefined,
        purchaseStatus:line.purchaseStatus, price:parseMoney(line.priceText)!,completed:line.completed,
      })) })
      await draft.clear()
      onSaved()
    } catch (error) {
      setError(typeof error==='string' ? error : copy.detailError)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  const generation = order.yearFrom === null ? order.generation
    : formatGeneration({name:order.generation,yearFrom:order.yearFrom,yearTo:order.yearTo})
  return <>
    <Modal open title={copy.orderTitle(order.id)} onChange={open => { if (!open && !busy.current) onClose() }}
      onEscapeKeyDown={event=>{if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"],input.order-line-name')) event.preventDefault()}}
      className="new-order-modal order-detail-modal">
      <div className="order-columns" aria-busy={saving} ref={element => { if (element) element.inert = saving }}>
        <div className="order-meta">
          <div className="order-customer-summary"><small>{ru.newOrder.customer}</small><strong>{order.name}</strong><p>{formatPhone(order.phone)}</p></div>
          <h3>{ru.newOrder.vehicle}</h3>
          <div className="order-vehicle-summary">
            <p><strong>{order.brand} {order.model}</strong> · {generation}</p>
            <OrderPlate value={order.plate} />
          </div>
          <div className="order-dates">
            <span>{copy.received(stamp.format(new Date(order.receivedAt)))}</span>
            <span><Badge index={badge[order.status]} /> · {stamp.format(new Date(order.statusChangedAt))}</span>
          </div>
          <Payments kind="customer" id={order.id} total={order.total}/>
          <label className="field"><span>{copy.note}</span><textarea value={note} onChange={event => setNote(event.target.value)} /></label>
          {draft.notice}
        </div>
        <div className="order-checklist">
          {items && <>
            <OrderChecklist choices={choices} items={items} add={add} unavailable={catalogError} loading={loadingChoices} showCompletion
              change={line=>setItems(previous=>previous?.map(item=>same(item,line)?{...item,...line}:item))}
              remove={line=>setItems(previous=>previous?.filter(item=>!same(item,line)))} />
          </>}
          {!items && !error && <div className="car-skeleton" aria-busy="true" />}
          {error && <p className="order-error" role="alert">{error}</p>}
          <div className="order-totals"><OrderAmount total={total} />
            <Button disabled={saving || !items || total===null} onClick={()=>void save(order.status)}>{copy.save}</Button></div>
        </div>
      </div>
    </Modal>
  </>
}
