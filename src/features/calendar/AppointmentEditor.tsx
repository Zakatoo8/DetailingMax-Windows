import { useState,type FormEvent } from 'react'
import { Button,Field,Modal } from '../../components/ui'
import { appointments,type Appointment } from '../../db/appointments'
import type { Client,Vehicle } from '../../db/records'
import type { OrderSummary } from '../../db/orders'
import { formatPhone,isValidPhone,normalizePhone } from '../../lib/phone'
import { formatPlate,isValidPlate,normalizePlate } from '../../lib/plate'
import { CatalogPicker } from '../orders/CatalogPicker'
import { useCatalogOptions } from '../orders/use-order-catalog'
import { localDate,localTime,overlaps } from './date'

export function AppointmentEditor({entry,day,entries,clients,vehicles,orders,onClose,onSaved,onOrder}:{
  entry?:Appointment;day:Date;entries:Appointment[];clients:Client[];vehicles:Vehicle[];orders:OrderSummary[]
  onClose:()=>void;onSaved:()=>void;onOrder:(id:number)=>void
}){
  const start=entry?new Date(entry.startsAt):day
  const [date,setDate]=useState(localDate(start))
  const [time,setTime]=useState(entry?localTime(start):'09:00')
  const [duration,setDuration]=useState(entry?.durationMinutes??60)
  const [name,setName]=useState(entry?.name??'')
  const [phone,setPhone]=useState(entry?formatPhone(entry.phone):'')
  const [plate,setPlate]=useState(entry?formatPlate(entry.plate):'')
  const [clientId,setClientId]=useState(entry?.clientId)
  const [brand,setBrand]=useState('')
  const [model,setModel]=useState('')
  const [generation,setGeneration]=useState(entry?.generationId??'')
  const [orderId,setOrderId]=useState(entry?.orderId??null)
  const [comment,setComment]=useState(entry?.comment??'')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [deleting,setDeleting]=useState(false)
  const brands=useCatalogOptions(null)
  const models=useCatalogOptions(brand||undefined)
  const generations=useCatalogOptions(model||undefined)
  const selectedVehicle=vehicles.find(v=>v.plate===normalizePlate(plate))
  const selectedGeneration=selectedVehicle?.generationId??generation
  const startDate=new Date(date+'T'+time)
  const collision=entries.some(item=>item.id!==entry?.id&&overlaps(startDate,duration,new Date(item.startsAt),item.durationMinutes))
  const availableOrders=orders.filter(order=>normalizePlate(plate)===order.plate&&normalizePhone(phone)===order.phone)
  async function save(event:FormEvent){
    event.preventDefault()
    if(busy)return
    if(!name.trim()||!isValidPhone(phone)||!isValidPlate(plate)||!selectedGeneration||!Number.isFinite(startDate.getTime())||!Number.isInteger(duration)||duration<1||duration>1440){
      setError('Проверьте дату, клиента и автомобиль.');return
    }
    setBusy(true)
    try{
      await appointments.save({id:entry?.id,startsAt:startDate.toISOString(),durationMinutes:duration,
        name,phone:normalizePhone(phone),plate:normalizePlate(plate),generationId:selectedGeneration,
        orderId:availableOrders.some(order=>order.id===orderId)?orderId:null,comment})
      onSaved()
    }catch(error){setError(typeof error==='string'?error:'Не удалось сохранить запись.')}
    finally{setBusy(false)}
  }
  return <Modal open title={entry?'Запись в календаре':'Новая запись'} onChange={open=>{if(!open&&!busy)onClose()}}>
    <form className="new-order-form calendar-editor" onSubmit={save}>
      <fieldset disabled={busy} className="order-columns">
        <div className="inventory-form">
          <div className="calendar-fields">
            <Field label="Дата" type="date" required value={date} onChange={e=>setDate(e.target.value)}/>
            <Field label="Время" type="time" required value={time} onChange={e=>setTime(e.target.value)}/>
            <Field label="Длительность, мин" type="number" min="1" max="1440" value={duration} onChange={e=>setDuration(Number(e.target.value))}/>
          </div>
          <CatalogPicker label="Найти клиента" value={clientId?.toString()??''} options={clients.map(item=>({id:String(item.id),name:item.name,aliases:[item.phone],detail:formatPhone(item.phone)}))}
            onSelect={id=>{const found=clients.find(item=>String(item.id)===id);if(found){setClientId(found.id);setName(found.name);setPhone(formatPhone(found.phone));setPlate('');setGeneration('');setOrderId(null)}}} onBlur={()=>{}}/>
          <Field label="ФИО" required value={name} onChange={e=>setName(e.target.value)}/>
          <Field label="Телефон" inputMode="tel" required value={phone} onChange={e=>{setPhone(formatPhone(e.target.value));setClientId(undefined);setOrderId(null)}}/>
          <label className="field"><span>Комментарий</span><textarea value={comment} onChange={e=>setComment(e.target.value)}/></label>
        </div>
        <div className="inventory-form">
          {!!vehicles.filter(v=>v.clientId===clientId).length&&<label className="field"><span>Автомобили клиента</span>
            <select value={selectedVehicle?.id??''} onChange={e=>{const found=vehicles.find(v=>v.id===Number(e.target.value));setPlate(found?formatPlate(found.plate):'');setGeneration(found?.generationId??'');setOrderId(null)}}>
              <option value="">Другой автомобиль</option>{vehicles.filter(v=>v.clientId===clientId).map(v=><option key={v.id} value={v.id}>{formatPlate(v.plate)}</option>)}</select></label>}
          <Field label="Госномер" required value={plate} onChange={e=>{setPlate(formatPlate(e.target.value));setGeneration('');setOrderId(null)}}/>
          {selectedVehicle ? <p className="order-muted">Автомобиль найден в базе.</p> : <>
            <CatalogPicker label="Марка" options={brands?.options??[]} value={brand} onSelect={id=>{setBrand(id);setModel('');setGeneration('')}} onBlur={()=>{}}/>
            <CatalogPicker label="Модель" disabled={!brand} options={models?.options??[]} value={model} onSelect={id=>{setModel(id);setGeneration('')}} onBlur={()=>{}}/>
            <CatalogPicker label="Поколение" disabled={!model} options={generations?.options??[]} value={generation} onSelect={setGeneration} onBlur={()=>{}}/>
          </>}
          <label className="field"><span>Связанный заказ</span><select value={orderId??''} onChange={e=>setOrderId(Number(e.target.value)||null)}>
            <option value="">Без заказа</option>{availableOrders.map(order=><option key={order.id} value={order.id}>Заказ №{order.id}</option>)}</select></label>
          {collision&&<p className="order-warning">На это время уже есть запись. Сохранение доступно.</p>}
          {error&&<p role="alert" className="order-error">{error}</p>}
          <div className="inventory-controls"><Button type="submit">Сохранить запись</Button>
            {entry?.orderId&&<Button ghost onClick={()=>onOrder(entry.orderId!)}>Открыть заказ</Button>}
            {entry&&<Button ghost onClick={()=>setDeleting(true)}>Удалить запись</Button>}</div>
        </div>
      </fieldset>
    </form>
    {deleting&&entry&&<Modal open title="Удалить запись?" onChange={open=>{if(!open)setDeleting(false)}}>
      <Button onClick={()=>{setDeleting(false);void appointments.remove(entry.id).then(onSaved,()=>setError('Не удалось удалить запись.'))}}>Удалить</Button>
    </Modal>}
  </Modal>
}
