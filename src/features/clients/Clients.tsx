import { Dropdown } from '../../components/ui/Dropdown'
import { useEffect,useMemo,useRef,useState,type FormEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Button,Field,Modal,OrderPlate } from '../../components/ui'
import { clients } from '../../db/clients'
import { vehicles } from '../../db/vehicles'
import { orders,type OrderSummary } from '../../db/orders'
import type { Client,Vehicle } from '../../db/records'
import { formatMoney } from '../../lib/money'
import { formatPhone,isValidPhone,normalizePhone } from '../../lib/phone'
import { ru } from '../../i18n/ru'
import { clientSummaries,matchesClient,type ClientSummary } from './client-list'
import './clients.css'

export type ClientPrefill={client:Client;vehicles:Vehicle[]}

export function Clients({revision,onOrder,onNew,targetId,onTargetHandled}:{revision:number;targetId?:number;onTargetHandled:()=>void;onOrder:(order:OrderSummary)=>void;onNew:(prefill:ClientPrefill)=>void}){
  const [entries,setEntries]=useState<ClientSummary[]>()
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState('date')
  const [selected,setSelected]=useState<ClientSummary>()
  const [error,setError]=useState('')
  const [localRevision,refresh]=useState(0)
  const scroller=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let alive=true
    Promise.all([clients.list(),vehicles.list(),orders.summaries()]).then(([a,b,c])=>{
      if(alive){setEntries(clientSummaries(a,b,c));setError('')}
    },()=>{if(alive)setError('Не удалось загрузить клиентов.')})
    return()=>{alive=false}
  },[revision,localRevision])
  useEffect(()=>{if(targetId&&entries){setSelected(entries.find(entry=>entry.client.id===targetId));onTargetHandled()}},[targetId,entries,onTargetHandled])
  const filtered=useMemo(()=>(entries??[]).filter(entry=>matchesClient(entry,query)).sort((a,b)=>
    (sort==='total'?b.total-a.total:sort==='date'?(b.orders[0]?.receivedAt??'').localeCompare(a.orders[0]?.receivedAt??''):0)
    || a.client.name.localeCompare(b.client.name,'ru')),[entries,query,sort])
  const virtual=filtered.length>75
  const rows=useVirtualizer({count:filtered.length,getScrollElement:()=>scroller.current,estimateSize:()=>69,overscan:7,enabled:virtual})
  function row(entry:ClientSummary,index:number){
    return <button className="client-row" key={entry.client.id} onClick={()=>setSelected(entry)}
      style={{animationDelay:Math.min(index,5)*45+'ms'}} data-animate={!virtual}>
      <i>{entry.client.name[0]?.toUpperCase()}</i>
      <div><strong>{entry.client.name}</strong><small>{formatPhone(entry.client.phone)} · {entry.vehicles.map(v=>v.plate).join(', ')||'Автомобиль не указан'}</small></div>
      <span>Заказов: {entry.orders.length}</span><b>{formatMoney(entry.total)}</b></button>
  }
  return <div className="clients-page">
    <div className="cars-header"><h1>Клиенты</h1><input className="cars-search" aria-label="Поиск клиентов" placeholder="Имя, телефон или госномер"
      value={query} onChange={e=>{setQuery(e.target.value);scroller.current?.scrollTo(0,0)}}/>
      <Dropdown label="Сортировка клиентов" value={sort} onChange={value=>{setSort(value);scroller.current?.scrollTo(0,0)}}
        options={[{value:'date',label:'Последний заказ'},{value:'total',label:'Общая сумма'},{value:'name',label:'Имя'}]}/></div>
    {error&&<p role="alert" className="order-error">{error}</p>}
    <div className="inventory-scroll" ref={scroller}>{!filtered.length&&!error?<div className="empty-state">
      {!entries?'Загружаем клиентов…':query.trim()?'Ничего не найдено':'Здесь появятся клиенты из заказов и календаря.'}</div>
      :virtual?<div style={{height:rows.getTotalSize(),position:'relative'}}>{rows.getVirtualItems().map(item=><div key={filtered[item.index].client.id}
        style={{position:'absolute',top:item.start,width:'100%'}}>{row(filtered[item.index],item.index)}</div>)}</div>:filtered.map(row)}</div>
    {selected&&<ClientCard entry={selected} onClose={()=>setSelected(undefined)} onSaved={()=>{setSelected(undefined);refresh(n=>n+1)}}
      onOrder={order=>{setSelected(undefined);onOrder(order)}} onNew={draft=>{setSelected(undefined);onNew(draft)}}/>}
  </div>
}

