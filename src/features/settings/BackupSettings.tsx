import { Dropdown } from '../../components/ui/Dropdown'
import { useEffect,useState } from 'react'
import { open,save } from '@tauri-apps/plugin-dialog'
import { Button,Modal,Toast,Toggle } from '../../components/ui'
import { preferences } from '../../db/preferences'
import { track } from '../../lib/track'
import { ru } from '../../i18n/ru'
import { useBackupStatus } from './use-backup-status'

const copy=ru.backupPreferences
const filter=[{name:copy.fileType,extensions:['sqlite3','sqlite','db']}]
const intervals=[5,10,15,30,60] as const
const formatter=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'})

export function BackupSettings(){
  const status=useBackupStatus()
  const [enabled,setEnabled]=useState(true)
  const [minutes,setMinutes]=useState(10)
  const [directory,setDirectory]=useState('')
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [restore,setRestore]=useState<string>()
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    if(status){setEnabled(status.enabled);setMinutes(status.minutes);setDirectory(status.directory)}
  },[status?.enabled,status?.minutes,status?.directory])
  useEffect(()=>{
    if(!notice)return
    const timer=setTimeout(()=>setNotice(''),2400)
    return()=>clearTimeout(timer)
  },[notice])
  async function run(action:()=>Promise<void>){
    if(busy)return
    setBusy(true);setError('')
    try{await action()}
    catch(reason){setError(typeof reason==='string'?reason:copy.failure)}
    finally{setBusy(false)}
  }
  async function configure(next:{enabled?:boolean;minutes?:number;directory?:string}){
    const draft={enabled,minutes,directory,...next}
    await preferences.configureBackups(draft)
    setEnabled(draft.enabled);setMinutes(draft.minutes);setDirectory(draft.directory)
  }
  return <>
    <div className="settings-tile">
      <div><strong>{copy.automatic}</strong><small>{copy.automaticDetail}</small></div>
      <Toggle label={copy.automatic} checked={enabled} onChange={value=>void run(()=>configure({enabled:value}))} disabled={!status||busy}/>
    </div>
    <div className="settings-tile"><strong>{copy.interval}</strong>
      <Dropdown label={copy.interval} value={minutes} disabled={!status||busy||!enabled}
        options={intervals.map(value=>({value,label:copy.minutes(value)}))}
        onChange={value=>void run(()=>configure({minutes:Number(value)}))}/>
    </div>
    <div className="settings-tile backup-location">
      <div><strong>{copy.location}</strong><small>{directory||copy.local}</small>
        <small>{status?.directory===directory ? status.available?copy.available:copy.unavailable : copy.checking}</small>
        <small>{copy.externalDetail}</small>
      </div>
      <Button ghost disabled={busy||!status} onClick={()=>void run(async()=>{
        const chosen=await open({directory:true,multiple:false,defaultPath:directory||undefined})
        if(typeof chosen==='string')await configure({directory:chosen})
      })}>{copy.choose}</Button>
    </div>
    {status?.available===false&&<p className="order-warning" role="status">{copy.fallback}</p>}
    {status?.error&&<p className="order-error" role="alert">{copy.failure}</p>}
    {error&&<p className="order-error" role="alert">{error}</p>}
    <div className="settings-tile"><div><strong>{copy.last}</strong><small>{status?.last?formatter.format(new Date(status.last)):copy.none}</small>
      {status&&<small>{copy.actualFolder(status.actualDirectory)}</small>}</div>
      <Button disabled={busy||!status} onClick={()=>void run(async()=>{track('backup_now_submit');await preferences.backupNow();setNotice(copy.checked)})}>{copy.now}</Button>
    </div>
    <div className="settings-tile"><div><strong>{copy.manual}</strong><small>{copy.manualDetail}</small></div>
      <Button ghost disabled={busy} onClick={()=>void run(async()=>{
        const path=await save({defaultPath:'DetailingMax.sqlite3',filters:filter})
        if(path){track('backup_manual_submit');await preferences.backup(path);setNotice(copy.saved)}
      })}>{copy.manual}</Button>
    </div>
    <div className="settings-tile"><div><strong>{copy.restore}</strong><small>{copy.restoreDetail}</small></div>
      <Button ghost disabled={busy} onClick={()=>void run(async()=>{
        const path=await open({multiple:false,filters:filter})
        if(typeof path==='string'){await preferences.checkBackup(path);setRestore(path)}
      })}>{copy.restoreAction}</Button>
    </div>
    {notice&&<Toast>{notice}</Toast>}
    {restore&&<Modal open title={copy.restoreTitle} className="inventory-modal" onChange={open=>{if(!open&&!busy)setRestore(undefined)}}>
      <p>{copy.restoreConfirm}</p>
      <div className="inventory-controls">
        <Button ghost disabled={busy} onClick={()=>setRestore(undefined)}>{ru.carsScreen.cancel}</Button>
        <Button disabled={busy} onClick={()=>void run(async()=>{await preferences.restore(restore);setRestore(undefined)})}>{copy.restoreAction}</Button>
      </div>
    </Modal>}
  </>
}
