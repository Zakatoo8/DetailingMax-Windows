import { ListSkeleton } from '../../components/ui/ListSkeleton'
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect,useMemo,useRef,useState } from 'react'
import { Controller,useForm } from 'react-hook-form'
import { useCloseDraft } from '../../app/app-close'
import { useIntroCascade } from '../../app/intro-motion'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Button,Field,Modal,OrderPlate,Toast } from '../../components/ui'
import { Dropdown } from '../../components/ui/Dropdown'
import { clients } from '../../db/clients'
import { vehicles } from '../../db/vehicles'
import { orders,type OrderSummary } from '../../db/orders'
import type { Client,Vehicle } from '../../db/records'
import { formatGeneration } from '../../lib/catalog'
import { formatMoney } from '../../lib/money'
import { formatPhone,normalizePhone } from '../../lib/phone'
import { displayPlate,formatPlate } from '../../lib/plate'
import { ru } from '../../i18n/ru'
import { CatalogPicker } from '../orders/CatalogPicker'
import { useCatalogOptions } from '../orders/use-order-catalog'
import { clientFields,type ClientFields,vehicleFieldsForEdit,type VehicleFields } from './client-form'
import { clientSummaries,matchesClient,type ClientSummary } from './client-list'
import './clients.css'

export type ClientPrefill={client:Client;vehicles:Vehicle[]}
const copy=ru.clientsScreen
const status={planned:6,in_progress:0,ready:1,archived:2} as const
const generationText=(vehicle:Vehicle)=>vehicle.yearFrom===null?vehicle.generation:formatGeneration({name:vehicle.generation,yearFrom:vehicle.yearFrom,yearTo:vehicle.yearTo})

export function Clients({revision,onOrder,onNew,targetId,onTargetHandled}:{revision:number;targetId?:number;onTargetHandled:()=>void;onOrder:(order:OrderSummary)=>void;onNew:(prefill:ClientPrefill)=>void}){
  const [entries,setEntries]=useState<ClientSummary[]>()
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState('date')
  const [selected,setSelected]=useState<ClientSummary>()
  const [creating,setCreating]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [localRevision,refresh]=useState(0)
  const scroller=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let alive=true
    Promise.all([clients.list(),vehicles.list(),orders.summaries()]).then(([a,b,c])=>{
      if(alive){setEntries(clientSummaries(a,b,c));setError('')}
    },()=>{if(alive)setError(copy.loadError)})
    return()=>{alive=false}
  },[revision,localRevision])
  useEffect(()=>{if(notice){const timer=setTimeout(()=>setNotice(''),2200);return()=>clearTimeout(timer)}},[notice])
  useEffect(()=>{if(targetId!==undefined&&entries){setSelected(entries.find(entry=>entry.client.id===targetId));onTargetHandled()}},[targetId,entries,onTargetHandled])
  const filtered=useMemo(()=>(entries??[]).filter(entry=>matchesClient(entry,query)).sort((a,b)=>
    Number(a.client.archived)-Number(b.client.archived)
    ||(sort==='total'?b.total-a.total:sort==='date'?(b.orders[0]?.receivedAt??'').localeCompare(a.orders[0]?.receivedAt??''):0)
    ||a.client.name.localeCompare(b.client.name,'ru')),[entries,query,sort])
  const virtual=filtered.length>75
  const intro=useIntroCascade('clients',!!entries)
  const rows=useVirtualizer({count:filtered.length,getScrollElement:()=>scroller.current,estimateSize:()=>69,overscan:7,enabled:virtual})
  function saved(message:string){setCreating(false);setSelected(undefined);setNotice(message);refresh(value=>value+1)}
  function row(entry:ClientSummary,index:number){
    const activeVehicles=entry.vehicles.filter(vehicle=>!vehicle.archived)
    return <button className="client-row" key={entry.client.id} onClick={()=>setSelected(entry)}
      {...(!virtual && intro.row(index))} data-archived={entry.client.archived}>
      <i>{entry.client.name[0]?.toUpperCase()}</i>
      <div><strong>{entry.client.name}</strong><small>{formatPhone(entry.client.phone)} · {activeVehicles.map(vehicle=>displayPlate(vehicle.plate)).join(', ')||copy.noVehicle}</small></div>
      <span className="client-row-meta">{entry.client.archived&&<em>{copy.archived}</em>}{copy.orders(entry.orders.length)}</span>
      <b>{formatMoney(entry.total)}</b></button>
  }
  return <div className="clients-page">
    <div className="cars-header"><h1>{copy.title}</h1><input className="cars-search" aria-label={copy.searchLabel} placeholder={copy.search}
      value={query} onChange={event=>{intro.stop();setQuery(event.target.value);scroller.current?.scrollTo(0,0)}}/>
      <Dropdown label={copy.sortLabel} value={sort} onChange={value=>{intro.stop();setSort(value);scroller.current?.scrollTo(0,0)}}
        options={[{value:'date',label:copy.sortDate},{value:'total',label:copy.sortTotal},{value:'name',label:copy.sortName}]}/>
      <Button onClick={()=>setCreating(true)}>{copy.newClient}</Button></div>
    <div className="list-feedback">{error&&<p role="alert" className="order-error">{error}</p>}</div>
    <div className="inventory-scroll" ref={scroller} aria-busy={!entries&&!error}>{!entries&&!error?<ListSkeleton rowClassName="client-row" />:!filtered.length&&!error?<div className="empty-state">
      {query.trim()?copy.noMatches:copy.empty}</div>
      :virtual?<div style={{height:rows.getTotalSize(),position:'relative'}}>{rows.getVirtualItems().map(item=><div key={filtered[item.index].client.id} data-index={item.index}
        ref={rows.measureElement} className="inventory-virtual-row"
        style={{position:'absolute',top:item.start,width:'100%'}}>{row(filtered[item.index],item.index)}</div>)}</div>:filtered.map(row)}</div>
    {creating&&<ClientEditor onClose={()=>setCreating(false)} onSaved={()=>saved(copy.clientSaved)}/>}
    {selected&&<ClientCard entry={selected} onClose={()=>setSelected(undefined)} onSaved={saved}
      onOrder={order=>{setSelected(undefined);onOrder(order)}} onNew={draft=>{setSelected(undefined);onNew(draft)}}/>}
    {notice&&<Toast>{notice}</Toast>}
  </div>
}

