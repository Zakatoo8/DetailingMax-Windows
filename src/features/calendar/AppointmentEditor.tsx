import { useRef,useState,type FormEvent } from 'react'
import { Button,Field,Modal } from '../../components/ui'
import { useCloseDraft } from '../../app/app-close'
import { Dropdown } from '../../components/ui/Dropdown'
import { ru } from '../../i18n/ru'
import { appointments,type Appointment } from '../../db/appointments'
import type { Client,Vehicle } from '../../db/records'
import { orders as orderActions, type OrderSummary } from '../../db/orders'
import { formatPhone,isValidPhone,normalizePhone } from '../../lib/phone'
import { formatPlate,isValidPlate,normalizePlate } from '../../lib/plate'
import { CatalogPicker } from '../orders/CatalogPicker'
import { useCatalogOptions } from '../orders/use-order-catalog'
import { localDate,localTime,overlaps } from './date'

export function AppointmentEditor({entry,seed,day,hour,entries,clients,vehicles,orders,onClose,onSaved,onOrder}:{
  entry?:Appointment;seed?:Appointment;day:Date;hour?:number;entries:Appointment[];clients:Client[];vehicles:Vehicle[];orders:OrderSummary[]
  onClose:()=>void;onSaved:()=>void;onOrder:(id:number)=>void
}){
  const initial=entry??seed
  const start=entry?new Date(entry.startsAt):day
  const [date,setDate]=useState(localDate(start))
  const [time,setTime]=useState(entry?localTime(start):String(hour??9).padStart(2,'0')+':00')
  const duration=entry?.durationMinutes??60
  const bayId=entry?.bayId??null
  const workerId=entry?.workerId??null
  const [createOrder,setCreateOrder]=useState(false)
  const [allowOverlap,setAllowOverlap]=useState(false)
  const [name,setName]=useState(initial?.name??'')
  const [phone,setPhone]=useState(initial?formatPhone(initial.phone):'')
  const [plate,setPlate]=useState(initial?formatPlate(initial.plate):'')
  const [clientId,setClientId]=useState(initial?.clientId)
  const [brand,setBrand]=useState('')
  const [model,setModel]=useState('')
  const [generation,setGeneration]=useState(initial?.generationId??'')
  const [orderId,setOrderId]=useState(initial?.orderId??null)
  const [comment,setComment]=useState(initial?.comment??'')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const saving=useRef(false)
  const [deleting,setDeleting]=useState(false)
  const [removeOrder,setRemoveOrder]=useState(false)
  const values = {date,time,name,phone,plate,clientId,brand,model,generation,orderId,comment,createOrder,allowOverlap}
  const original = useRef(JSON.stringify(values))
  const draft = useCloseDraft({
    id: 'appointment:' + (entry?.id ?? (seed ? 'order:'+seed.orderId : 'new')),
    dirty: JSON.stringify(values) !== original.current, busy, read: () => values,
    restore: value => {
      setDate(value.date); setTime(value.time); setName(value.name); setPhone(value.phone); setPlate(value.plate)
      setClientId(value.clientId); setBrand(value.brand); setModel(value.model); setGeneration(value.generation)
      setOrderId(value.orderId); setComment(value.comment); setCreateOrder(value.createOrder); setAllowOverlap(value.allowOverlap)
    },
  })
  const linked=orders.find(order=>order.id===entry?.orderId)
  const statusOptions: Record<OrderSummary['status'], OrderSummary['status'][]> = {
    planned:['in_progress','archived'], in_progress:['planned','ready'], ready:['in_progress','archived'], archived:['ready'],
  }
  async function actOnOrder(action: () => Promise<void>) {
    if (saving.current) return
    saving.current=true
    setBusy(true)
    try { await action(); onSaved() }
    catch (cause) { setError(typeof cause==='string' ? cause : ru.carsScreen.detailError); setRemoveOrder(false) }
    finally { saving.current=false; setBusy(false) }
  }
  const brands=useCatalogOptions(null)
  const models=useCatalogOptions(brand||undefined)
  const generations=useCatalogOptions(model||undefined)
  const selectedVehicle=vehicles.find(v=>v.plate===normalizePlate(plate))
  const selectedGeneration=selectedVehicle?.generationId??generation
  const startDate=new Date(date+'T'+time)
  const collision=entries.some(item=>item.id!==entry?.id&&bayId!==null&&item.bayId===bayId&&overlaps(startDate,duration,new Date(item.startsAt),item.durationMinutes))
  const availableOrders=orders.filter(order=>normalizePlate(plate)===order.plate&&normalizePhone(phone)===order.phone)
  async function save(event:FormEvent){
    event.preventDefault()
    if(saving.current)return
    if(!Number.isInteger(duration)||duration<1||duration>1440||!name.trim()||!isValidPhone(phone)||!isValidPlate(plate)||!selectedGeneration||!Number.isFinite(startDate.getTime())){
      setError('Проверьте дату, клиента и автомобиль.');return
    }
    saving.current=true
    setBusy(true)
    try{
      await appointments.save({id:entry?.id,startsAt:startDate.toISOString(),durationMinutes:duration,
        bayId,workerId,allowOverlap,createOrder:!orderId&&createOrder,name,phone:normalizePhone(phone),plate:normalizePlate(plate),generationId:selectedGeneration,
        orderId:seed?.orderId??(availableOrders.some(order=>order.id===orderId)?orderId:null),comment})
      await draft.clear()
      onSaved()
    }catch(error){setError(typeof error==='string'?error:'Не удалось сохранить запись.')}
    finally{saving.current=false;setBusy(false)}
  }
  return <Modal open title={entry?'Запись в календаре':'Новая запись'} className="calendar-editor-modal" onChange={open=>{if(!open&&!busy)onClose()}}>
    <form className="new-order-form calendar-editor" onSubmit={save}>
      <fieldset disabled={busy} className="order-columns">
        <div className="inventory-form">
          <div className="calendar-fields">
            <Field label="Дата" type="date" required value={date} onChange={e=>{setDate(e.target.value);setAllowOverlap(false)}}/>
            <Field label="Время" type="time" required value={time} onChange={e=>{setTime(e.target.value);setAllowOverlap(false)}}/>
          </div>
          <CatalogPicker label="Найти клиента" value={clientId?.toString()??''} options={clients.map(item=>({id:String(item.id),name:item.name,aliases:[item.phone],detail:formatPhone(item.phone)}))}
            onSelect={id=>{const found=clients.find(item=>String(item.id)===id);if(found){setClientId(found.id);setName(found.name);setPhone(formatPhone(found.phone));setPlate('');setGeneration('');setOrderId(null)}}} onBlur={()=>{}}/>
          <Field label="ФИО" readOnly={!!seed} required value={name} onChange={e=>setName(e.target.value)}/>
          <Field label="Телефон" readOnly={!!seed} inputMode="tel" required value={phone} onChange={e=>{setPhone(formatPhone(e.target.value));setClientId(undefined);setOrderId(null)}}/>
          <label className="field"><span>Комментарий</span><textarea value={comment} onChange={e=>setComment(e.target.value)}/></label>
          {draft.notice}
        </div>
        <div className="calendar-editor-column">
          <div className="inventory-form calendar-editor-body">
          <div className="calendar-vehicle-slot">{!seed&&!!vehicles.filter(v=>v.clientId===clientId).length&&<div className="field"><span>Автомобили клиента</span>
            <Dropdown label="Автомобили клиента" value={selectedVehicle?.id??''} disabled={busy}
              options={[{value:'',label:'Другой автомобиль'},...vehicles.filter(v=>v.clientId===clientId).map(v=>({value:v.id,label:formatPlate(v.plate)}))]}
              onChange={value=>{const found=vehicles.find(v=>v.id===Number(value));setPlate(found?formatPlate(found.plate):'');setGeneration(found?.generationId??'');setOrderId(null)}}/>
          </div>}</div>
          <Field label="Госномер" readOnly={!!seed} required value={plate} onChange={e=>{setPlate(formatPlate(e.target.value));setGeneration('');setOrderId(null)}}/>
          <div className="calendar-catalog-slot">{selectedVehicle ? <p className="order-muted">Автомобиль найден в базе.</p> : <div className="calendar-fields">
            <CatalogPicker label="Марка" options={brands?.options??[]} value={brand} onSelect={id=>{setBrand(id);setModel('');setGeneration('')}} onBlur={()=>{}}/>
            <CatalogPicker label="Модель" disabled={!brand} options={models?.options??[]} value={model} onSelect={id=>{setModel(id);setGeneration('')}} onBlur={()=>{}}/>
            <CatalogPicker label="Поколение" disabled={!model} options={generations?.options??[]} value={generation} onSelect={setGeneration} onBlur={()=>{}}/>
          </div>}</div>
          <div className="field"><span>Связанный заказ</span>
            <Dropdown label="Связанный заказ" value={orderId??''} disabled={busy||!!seed} onChange={value=>setOrderId(Number(value)||null)}
              options={[{value:'',label:'Без заказа'},...availableOrders.map(order=>({value:order.id,label:'Заказ №'+order.id}))]}/>
          </div>
          {!seed&&!orderId&&<label><input type="checkbox" checked={createOrder} onChange={e=>setCreateOrder(e.target.checked)}/> {ru.planning.createOrder}</label>}
          </div>
          <div className="calendar-editor-feedback">
          {collision&&<p className="order-warning">{ru.planning.conflict}</p>}
          {bayId!==null&&<label><input type="checkbox" checked={allowOverlap} onChange={e=>setAllowOverlap(e.target.checked)}/> {ru.planning.allowOverlap}</label>}
          {error&&<p role="alert" className="order-error">{error}</p>}
          </div>
          <div className="inventory-controls"><Button type="submit">Сохранить запись</Button>
            {entry?.orderId&&!seed&&<Button ghost onClick={()=>onOrder(entry.orderId!)}>Открыть заказ</Button>}
            {entry&&<Button ghost onClick={()=>setDeleting(true)}>Удалить запись</Button>}</div>
          {linked&&<div className="inventory-controls">
            {statusOptions[linked.status].map(status=><Button ghost key={status} onClick={()=>void actOnOrder(()=>orderActions.changeStatus(linked.id,linked.status,status))}>
              {ru.carsScreen.steps[status]}
            </Button>)}
            <Button ghost onClick={()=>setRemoveOrder(true)}>{ru.orderDeletion.title}</Button>
          </div>}
        </div>
      </fieldset>
    </form>
    {removeOrder&&linked&&<Modal open title={ru.orderDeletion.title} onChange={open=>{if(!open&&!busy)setRemoveOrder(false)}}>
      <p>{ru.orderDeletion.message}</p>
      <div className="order-actions">
        <Button ghost disabled={busy} onClick={()=>setRemoveOrder(false)}>{ru.carsScreen.cancel}</Button>
        <Button disabled={busy} onClick={()=>void actOnOrder(()=>orderActions.remove(linked.id))}>{ru.orderDeletion.confirm}</Button>
      </div>
    </Modal>}
    {deleting&&entry&&<Modal open title="Удалить запись?" onChange={open=>{if(!open)setDeleting(false)}}>
      <Button disabled={busy} onClick={()=>{setDeleting(false);void actOnOrder(async()=>{await appointments.remove(entry.id);await draft.clear()})}}>Удалить</Button>
    </Modal>}
  </Modal>
}
