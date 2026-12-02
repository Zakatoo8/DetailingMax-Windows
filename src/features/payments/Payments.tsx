import { useEffect, useRef, useState } from 'react'
import { Button, Field } from '../../components/ui'
import { Dropdown } from '../../components/ui/Dropdown'
import { useCloseDraft } from '../../app/app-close'
import { ChevronDown, Wallet } from 'lucide-react'
import { ru } from '../../i18n/ru'
import { formatMoney, parseMoney } from '../../lib/money'
import { invoke } from '../../lib/track'

type Kind = 'customer' | 'supplier'
interface Payment { id: number; amount: number; method: 'cash' | 'card' | 'supplier'; paidAt: string }
const copy = ru.payments

export function Payments({ kind, id, total }: { kind: Kind; id: number; total: number | null }) {
  const [items, setItems] = useState<Payment[]>()
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'cash' | 'card'>('card')
  const [lastMethod, setLastMethod] = useState(method)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const [saving,setSaving] = useState(false)
  const draft = useCloseDraft({
    id: 'payment:' + kind + ':' + id, dirty: amount !== '' || method !== lastMethod, busy: saving,
    read: () => ({amount, method}),
    restore: value => { setAmount(value.amount); setMethod(value.method) },
  })
  const paid = items?.reduce((sum,item)=>sum+item.amount,0) ?? 0
  const remaining = total===null ? null : Math.max(0,total-paid)
  useEffect(()=>{
    let live=true
    void invoke<Payment[]>('list_payments',{kind,id}).then(result=>{if(live)setItems(result)},()=>{if(live)setError(copy.loadError)})
    return ()=>{live=false}
  },[kind,id])
  async function save() {
    const cents = parseMoney(amount)
    if (busy.current || !items || cents===null || cents<=0 || remaining===null || cents>remaining) return
    setError('')
    busy.current=true;setSaving(true)
    try {
      await invoke('record_payment',{kind,id,amount:cents,method:kind==='customer'?method:'supplier'})
      setAmount('')
      setLastMethod(method)
      await draft.clear(true)
      setItems(await invoke<Payment[]>('list_payments',{kind,id}))
    } catch(cause) { setError(typeof cause==='string'?cause:copy.saveError) }
    finally {busy.current=false;setSaving(false)}
  }
  const cents = parseMoney(amount)
  return <details className="payment-panel">
    <summary><Wallet size={17} strokeWidth={1.5}/><strong>{copy.title}</strong>
      {items && <span>{formatMoney(paid)}</span>}<ChevronDown className="payment-chevron" size={16} strokeWidth={1.5}/>
    </summary>
    <div className="payment-body">
      {items && <div className="payment-balance"><span>{copy.remaining}</span><strong>{remaining===null?copy.unknown:formatMoney(remaining)}</strong></div>}
      {!!items?.length && <ul className="payment-entries">{items.map(item => <li key={item.id}>
        <span>{new Date(item.paidAt).toLocaleString('ru-RU')}{kind==='customer' && item.method!=='supplier' ? ' · '+copy[item.method] : ''}</span>
        <strong>{formatMoney(item.amount)}</strong>
      </li>)}</ul>}
      {items&&remaining!==null&&remaining>0&&<div className="payment-form">
        {kind==='customer'&&<div className="payment-method"><span>{copy.method}</span>
          <Dropdown label={copy.method} value={method} disabled={saving} onChange={value=>{draft.resume();setMethod(value==='cash'?'cash':'card')}}
            options={[{value:'card',label:copy.card},{value:'cash',label:copy.cash}]}/>
        </div>}
        <Field label={copy.amount} inputMode="decimal" value={amount} disabled={saving} onChange={event=>{draft.resume();setAmount(event.target.value)}}/>
        <Button ghost disabled={saving||cents===null||cents<=0||cents>remaining} onClick={()=>void save()}>{copy.save}</Button>
      </div>}
      {draft.notice}
      {error&&<p role="alert" className="order-error">{error}</p>}
    </div>
  </details>
}
