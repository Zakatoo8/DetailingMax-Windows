import { useEffect, useState } from 'react'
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
const copy = ru.supplierBatches
const steps: Record<Status, Status[]> = {
  draft: ['ordered', 'cancelled'], ordered: ['received', 'cancelled'], received: [], cancelled: [],
}

export function SupplierBatches({ onChanged }: { onChanged: () => void }) {
  const [batches, setBatches] = useState<Batch[]>([])
  const [filter, setFilter] = useState('all')
  const [pending, setPending] = useState(false)
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void invoke<Batch[]>('list_batches').then(
      rows => { if (live) setBatches(rows) },
      () => { if (live) setError(copy.error) },
    )
    return () => { live = false }
  }, [revision])
  async function action(command: string, args?: {id: number; next: Status}) {
    setPending(true)
    setError('')
    try { await invoke<void>(command, args); refresh(n=>n+1); onChanged() }
    catch (cause) { setError(typeof cause === 'string' ? cause : copy.error) }
    finally { setPending(false) }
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
        <p>{copy.total} {incomplete?copy.unknown:formatMoney(total)}</p>
        <div className="inventory-controls">{steps[batch.status].map(next=><Button ghost key={next} disabled={pending}
          onClick={()=>void action('transition_batch',{id:batch.id,next})}>{copy.action[next]}</Button>)}</div>
      </section>
    })}
  </details>
}
