import { useEffect,useState } from 'react'
import { Command } from 'cmdk'
import { Modal,tabs,type Tab } from '../../components/ui'
import { preferences,type SearchHit } from '../../db/preferences'
import { ru } from '../../i18n/ru'
import { catalogKeys } from '../../lib/catalog'

const groups={client:'Клиенты',order:'Автомобили',stock:'Склад',special:'Под заказ',service:'Услуги'} as const
type SearchAction='new'|'theme'|Tab
export function CommandSearch({onClose,onAction,onHit}:{onClose:()=>void;onAction:(action:SearchAction)=>void;onHit:(hit:SearchHit)=>void}){
  const [input,setInput]=useState('')
  const [result,setResult]=useState<{input:string;hits:SearchHit[];error:boolean}>()
  const query=input.trim()
  useEffect(()=>{
    if(!query)return
    let alive=true
    const timer=setTimeout(()=>{
      preferences.search(query).then(hits=>{if(alive)setResult({input:query,hits,error:false})},
        ()=>{if(alive)setResult({input:query,hits:[],error:true})})
    },110)
    return()=>{alive=false;clearTimeout(timer)}
  },[query])
  const actions:[SearchAction,string][]=[['new',ru.add],['theme','Сменить тему'],...tabs.map(tab=>[tab,ru.headings[tab]] as [Tab,string])]
  const keys=catalogKeys(query)
  const shown=actions.filter(([,label])=>!keys.length||catalogKeys(label).some(name=>keys.some(key=>name.includes(key))))
  const hits=result?.input===query?result.hits:[]
  return <Modal open title="Быстрый поиск" className="command-panel" onChange={open=>{if(!open)onClose()}}>
    <Command label="Быстрый поиск" shouldFilter={false}>
      <Command.Input aria-label="Поиск по приложению" placeholder="Клиент, госномер, товар или действие" value={input} onValueChange={setInput}/>
      <Command.List>
        {!!shown.length&&<Command.Group heading="Действия">{shown.map(([action,label])=>
          <Command.Item key={action} value={action} onSelect={()=>onAction(action)}>{label}</Command.Item>)}</Command.Group>}
        {Object.entries(groups).map(([kind,label])=>{
          const entries=hits.filter(hit=>hit.kind===kind)
          return entries.length>0&&<Command.Group heading={label} key={kind}>{entries.map(hit=>
            <Command.Item key={hit.id} value={kind+'-'+hit.id} onSelect={()=>onHit(hit)}>
              <span>{hit.name}</span><small>{hit.detail}</small></Command.Item>)}</Command.Group>
        })}
        {query&&!shown.length&&!hits.length&&<Command.Empty>{result?.input!==query?'Ищем…':result.error?'Поиск недоступен.':'Ничего не найдено'}</Command.Empty>}
      </Command.List>
    </Command>
  </Modal>
}
