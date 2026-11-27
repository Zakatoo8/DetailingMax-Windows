import { useEffect,useState } from 'react'
import { Button,Modal,Toggle } from '../../components/ui'
import { diagnostics } from '../../db/diagnostics'
import './settings.css'
import { ru } from '../../i18n/ru'

const copy=ru.diagnostics

export default function DiagnosticsPanel({onClose}:{onClose:()=>void}){
  const [info,setInfo]=useState<{detailed:boolean;size:number}>()
  const [attach,setAttach]=useState(false)
  const [confirm,setConfirm]=useState(false)
  const [pending,setPending]=useState(false)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  async function refresh(){setInfo(await diagnostics.info())}
  useEffect(()=>{void refresh().catch(()=>setError(copy.failure))},[])
  async function run(action:()=>Promise<void>){
    if(pending)return
    setPending(true);setError('');setNotice('')
    try{await action();await refresh()}catch{setError(copy.failure)}
    finally{setPending(false)}
  }
  return <>
    <Modal open title={copy.title} className="diagnostics-modal" onChange={open=>{if(!open&&!pending)onClose()}}>
      <div className="settings-tile"><div><strong>{copy.detailed}</strong><small>{copy.detailedInfo}</small></div>
        <Toggle checked={info?.detailed??false} label={copy.detailed} disabled={!info||pending}
          onChange={enabled=>void run(()=>diagnostics.detailed(enabled))}/></div>
      <p className="diagnostics-note">{copy.storage(Math.round((info?.size??0)/1024))}</p>
      <div className="settings-tile"><div><strong>{copy.attach}</strong><small>{copy.privateWarning}</small></div>
        <Toggle label={copy.attach} checked={attach} disabled={pending} onChange={setAttach}/></div>
      <div className="inventory-controls">
        <Button disabled={pending} onClick={()=>void run(async()=>{await diagnostics.export(attach);setNotice(copy.saved)})}>{copy.export}</Button>
        <Button ghost disabled={pending} onClick={()=>void run(async()=>{
          const brief=await diagnostics.brief()
          await navigator.clipboard.writeText(brief)
          setNotice(copy.copied)
        })}>{copy.copy}</Button>
        <Button ghost disabled={pending} onClick={()=>void run(()=>diagnostics.folder())}>{copy.folder}</Button>
        <Button ghost disabled={pending} onClick={()=>setConfirm(true)}>{copy.clear}</Button>
      </div>
      {notice&&<p role="status" className="diagnostics-note">{notice}</p>}
      {error&&<p role="alert" className="order-error">{error}</p>}
    </Modal>
    {confirm&&<Modal open title={copy.clearConfirm} className="inventory-modal" onChange={open=>{if(!open)setConfirm(false)}}>
      <p>{copy.clearDetail}</p><div className="inventory-controls">
        <Button ghost onClick={()=>setConfirm(false)}>{ru.carsScreen.cancel}</Button>
        <Button onClick={()=>{setConfirm(false);void run(()=>diagnostics.clear())}}>{copy.clear}</Button>
      </div>
    </Modal>}
  </>
}
