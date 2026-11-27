import { useEffect,useState,type FormEvent } from 'react'
import { Button,Field,Modal } from '../../components/ui'
import { preferences } from '../../db/preferences'
import type { CatalogEntry } from '../../db/records'
import { vehicles } from '../../db/vehicles'
import { searchCatalog,formatGeneration } from '../../lib/catalog'

export function CatalogSettings(){
  const [branch,setBranch]=useState<CatalogEntry[]>([])
  const [items,setItems]=useState<CatalogEntry[]>([])
  const [query,setQuery]=useState('')
  const [adding,setAdding]=useState(false)
  const [deleting,setDeleting]=useState<CatalogEntry>()
  const [error,setError]=useState('')
  const [localError,setLocalError]=useState('')
  const [revision,refresh]=useState(0)
  const parent=branch.at(-1)
  useEffect(()=>{
    let live=true
    vehicles.catalogChildren(parent?.id??null).then(result=>{if(live){setItems(result);setError('')}},()=>{if(live)setError('Не удалось загрузить справочник.')})
    return()=>{live=false}
  },[parent,revision])
  async function add(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    const numeric=(key:string)=>form.get(key)?Number(form.get(key)):null
    try{
      await preferences.addCatalog({parentId:parent?.id??null,name:String(form.get('name')??''),yearFrom:numeric('from'),yearTo:numeric('to')})
      setAdding(false);refresh(n=>n+1)
    }catch(e){setLocalError(typeof e==='string'?e:'Не удалось добавить позицию.')}
  }
  const label=parent?.kind==='model'?'Добавить поколение':parent?.kind==='brand'?'Добавить модель':'Добавить марку'
  return <section className="inventory-page">
    <div className="inventory-controls">
      <Button ghost onClick={()=>{setBranch([]);setQuery('')}}>Марки</Button>
      {branch.map((item,i)=><Button ghost key={item.id} onClick={()=>{setBranch(branch.slice(0,i+1));setQuery('')}}>{item.name}</Button>)}
      <Button onClick={()=>{setAdding(true);setLocalError('')}}>{label}</Button></div>
    <Field label="Поиск по разделу" value={query} onChange={e=>setQuery(e.target.value)}/>
    {error&&<p role="alert" className="order-error">{error}</p>}
    <div className="inventory-scroll">{searchCatalog(items,query).map(item=><div className="settings-tile" key={item.id}>
      {item.kind==='generation'?<span>{item.yearFrom===null?item.name:formatGeneration({name:item.name,yearFrom:item.yearFrom,yearTo:item.yearTo})}</span>
        :<button onClick={()=>{setBranch([...branch,item]);setQuery('')}}>{item.name} ›</button>}
      <Button ghost onClick={()=>setDeleting(item)}>Удалить</Button></div>)}</div>
    {adding&&<Modal open title={label} className="inventory-modal" onChange={setAdding}>
      <form className="inventory-form" onSubmit={add}>
        <Field label="Название" name="name" required maxLength={80}/>
        {parent?.kind==='model'&&<><Field label="Начало выпуска" name="from" type="number" required min="1886" max="2199"/>
          <Field label="Окончание выпуска" name="to" type="number" min="1886" max="2199"/></>}
        {localError&&<p role="alert" className="order-error">{localError}</p>}
        <Button type="submit">Сохранить</Button>
      </form></Modal>}
    {deleting&&<Modal open title="Удалить позицию справочника?" onChange={open=>{if(!open)setDeleting(undefined)}} className="inventory-modal">
      <p>{deleting.name}</p><div className="inventory-controls"><Button ghost onClick={()=>setDeleting(undefined)}>Отмена</Button>
        <Button onClick={()=>{void preferences.removeCatalog(deleting.id).then(()=>refresh(n=>n+1),e=>setError(String(e)));setDeleting(undefined)}}>Удалить</Button></div></Modal>}
  </section>
}