function ClientCard({entry,onClose,onSaved,onOrder,onNew}:{
  entry:ClientSummary;onClose:()=>void;onSaved:()=>void;onOrder:(order:OrderSummary)=>void;onNew:(prefill:ClientPrefill)=>void
}){
  const [name,setName]=useState(entry.client.name)
  const [phone,setPhone]=useState(formatPhone(entry.client.phone))
  const [notes,setNotes]=useState(entry.client.notes)
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState(false)
  const [error,setError]=useState('')
  const status={in_progress:0,ready:1,archived:2} as const
  async function save(event:FormEvent){
    event.preventDefault()
    if(busy)return
    if(!name.trim()||!isValidPhone(phone)){setError('Проверьте ФИО и телефон.');return}
    setBusy(true)
    try{await clients.update(entry.client.id,name,normalizePhone(phone),notes);onSaved()}
    catch(e){setError(typeof e==='string'?e:'Не удалось сохранить клиента.')}
    finally{setBusy(false)}
  }
  return <>
    <Modal open title={entry.client.name} onChange={open=>{if(!open&&!busy)onClose()}}>
      <form onSubmit={save}><fieldset className="order-columns" disabled={busy}>
        <div className="inventory-form">
          <Field label="ФИО" value={name} required onChange={e=>setName(e.target.value)}/>
          <Field label="Телефон" value={phone} required inputMode="tel" onChange={e=>setPhone(formatPhone(e.target.value))}/>
          <label className="field"><span>Заметки</span><textarea value={notes} onChange={e=>setNotes(e.target.value)}/></label>
          <div className="inventory-controls"><Button type="submit">Сохранить клиента</Button>
            <Button ghost onClick={()=>onNew({client:entry.client,vehicles:entry.vehicles})}>Новый заказ</Button></div>
          {!entry.orders.length&&<Button ghost onClick={()=>setConfirm(true)}>Удалить клиента</Button>}
          {error&&<p role="alert" className="order-error">{error}</p>}
        </div>
        <div>
          <h3>Автомобили</h3><div className="inventory-controls">{entry.vehicles.map(v=><OrderPlate key={v.id} value={v.plate}/>)}</div>
          <h3>История заказов · {formatMoney(entry.total)}</h3>
          {entry.orders.map(order=><button key={order.id} type="button" className="client-history" onClick={()=>onOrder(order)}>
            {new Date(order.receivedAt).toLocaleDateString('ru-RU')} · {ru.statuses[status[order.status]]} · {formatMoney(order.total)}</button>)}
          {!entry.orders.length&&<p className="order-muted">Заказов пока нет.</p>}
        </div>
      </fieldset></form>
    </Modal>
    {confirm&&<Modal open title="Удалить клиента?" className="inventory-modal" onChange={open=>{if(!open)setConfirm(false)}}>
      <p>Автомобили и записи этого клиента в календаре тоже будут удалены.</p>
      <div className="inventory-controls"><Button ghost onClick={()=>setConfirm(false)}>Отмена</Button>
        <Button onClick={()=>{setConfirm(false);void clients.remove(entry.client.id).then(onSaved,e=>setError(String(e)))}}>Удалить</Button></div>
    </Modal>}
  </>
}