function ClientEditor({onClose,onSaved}:{onClose:()=>void;onSaved:()=>void}){
  const {register,control,handleSubmit,getValues,reset,formState:{errors,isSubmitting,isDirty}}=useForm<ClientFields>({
    resolver:zodResolver(clientFields),defaultValues:{name:'',phone:'',notes:''},mode:'onSubmit',reValidateMode:'onChange',
  })
  const [saveError,setSaveError]=useState('')
  const draft = useCloseDraft({ id:'client:new', dirty:isDirty, busy:isSubmitting, read:()=>getValues(),
    restore:values=>reset(values,{keepDefaultValues:true}) })
  const submit=handleSubmit(async values=>{
    setSaveError('')
    try{await clients.save({...values,phone:normalizePhone(values.phone)});await draft.clear();onSaved()}
    catch(error){setSaveError(typeof error==='string'?error:copy.saveError)}
  })
  return <Modal open title={copy.newClient} className="client-editor" onChange={open=>{if(!open&&!isSubmitting)onClose()}}>
    <form className="inventory-form" onSubmit={event=>void submit(event)} noValidate><fieldset disabled={isSubmitting}>
      <Field label={ru.newOrder.name} {...register('name')} autoComplete="off" aria-invalid={!!errors.name}/>
      {errors.name&&<p className="order-error">{errors.name.message}</p>}
      <Controller name="phone" control={control} render={({field})=><Field label={ru.newOrder.phone} value={field.value} ref={field.ref}
        inputMode="tel" autoComplete="off" aria-invalid={!!errors.phone} onBlur={field.onBlur} onChange={event=>field.onChange(formatPhone(event.target.value))}/>}/>
      {errors.phone&&<p className="order-error">{errors.phone.message}</p>}
      <label className="field"><span>{copy.notes}</span><textarea {...register('notes')} aria-invalid={!!errors.notes}/></label>
      {errors.notes&&<p className="order-error">{errors.notes.message}</p>}
      {saveError&&<p role="alert" className="order-error">{saveError}</p>}
      {draft.notice}
      <div className="inventory-controls"><Button ghost onClick={onClose}>{copy.cancel}</Button><Button type="submit">{copy.saveClient}</Button></div>
    </fieldset></form>
  </Modal>
}

