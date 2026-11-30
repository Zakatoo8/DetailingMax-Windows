import { Payments } from '../payments/Payments'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui'
import { Dropdown } from '../../components/ui/Dropdown'
import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { invoke } from '../../lib/track'

type Status = 'draft' | 'ordered' | 'received' | 'cancelled'
interface Batch {
  id: number
  status: Status
  createdAt: string
  items: { name: string; quantity: number; cost: number | null }[]
}
interface HistoricalPurchase {
  source: string
  oldId: number
  status: 'pending' | 'arrived'
  createdAt: string
  receivedAt: string | null
  notes: string
  total: number
  items: { name: string; quantity: number; cost: number }[]
}
const copy = ru.supplierBatches
const steps: Record<Status, Status[]> = {
  draft: ['ordered', 'cancelled'], ordered: ['received', 'cancelled'], received: [], cancelled: [],
}

export function SupplierBatches({ onChanged, dataRevision }: { onChanged: () => void; dataRevision:number }) {
  const [history, setHistory] = useState<HistoricalPurchase[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [filter, setFilter] = useState('all')
  const [pending, setPending] = useState(false)
  const actionPending = useRef(false)
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void invoke<Batch[]>('list_batches').then(
      rows => { if (live) setBatches(rows) },
      () => { if (live) setError(copy.error) },
    )
    void invoke<HistoricalPurchase[]>('legacy_supplier_history').then(
      rows => { if (live) setHistory(rows) },
      () => { if (live) setError(copy.error) },
    )
    return () => { live = false }
  }, [revision,dataRevision])
  async function action(command: string, args?: {id: number; next: Status}) {
    if (actionPending.current) return
    actionPending.current = true
    setPending(true)
    setError('')
    try { await invoke<void>(command, args); refresh(n=>n+1); onChanged() }
    catch (cause) { setError(typeof cause === 'string' ? cause : copy.error) }
    finally { actionPending.current = false; setPending(false) }
  }
  return <details className="inventory-purchases">
    <summary>{copy.title}</summary>
    <div className="inventory-controls">
      <Button ghost disabled={pending} onClick={()=>void action('collect_batch')}>{copy.collect}</Button>
      <Dropdown label={copy.filter} value={filter} onChange={value=>setFilter(String(value))}
        options={[{value:'all',label:copy.all},...Object.entries(copy.status).map(([value,label])=>({value,label}))]}/>
    </div>
    {error&&<p role="alert" className="order-error">{error}</p>}
    {batches.filter(batch=>filter==='all'||batch.status===filter).map(batch=>{
      const incomplete = batch.items.some(item=>item.cost===null)
      const total = batch.items.reduce((sum,item)=>sum+(item.cost??0)*item.quantity,0)
      return <section className="inventory-form" key={batch.id}>
        <strong>№{batch.id} · {copy.status[batch.status]} · {new Date(batch.createdAt).toLocaleDateString('ru-RU')}</strong>
        {batch.items.map((item,i)=><div key={i}>{item.name} × {item.quantity} · {item.cost===null?copy.unknown:formatMoney(item.cost)}</div>)}
        <p>{copy.total} {incomplete||!Number.isSafeInteger(total)?copy.unknown:formatMoney(total)}</p>
        {(batch.status==='ordered'||batch.status==='received')&&
          <Payments kind="supplier" id={batch.id} total={incomplete||!Number.isSafeInteger(total)?null:total}/>}
        <div className="inventory-controls">
          <Button ghost onClick={()=>void navigator.clipboard.writeText(
            ['Закупка №'+batch.id,...batch.items.map(item=>item.name+' × '+item.quantity)].join('\n')
          ).catch(()=>setError(copy.error))}>Копировать список для поставщика</Button>
          {steps[batch.status].map(next=><Button ghost key={next} disabled={pending}
          onClick={()=>void action('transition_batch',{id:batch.id,next})}>{copy.action[next]}</Button>)}</div>
      </section>
    })}
    {history.length>0&&<details className="inventory-purchases">
      <summary>{copy.legacyHistory}</summary>
      {history.filter(item=>filter==='all'||filter===(item.status==='arrived'?'received':'ordered')).map(item=>
        <section className="inventory-form" key={item.source+':'+item.oldId}>
          <strong>№{item.oldId} · {copy.status[item.status==='arrived'?'received':'ordered']} · {new Date(item.createdAt).toLocaleDateString('ru-RU')}</strong>
          {item.items.map((line,i)=><div key={i}>{line.name} × {line.quantity} · {formatMoney(line.cost)}</div>)}
          {item.notes&&<p>{item.notes}</p>}
          <p>{copy.total} {formatMoney(item.total)}</p>
        </section>)}
    </details>}
  </details>
}
