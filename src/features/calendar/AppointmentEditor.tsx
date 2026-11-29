import { useEffect,useRef,useState,type FormEvent } from 'react'
import { Button,Field,Modal } from '../../components/ui'
import { Dropdown } from '../../components/ui/Dropdown'
import { scheduling,type WorkResource } from '../../db/scheduling'
import { ru } from '../../i18n/ru'
import { appointments,type Appointment } from '../../db/appointments'
import type { Client,Vehicle } from '../../db/records'
import type { OrderSummary } from '../../db/orders'
import { formatPhone,isValidPhone,normalizePhone } from '../../lib/phone'
import { formatPlate,isValidPlate,normalizePlate } from '../../lib/plate'
import { CatalogPicker } from '../orders/CatalogPicker'
import { useCatalogOptions } from '../orders/use-order-catalog'
import { localDate,localTime,overlaps } from './date'

export function AppointmentEditor({entry,seed,day,entries,clients,vehicles,orders,onClose,onSaved,onOrder}:{
  entry?:Appointment;seed?:Appointment;day:Date;entries:Appointment[];clients:Client[];vehicles:Vehicle[];orders:OrderSummary[]
  onClose:()=>void;onSaved:()=>void;onOrder:(id:number)=>void
}){
  const initial=entry??seed
  const start=entry?new Date(entry.startsAt):day
  const [date,setDate]=useState(localDate(start))
  const [time,setTime]=useState(entry?localTime(start):'09:00')
  const [duration,setDuration]=useState(entry?.durationMinutes??60)
  const [bayId,setBayId]=useState(entry?.bayId??null)
  const [workerId,setWorkerId]=useState(entry?.workerId??null)
  const [createOrder,setCreateOrder]=useState(false)
  const [allowOverlap,setAllowOverlap]=useState(false)
  const [resources,setResources]=useState<WorkResource[]>([])
  const [resourcesReady,setResourcesReady]=useState(false)
  useEffect(()=>{void scheduling.list().then(items=>{setResources(items);setResourcesReady(true)},()=>setError(ru.planning.loadError))},[])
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
    if(!resourcesReady||!Number.isInteger(duration)||duration<1||duration>1440||!name.trim()||!isValidPhone(phone)||!isValidPlate(plate)||!selectedGeneration||!Number.isFinite(startDate.getTime())){
      setError('Проверьте дату, клиента и автомобиль.');return
    }
    saving.current=true
    setBusy(true)
    try{
      await appointments.save({id:entry?.id,startsAt:startDate.toISOString(),durationMinutes:duration,
        bayId,workerId,allowOverlap,createOrder:!orderId&&createOrder,name,phone:normalizePhone(phone),plate:normalizePlate(plate),generationId:selectedGeneration,
        orderId:seed?.orderId??(availableOrders.some(order=>order.id===orderId)?orderId:null),comment})
      onSaved()
    }catch(error){setError(typeof error==='string'?error:'Не удалось сохранить запись.')}
    finally{saving.current=false;setBusy(false)}
  }
  return <Modal open title={entry?'Запись в календаре':'Новая запись'} onChange={open=>{if(!open&&!busy)onClose()}}>
    <form className="new-order-form calendar-editor" onSubmit={save}>
      <fieldset disabled={busy} className="order-columns">
        <div className="inventory-form">
          <div className="calendar-fields">
            <Field label="Дата" type="date" required value={date} onChange={e=>{setDate(e.target.value);setAllowOverlap(false)}}/>
            <Field label="Время" type="time" required value={time} onChange={e=>{setTime(e.target.value);setAllowOverlap(false)}}/>
          </div>
          <Field label={ru.planning.duration} type="number" required min={1} max={1440} step={1} value={duration} onChange={e=>{setDuration(Number(e.target.value));setAllowOverlap(false)}}/>
          {(['bay','worker'] as const).map(kind=><div className="field" key={kind}><span>{ru.planning[kind]}</span>
            <Dropdown label={ru.planning[kind]} disabled={!resourcesReady} value={(kind==='bay'?bayId:workerId)??''}
              options={[{value:'',label:ru.planning.unassigned},...resources.filter(item=>item.kind===kind&&(!item.archived||item.id===(kind==='bay'?bayId:workerId))).map(item=>({value:item.id!,label:item.name+(item.archived?' · '+ru.planning.archived:'')}))]}
              onChange={value=>{if(kind==='bay')setBayId(Number(value)||null);else setWorkerId(Number(value)||null);setAllowOverlap(false)}}/>
          </div>)}
          <CatalogPicker label="Найти клиента" value={clientId?.toString()??''} options={clients.map(item=>({id:String(item.id),name:item.name,aliases:[item.phone],detail:formatPhone(item.phone)}))}
            onSelect={id=>{const found=clients.find(item=>String(item.id)===id);if(found){setClientId(found.id);setName(found.name);setPhone(formatPhone(found.phone));setPlate('');setGeneration('');setOrderId(null)}}} onBlur={()=>{}}/>
          <Field label="ФИО" readOnly={!!seed} required value={name} onChange={e=>setName(e.target.value)}/>
          <Field label="Телефон" readOnly={!!seed} inputMode="tel" required value={phone} onChange={e=>{setPhone(formatPhone(e.target.value));setClientId(undefined);setOrderId(null)}}/>
          <label className="field"><span>Комментарий</span><textarea value={comment} onChange={e=>setComment(e.target.value)}/></label>
        </div>
        <div className="inventory-form">
          {!seed&&!!vehicles.filter(v=>v.clientId===clientId).length&&<div className="field"><span>Автомобили клиента</span>
            <Dropdown label="Автомобили клиента" value={selectedVehicle?.id??''} disabled={busy}
              options={[{value:'',label:'Другой автомобиль'},...vehicles.filter(v=>v.clientId===clientId).map(v=>({value:v.id,label:formatPlate(v.plate)}))]}
              onChange={value=>{const found=vehicles.find(v=>v.id===Number(value));setPlate(found?formatPlate(found.plate):'');setGeneration(found?.generationId??'');setOrderId(null)}}/>
          </div>}
          <Field label="Госномер" readOnly={!!seed} required value={plate} onChange={e=>{setPlate(formatPlate(e.target.value));setGeneration('');setOrderId(null)}}/>
          {selectedVehicle ? <p className="order-muted">Автомобиль найден в базе.</p> : <>
            <CatalogPicker label="Марка" options={brands?.options??[]} value={brand} onSelect={id=>{setBrand(id);setModel('');setGeneration('')}} onBlur={()=>{}}/>
            <CatalogPicker label="Модель" disabled={!brand} options={models?.options??[]} value={model} onSelect={id=>{setModel(id);setGeneration('')}} onBlur={()=>{}}/>
            <CatalogPicker label="Поколение" disabled={!model} options={generations?.options??[]} value={generation} onSelect={setGeneration} onBlur={()=>{}}/>
          </>}
          <div className="field"><span>Связанный заказ</span>
            <Dropdown label="Связанный заказ" value={orderId??''} disabled={busy||!!seed} onChange={value=>setOrderId(Number(value)||null)}
              options={[{value:'',label:'Без заказа'},...availableOrders.map(order=>({value:order.id,label:'Заказ №'+order.id}))]}/>
          </div>
                    {!seed&&!orderId&&<label><input type="checkbox" checked={createOrder} onChange={e=>setCreateOrder(e.target.checked)}/> {ru.planning.createOrder}</label>}
          {collision&&<p className="order-warning">{ru.planning.conflict}</p>}
          <label><input type="checkbox" checked={allowOverlap} onChange={e=>setAllowOverlap(e.target.checked)}/> {ru.planning.allowOverlap}</label>
          {error&&<p role="alert" className="order-error">{error}</p>}
          <div className="inventory-controls"><Button type="submit">Сохранить запись</Button>
            {entry?.orderId&&!seed&&<Button ghost onClick={()=>onOrder(entry.orderId!)}>Открыть заказ</Button>}
            {entry&&<Button ghost onClick={()=>setDeleting(true)}>Удалить запись</Button>}</div>
        </div>
      </fieldset>
    </form>
    {deleting&&entry&&<Modal open title="Удалить запись?" onChange={open=>{if(!open)setDeleting(false)}}>
      <Button onClick={()=>{setDeleting(false);void appointments.remove(entry.id).then(onSaved,()=>setError('Не удалось удалить запись.'))}}>Удалить</Button>
    </Modal>}
  </Modal>
}