function ClientCard({entry,onClose,onSaved,onOrder,onNew}:{
  entry:ClientSummary;onClose:()=>void;onSaved:(message:string)=>void;onOrder:(order:OrderSummary)=>void;onNew:(prefill:ClientPrefill)=>void
}){
  const {register,control,handleSubmit,getValues,reset,formState:{errors,isSubmitting,isDirty}}=useForm<ClientFields>({
    resolver:zodResolver(clientFields),defaultValues:{name:entry.client.name,phone:formatPhone(entry.client.phone),notes:entry.client.notes},
  })
  const [vehicleEditor,setVehicleEditor]=useState<Vehicle|null|undefined>()
  const [confirm,setConfirm]=useState(false)
  const [error,setError]=useState('')
  const activeVehicles=entry.vehicles.filter(vehicle=>!vehicle.archived)
  const draft = useCloseDraft({ id:'client:'+entry.client.id, dirty:isDirty, busy:isSubmitting, read:()=>getValues(),
    restore:values=>reset(values,{keepDefaultValues:true}) })
  const submit=handleSubmit(async values=>{
    setError('')
    try{await clients.save({id:entry.client.id,...values,phone:normalizePhone(values.phone)});await draft.clear();onSaved(copy.clientSaved)}
    catch(reason){setError(typeof reason==='string'?reason:copy.saveError)}
  })
  async function dispose(){
    setConfirm(false);setError('')
    try{const outcome=await clients.dispose(entry.client.id);onSaved(outcome==='archived'?copy.recordArchived:copy.recordDeleted)}
    catch(reason){setError(typeof reason==='string'?reason:copy.actionError)}
  }
  async function restore(){
    setError('')
    try{await clients.restore(entry.client.id);onSaved(copy.clientSaved)}catch(reason){setError(typeof reason==='string'?reason:copy.actionError)}
  }
  return <>
    <Modal open title={entry.client.name} className="client-card-modal" onChange={open=>{if(!open&&!isSubmitting)onClose()}}>
      <form onSubmit={event=>void submit(event)} noValidate><div className="order-columns">
        <div className="inventory-form"><fieldset disabled={isSubmitting||entry.client.archived}>
          <Field label={ru.newOrder.name} {...register('name')} aria-invalid={!!errors.name}/>
          {errors.name&&<p className="order-error">{errors.name.message}</p>}
          <Controller name="phone" control={control} render={({field})=><Field label={ru.newOrder.phone} value={field.value} ref={field.ref}
            inputMode="tel" aria-invalid={!!errors.phone} onBlur={field.onBlur} onChange={event=>field.onChange(formatPhone(event.target.value))}/>}/>
          {errors.phone&&<p className="order-error">{errors.phone.message}</p>}
          <label className="field"><span>{copy.notes}</span><textarea {...register('notes')} aria-invalid={!!errors.notes}/></label>
          {draft.notice}
          {errors.notes&&<p className="order-error">{errors.notes.message}</p>}
          <div className="inventory-controls"><Button type="submit">{copy.saveClient}</Button>
            <Button ghost onClick={()=>onNew({client:entry.client,vehicles:activeVehicles})}>{copy.newOrder}</Button>
            <Button ghost onClick={()=>setVehicleEditor(null)}>{copy.addVehicle}</Button></div>
        </fieldset>
          {entry.client.archived?<Button onClick={()=>void restore()}>{copy.restore}</Button>:<Button ghost onClick={()=>setConfirm(true)}>{copy.archiveOrDelete}</Button>}
          {error&&<p role="alert" className="order-error">{error}</p>}
        </div>
        <div className="client-summary">
          <div className="client-total"><span>{copy.total}</span><strong>{formatMoney(entry.total)}</strong>{entry.client.archived&&<em>{copy.archived}</em>}</div>
          <h3>{copy.vehicles}</h3>
          <div className="client-vehicles">{entry.vehicles.map(vehicle=><button type="button" className="client-vehicle" data-archived={vehicle.archived}
            key={vehicle.id} onClick={()=>setVehicleEditor(vehicle)}><OrderPlate value={vehicle.plate}/><span><strong>{vehicle.brand} {vehicle.model}</strong>
              <small>{generationText(vehicle)}</small></span>{vehicle.archived&&<em>{copy.archived}</em>}</button>)}</div>
          {!entry.vehicles.length&&<p className="order-muted">{copy.noVehicles}</p>}
          <h3>{copy.history} · {formatMoney(entry.total)}</h3>
          {entry.orders.map(order=><button key={order.id} type="button" className="client-history" onClick={()=>onOrder(order)}>
            {new Date(order.receivedAt).toLocaleDateString('ru-RU')} · {ru.statuses[status[order.status]]} · {formatMoney(order.total)}</button>)}
          {!entry.orders.length&&<p className="order-muted">{copy.noOrders}</p>}
        </div>
      </div></form>
    </Modal>
    {vehicleEditor!==undefined&&<VehicleEditor client={entry.client} vehicle={vehicleEditor??undefined}
      orders={vehicleEditor?entry.orders.filter(order=>order.vehicleId===vehicleEditor.id):[]}
      onClose={()=>setVehicleEditor(undefined)} onOrder={onOrder} onSaved={onSaved}/>}
    {confirm&&<Modal open title={copy.archiveClientTitle} className="inventory-modal" onChange={open=>{if(!open)setConfirm(false)}}>
      <p>{copy.archiveClientText}</p><div className="inventory-controls"><Button ghost onClick={()=>setConfirm(false)}>{copy.cancel}</Button>
        <Button onClick={()=>void dispose()}>{copy.confirm}</Button></div>
    </Modal>}
  </>
}

