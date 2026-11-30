import { clients } from '../../db/clients'
import { Dropdown } from '../../components/ui/Dropdown'
import { appointments, type Appointment } from '../../db/appointments'
import { vehicles } from '../../db/vehicles'
import { AppointmentEditor } from '../calendar/AppointmentEditor'
import '../calendar/calendar.css'
import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Modal, OrderPlate } from '../../components/ui'
import type { PurchaseStatus } from '../../db/inventory'
import { PurchaseSelect } from '../inventory/PurchaseSelect'
import { orders, type OrderChanges, type OrderSummary } from '../../db/orders'
import { ru } from '../../i18n/ru'
import { track } from '../../lib/track'
import { formatGeneration } from '../../lib/catalog'
import { formatMoney, formatMoneyNumber, parseMoney } from '../../lib/money'
import { formatPhone } from '../../lib/phone'
import { OrderAmount, OrderChecklist } from '../orders/OrderChecklist'
import { orderTotal, type Choice, type Line } from '../orders/order-draft'
import { useOrderChoices } from '../orders/use-order-catalog'

type DetailLine = Line & { itemId?: number; purchaseStatus?: PurchaseStatus }
type Status = OrderSummary['status']
const copy = ru.carsScreen
const badge = { planned: 6, in_progress: 0, ready: 1, archived: 2 } as const
const steps: Record<Status, Status[]> = { planned:['in_progress','archived'], in_progress:['planned','ready'], ready:['in_progress','archived'], archived:['ready'] }
const stamp = new Intl.DateTimeFormat('ru-RU',{ dateStyle:'short', timeStyle:'short' })

