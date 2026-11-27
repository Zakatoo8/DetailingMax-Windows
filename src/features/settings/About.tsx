import { useEffect,useRef,useState } from 'react'
import { Button } from '../../components/ui'
import { preferences } from '../../db/preferences'
import { ru } from '../../i18n/ru'
import { useBackupStatus } from './use-backup-status'

const copy=ru.about

export function About({onDiagnostics}:{onDiagnostics:()=>void}){
  const backup=useBackupStatus()
  const [info,setInfo]=useState<{version:string;path:string}>()
  const [error,setError]=useState('')
  const clicks=useRef({count:0,last:0})
  useEffect(()=>{
    let live=true
    preferences.info().then(info=>{if(live)setInfo(info)},()=>{if(live)setError(copy.openError)})
    return()=>{live=false}
  },[])
  function onVersionClick(){
    const now=performance.now()
    const count=now-clicks.current.last<650?clicks.current.count+1:1
    clicks.current={count:count===5?0:count,last:now}
    if(count===5)onDiagnostics()
  }
  async function open(location:'data'|'backup'){
    setError('')
    try{await preferences.openAppFolder(location)}
    catch{setError(copy.openError)}
  }
  return <section className="about-card" aria-label={copy.title}>
    <div className="about-mark" aria-hidden="true">DM</div>
    <h2>DetailingMax</h2>
    <button type="button" onClick={onVersionClick} className="about-version">{copy.version(info?.version??'—')}</button>
    <p className="about-credit">{copy.developer}</p>
    <p className="about-credit">{copy.customer}</p>
    <p className="about-subtitle">{copy.custom}</p>
    <div className="about-folders">
      <div><div><strong>{copy.data}</strong><small>{info?.path??'—'}</small></div><Button ghost onClick={()=>void open('data')}>{copy.open}</Button></div>
      <div><div><strong>{copy.backups}</strong><small>{backup?.actualDirectory??'—'}</small></div><Button ghost onClick={()=>void open('backup')}>{copy.open}</Button></div>
    </div>
    {error&&<p className="order-error" role="alert">{error}</p>}
  </section>
}