function VehicleEditor({client,vehicle,orders,onClose,onSaved,onOrder}:{
  client:Client;vehicle?:Vehicle;orders:OrderSummary[];onClose:()=>void;onSaved:(message:string)=>void;onOrder:(order:OrderSummary)=>void
}){
  const parts=vehicle?.generationId.split('/')??[]
  const originalPlate=vehicle ? displayPlate(vehicle.plate) : undefined
  const {register,control,setValue,resetField,handleSubmit,watch,getValues,reset,formState:{errors,isSubmitting,isDirty}}=useForm<VehicleFields>({
    resolver:zodResolver(vehicleFieldsForEdit(originalPlate)),defaultValues:{brandId:parts[0]??'',modelId:parts.length>1?parts.slice(0,2).join('/'):'',
      generationId:vehicle?.generationId??'',plate:originalPlate??'',notes:vehicle?.notes??''},
  })
  const brandId=watch('brandId')||undefined
  const draft = useCloseDraft({ id:'vehicle:'+client.id+':'+(vehicle?.id??'new'), dirty:isDirty, busy:isSubmitting, read:()=>getValues(),
    restore:values=>reset(values,{keepDefaultValues:true}) })
  const modelId=watch('modelId')||undefined
  const brands=useCatalogOptions(null)
  const models=useCatalogOptions(brandId)
  const generations=useCatalogOptions(modelId)
  const [confirm,setConfirm]=useState(false)
  const [error,setError]=useState('')
  function select(field:'brandId'|'modelId'|'generationId',value:string){
    setValue(field,value,{shouldDirty:true,shouldValidate:true})
    if(field==='brandId'){resetField('modelId',{defaultValue:''});resetField('generationId',{defaultValue:''})}
    if(field==='modelId')resetField('generationId',{defaultValue:''})
  }
  const submit=handleSubmit(async values=>{
    setError('')
    try {
      await vehicles.save({id:vehicle?.id,clientId:client.id,generationId:values.generationId,
        plate:values.plate===originalPlate ? undefined : values.plate,notes:values.notes})
      await draft.clear()
      onSaved(copy.vehicleSaved)
    }
    catch(reason){setError(typeof reason==='string'?reason:copy.saveError)}
  })
  async function dispose(){
    if(!vehicle)return
    setConfirm(false);setError('')
    try{const outcome=await vehicles.dispose(vehicle.id);onSaved(outcome==='archived'?copy.recordArchived:copy.recordDeleted)}
    catch(reason){setError(typeof reason==='string'?reason:copy.actionError)}
  }
  async function restore(){
    if(!vehicle)return
    setError('')
    try{await vehicles.restore(vehicle.id);onSaved(copy.vehicleSaved)}catch(reason){setError(typeof reason==='string'?reason:copy.actionError)}
  }
  const locked=!!vehicle?.archived||client.archived
  return <>
    <Modal open title={vehicle?copy.editVehicle:copy.addVehicle} className="vehicle-editor" onChange={open=>{if(!open&&!isSubmitting)onClose()}}>
      <form onSubmit={event=>void submit(event)} noValidate><div className="order-columns">
        <div className="inventory-form"><div className="client-owner"><small>{copy.owner}</small><strong>{client.name}</strong><span>{formatPhone(client.phone)}</span></div>
          <fieldset disabled={isSubmitting||locked}>
            <div className="order-car-fields">{([
              ['brandId',ru.newOrder.brand,brands,false],['modelId',ru.newOrder.model,models,!brandId],['generationId',ru.newOrder.generation,generations,!modelId],
            ] as const).map(([field,label,state,disabled])=><Controller key={field} name={field} control={control} render={({field:controller})=><CatalogPicker
              label={label} value={controller.value} options={state?.options??[]} disabled={disabled} error={errors[field]?.message}
              onSelect={value=>select(field,value)} onBlur={controller.onBlur}/>}/>)}
              <Controller name="plate" control={control} render={({field})=><Field label={ru.newOrder.plate} {...field} aria-invalid={!!errors.plate}
                onChange={event=>field.onChange(formatPlate(event.target.value))}/>}/>
            </div>
            {watch('generationId').endsWith('/unknown')&&<p className="order-muted">{copy.confirmGeneration}</p>}
            <label className="field"><span>{copy.vehicleNotes}</span><textarea {...register('notes')} aria-invalid={!!errors.notes}/></label>
            {draft.notice}
            {errors.notes&&<p className="order-error">{errors.notes.message}</p>}
            <div className="inventory-controls"><Button ghost onClick={onClose}>{copy.cancel}</Button><Button type="submit">{copy.saveVehicle}</Button></div>
          </fieldset>
          {vehicle&&!vehicle.archived&&!client.archived&&<Button ghost onClick={()=>setConfirm(true)}>{copy.archiveOrDelete}</Button>}
          {vehicle?.archived&&!client.archived&&<Button onClick={()=>void restore()}>{copy.restore}</Button>}
          {error&&<p role="alert" className="order-error">{error}</p>}
        </div>
        <div><h3>{copy.history} · {formatMoney(orders.reduce((sum,order)=>sum+order.total,0))}</h3>
          {orders.map(order=><button key={order.id} type="button" className="client-history" onClick={()=>onOrder(order)}>
            {new Date(order.receivedAt).toLocaleDateString('ru-RU')} · {ru.statuses[status[order.status]]} · {formatMoney(order.total)}</button>)}
          {!orders.length&&<p className="order-muted">{copy.noOrders}</p>}
        </div>
      </div></form>
    </Modal>
    {confirm&&<Modal open title={copy.archiveVehicleTitle} className="inventory-modal" onChange={open=>{if(!open)setConfirm(false)}}>
      <p>{copy.archiveVehicleText}</p><div className="inventory-controls"><Button ghost onClick={()=>setConfirm(false)}>{copy.cancel}</Button>
        <Button onClick={()=>void dispose()}>{copy.confirm}</Button></div>
    </Modal>}
  </>
}
