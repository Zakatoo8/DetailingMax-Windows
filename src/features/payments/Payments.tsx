import { useEffect, useRef, useState } from 'react'
import { Button, Field } from '../../components/ui'
import { formatMoney, parseMoney } from '../../lib/money'
import { invoke } from '../../lib/track'

type Kind = 'customer' | 'supplier'
interface Payment { id: number; amount: number; method: 'cash' | 'card' | 'supplier'; paidAt: string }

export function Payments({ kind, id, total }: { kind: Kind; id: number; total: number | null }) {
  const [items, setItems] = useState<Payment[]>()
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'cash' | 'card'>('card')
  const [error, setError] = useState('')
  const busy = useRef(false)
  const [saving,setSaving] = useState(false)
  const paid = items?.reduce((sum,item)=>sum+item.amount,0) ?? 0
  const remaining = total===null ? null : Math.max(0,total-paid)
  useEffect(()=>{
    let live=true
    void invoke<Payment[]>('list_payments',{kind,id}).then(result=>{if(live)setItems(result)},()=>{if(live)setError('Не удалось загрузить оплаты.')})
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
      setItems(await invoke<Payment[]>('list_payments',{kind,id}))
    } catch(cause) { setError(typeof cause==='string'?cause:'Не удалось записать оплату.') }
    finally {busy.current=false;setSaving(false)}
  }
  const cents = parseMoney(amount)
  return <details className="inventory-purchases">
    <summary>Оплата{items ? ' · '+formatMoney(paid) : ''}</summary>
    {items&&<p>К оплате: {remaining===null?'Сумма неизвестна':formatMoney(remaining)}</p>}
    {items?.map(item=><p key={item.id}>{new Date(item.paidAt).toLocaleString('ru-RU')} · {formatMoney(item.amount)}
      {kind==='customer'?' · '+(item.method==='card'?'Картой':'Наличными'):''}</p>)}
    {items&&remaining!==null&&remaining>0&&<div className="inventory-controls">
      {kind==='customer'&&<select aria-label="Способ оплаты" value={method} onChange={event=>setMethod(event.target.value==='cash'?'cash':'card')}>
        <option value="card">Картой</option><option value="cash">Наличными</option>
      </select>}
      <Field label="Сумма оплаты, ₽" inputMode="decimal" value={amount} onChange={event=>setAmount(event.target.value)}/>
      <Button ghost disabled={saving||cents===null||cents<=0||cents>remaining} onClick={()=>void save()}>Записать оплату</Button>
    </div>}
    {error&&<p role="alert" className="order-error">{error}</p>}
  </details>
}