export default function OrderDetails({ order, onClose, onSaved }: { order: OrderSummary; onClose: () => void; onSaved: () => void }) {
  const { choices, loadingChoices, catalogError } = useOrderChoices()
  const [revision, setRevision] = useState(0)
  const [items, setItems] = useState<DetailLine[]>()
  const [changes, setChanges] = useState<OrderChanges[]>([])
  const [replacement, setReplacement] = useState<number>()
  const [directory, setDirectory] = useState<{ value: number; label: string }[]>()
  async function loadDirectory() {
    try {
      const [cars, people] = await Promise.all([vehicles.list(), clients.list()])
      const names = new Map(people.filter(client=>!client.archived).map(client=>[client.id,client.name]))
      setDirectory(cars.filter(car=>!car.archived&&names.has(car.clientId)).map(car=>({
        value:car.id,label:names.get(car.clientId)+' · '+car.brand+' '+car.model+' · '+car.plate,
      })))
    } catch { setError(copy.detailError) }
  }
  const [note, setNote] = useState(order.note)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  async function deleteOrder() {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try { await orders.remove(order.id); onSaved() }
    catch (cause) { setDeleting(false); setError(typeof cause === 'string' ? cause : copy.detailError) }
    finally { busy.current = false; setSaving(false) }
  }
  const [archive, setArchive] = useState(false)
  const [saving, setSaving] = useState(false)
  const [schedule, setSchedule] = useState<{ entries: Appointment[]; vehicle: Awaited<ReturnType<typeof vehicles.list>>[number] }>()
  async function openSchedule() {
    try {
      const [entries, cars] = await Promise.all([appointments.forOrder(order.id), vehicles.list()])
      const vehicle = cars.find(car => car.id === order.vehicleId)
      if (!vehicle) throw new Error()
      setSchedule({ entries, vehicle })
    } catch { setError(ru.planning.loadError) }
  }
  const busy = useRef(false)
  useEffect(() => {
    let alive = true
    orders.details(order.id).then(result => {
      if (!alive) return
      setItems(result.items.map(item => ({
        itemId:item.id, id:item.sourceId, source:item.source, name:item.name, defaultPrice:item.defaultPrice,
        quantity:item.quantity, completed:item.completed, priceText:formatMoneyNumber(item.price),
        purchaseStatus:item.purchaseStatus ?? undefined,
        stock:item.stock === null ? undefined : item.stock+item.quantity,
      })))
      setChanges(result.changes)
      setRevision(result.revision)
    }, () => { if (alive) setError(copy.detailError) })
    return () => { alive = false }
  }, [order.id])
  const same = (a: Choice,b: Choice) => a.id===b.id && a.source===b.source
  const total = orderTotal(items ?? [])
  function add(choice: Choice) {
    setItems(previous => previous?.some(line=>same(line,choice))
      ? previous.map(line=>same(line,choice) ? {...line,quantity:Math.min(Number.MAX_SAFE_INTEGER,line.quantity+1)} : line)
      : [...(previous ?? []),{...choice,quantity:1,priceText:choice.source==='custom'||choice.defaultPrice===null?'':formatMoneyNumber(choice.defaultPrice),completed:false}])
  }
  async function save(status: Status) {
    if (!items || total === null || busy.current) return
    track(status === order.status ? 'edit_order_submit' : 'order_status_'+status)
    busy.current = true
    setSaving(true)
    setError('')
    setArchive(false)
    try {
      await orders.update({ id:order.id,revision,vehicle_id:replacement,note,status,items:items.map(line=>({
        itemId:line.itemId,source:line.source,id:line.id,quantity:line.quantity,
        name:line.source==='custom'?line.name:undefined,
        purchaseStatus:line.purchaseStatus, price:parseMoney(line.priceText)!,completed:line.completed,
      })) })
      onSaved()
    } catch (error) {
      setError(typeof error==='string' ? error : copy.detailError)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  function history(change: OrderChanges) {
    if (change.kind === 'identity') return ru.orderDeletion.identityChanged
    if (change.kind === 'status') {
      const name = (value: string | null) => ru.statuses[badge[value as Status]] ?? '—'
      return copy.historyStatus(name(change.previousValue),name(change.newValue))
    }
    const [name, old] = (change.previousValue ?? '').split('\n')
    return copy.historyPrice(name,formatMoney(Number(old ?? 0)),formatMoney(Number(change.newValue ?? 0)))
  }
  const generation = order.yearFrom === null ? order.generation
    : formatGeneration({name:order.generation,yearFrom:order.yearFrom,yearTo:order.yearTo})
  return <>
    <Modal open title={copy.orderTitle(order.id)} onChange={open => { if (!open && !busy.current) onClose() }}
      onEscapeKeyDown={event=>{if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) event.preventDefault()}}
      className="new-order-modal">
      <fieldset className="order-columns" disabled={saving}>
        <div className="order-meta">
          <div className="order-customer-summary"><small>{ru.newOrder.customer}</small><strong>{order.name}</strong><p>{formatPhone(order.phone)}</p></div>
          <h3>{ru.newOrder.vehicle}</h3><p><strong>{order.brand} {order.model}</strong> · {generation}</p>
          <p><OrderPlate value={order.plate} /></p>
          {directory ? <Dropdown label={ru.orderDeletion.changeVehicle} value={replacement??''}
            options={[{value:'',label:ru.orderDeletion.keepVehicle},...directory]} onChange={value=>setReplacement(Number(value)||undefined)}/>
            : <Button ghost onClick={()=>void loadDirectory()}>{ru.orderDeletion.changeVehicle}</Button>}
          <p>{copy.received(stamp.format(new Date(order.receivedAt)))}</p>
          <p><Badge index={badge[order.status]} /> · {stamp.format(new Date(order.statusChangedAt))}</p>
          <label className="field"><span>{copy.note}</span><textarea value={note} onChange={event => setNote(event.target.value)} /></label>
          <Button ghost onClick={()=>void openSchedule()}>{ru.planning.scheduleOrder}</Button>
          <div className="order-history"><h3>{copy.history}</h3>
            {changes.length ? <ul>{changes.map(change => <li key={change.id}>{stamp.format(new Date(change.changedAt))} · {change.actor} · {history(change)}</li>)}</ul>
              : <p>{copy.noHistory}</p>}
          </div>
        </div>
        <div className="order-checklist">
          {items && <>
            <OrderChecklist choices={choices} items={items} add={add} unavailable={catalogError} loading={loadingChoices} showCompletion
              change={line=>setItems(previous=>previous?.map(item=>same(item,line)?{...item,...line}:item))}
              remove={line=>setItems(previous=>previous?.filter(item=>!same(item,line)))} />
            {items.map(item=>item.purchaseStatus&&<div className="inventory-controls" key={item.itemId}>
              <span>Закупка · {item.name}</span>
              <PurchaseSelect label={'Статус закупки: '+item.name} status={item.purchaseStatus} onChange={status=>{
                setItems(previous=>previous?.map(line=>line.itemId===item.itemId?{...line,purchaseStatus:status}:line))
              }}/>
            </div>)}
            <p className="order-muted">{copy.progress(items.filter(item=>item.completed).length,items.length)}</p>
          </>}
          {!items && !error && <div className="car-skeleton" aria-busy="true" />}
          {error && <p className="order-error" role="alert">{error}</p>}
          <div className="order-totals"><OrderAmount total={total} />
            <Button disabled={!items || total===null} onClick={()=>void save(order.status)}>{copy.save}</Button></div>
          <div className="order-actions order-status-actions">
            <Button ghost onClick={()=>setDeleting(true)}>{ru.orderDeletion.title}</Button>
            {steps[order.status].map(status=><Button key={status} ghost disabled={!items || total===null}
              onClick={()=>status==='archived' ? setArchive(true) : void save(status)}>{copy.steps[status]}</Button>)}
          </div>
        </div>
      </fieldset>
    </Modal>
    {schedule && <AppointmentEditor day={new Date()} entry={schedule.entries[0]} entries={schedule.entries}
      seed={{ id:0, startsAt:new Date().toISOString(), durationMinutes:60, name:order.name, phone:order.phone,
        plate:order.plate, generationId:schedule.vehicle.generationId, orderId:order.id, comment:'',
        clientId:order.clientId, vehicleId:order.vehicleId, brand:order.brand, model:order.model }}
      clients={[]} vehicles={[schedule.vehicle]} orders={[order]} onClose={()=>setSchedule(undefined)}
      onSaved={()=>setSchedule(undefined)} onOrder={()=>setSchedule(undefined)}/>}
    {deleting && <Modal open title={ru.orderDeletion.title} onChange={open=>{if(!open&&!saving)setDeleting(false)}}>
      <p>{ru.orderDeletion.message}</p>
      <div className="order-actions">
        <Button ghost disabled={saving} onClick={()=>setDeleting(false)}>{copy.cancel}</Button>
        <Button disabled={saving} onClick={()=>void deleteOrder()}>{ru.orderDeletion.confirm}</Button>
      </div>
    </Modal>}
    {archive && <Modal open title={copy.archiveTitle} className="order-confirm" onChange={v=>{if(!v)setArchive(false)}}>
      <p>{copy.archiveText}</p><div className="order-actions">
        <Button ghost onClick={()=>setArchive(false)}>{copy.cancel}</Button>
        <Button onClick={()=>void save('archived')}>{copy.steps.archived}</Button>
      </div>
    </Modal>}
  </>
}
