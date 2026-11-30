import { useEffect, useMemo, useState } from 'react'
import { Button, Field } from '../../components/ui'
import { orders, type OrderSummary } from '../../db/orders'
import { formatMoney } from '../../lib/money'
import { invoke } from '../../lib/track'
import { addDays, localDate } from '../calendar/date'

interface Payment {
  targetId: number
  amount: number
  method: 'card' | 'cash' | 'supplier'
  paidAt: string
}
interface Batch {
  id: number
  status: string
  createdAt: string
  paid: number
  items: { quantity: number; cost: number | null }[]
}
const amount = (value: number) => Number.isSafeInteger(value) ? formatMoney(value) : 'Сумма недоступна'
const date = (value: string) => new Date(value).toLocaleDateString('ru-RU')

export function Statistics() {
  const [from,setFrom] = useState(()=>{const now=new Date();return localDate(new Date(now.getFullYear(),now.getMonth(),1))})
  const [to,setTo] = useState(()=>localDate(new Date()))
  const [summary,setSummary] = useState<{ orders: OrderSummary[]; payments: Payment[]; batches: Batch[] }>()
  const [error,setError] = useState('')
  const [selected,setSelected] = useState('')
  const bounds = useMemo(()=>{
    const start=new Date(from+'T00:00:00'), end=new Date(to+'T00:00:00')
    return Number.isFinite(+start) && Number.isFinite(+end) && start<=end
      ? [start.toISOString(),addDays(end,1).toISOString()] as const : null
  },[from,to])
  useEffect(()=>{
    setSummary(undefined)
    if(!bounds){setError('Проверьте даты периода.');return}
    let live=true
    setError('')
    Promise.all([
      orders.summaries(),
      invoke<Payment[]>('payment_statistics',{start:bounds[0],end:bounds[1]}),
      invoke<Batch[]>('list_batches'),
    ]).then(([orders,payments,batches])=>{
      if(live)setSummary({orders:orders.filter(o=>Date.parse(o.receivedAt)>=Date.parse(bounds[0])&&Date.parse(o.receivedAt)<Date.parse(bounds[1])),payments,batches})
    },()=>{if(live)setError('Не удалось загрузить статистику.')})
    return ()=>{live=false}
  },[bounds])
  const vehicles = new Map(summary?.orders.map(order=>[order.vehicleId,order]))
  const turnover = summary?.orders.reduce((sum,order)=>sum+order.total,0) ?? 0
  const payments = summary?.payments.filter(row=>row.method!=='supplier') ?? []
  const outgoing = summary?.payments.filter(row=>row.method==='supplier') ?? []
  const sum = (rows: Payment[]) => rows.reduce((total,item)=>total+item.amount,0)
  const debts = (summary?.batches??[]).filter(b=>b.status==='ordered'||b.status==='received').map(batch=>{
    const total=batch.items.some(item=>item.cost===null)?null:batch.items.reduce((n,item)=>n+item.cost!*item.quantity,0)
    return {...batch, remaining:total===null?null:Math.max(0,total-batch.paid)}
  }).filter(batch=>batch.remaining===null||batch.remaining>0)
  const knownDebt = debts.reduce((total,batch)=>total+(batch.remaining??0),0)
  const cards = [
    ['vehicles','Автомобили',String(vehicles.size)],
    ['orders','Заказы',String(summary?.orders.length??0)],
    ['turnover','Сумма заказов',amount(turnover)],
    ['average','Средний чек',amount(summary?.orders.length?Math.round(turnover/summary.orders.length):0)],
    ['income','Поступило от клиентов',amount(sum(payments))],
    ['outgoing','Оплачено поставщику',amount(sum(outgoing))],
    ['debts','Долг поставщику на сегодня',amount(knownDebt)+(debts.some(b=>b.remaining===null)?' + неизвестная сумма':'')],
  ]
  return <section className="inventory-form statistics-panel">
    <div className="inventory-controls">
      <Field label="С даты" type="date" value={from} onChange={event=>setFrom(event.target.value)} />
      <Field label="По дату" type="date" value={to} onChange={event=>setTo(event.target.value)} />
    </div>
    {error&&<p role="alert" className="order-error">{error}</p>}
    {!summary&&!error&&<p role="status">Загружаем статистику…</p>}
    {summary&&<>
      <div className="statistics-cards">{cards.map(([key,label,value])=><Button key={key} ghost aria-pressed={selected===key}
        onClick={()=>setSelected(current=>current===key?'':key)}><small>{label}</small><strong>{value}</strong></Button>)}</div>
      {selected==='vehicles'&&<ul>{[...vehicles.values()].map(row=><li key={row.vehicleId}>{row.brand} {row.model} · {row.plate}</li>)}</ul>}
      {['orders','turnover','average'].includes(selected)&&<ul>{summary.orders.map(row=><li key={row.id}>№{row.id} · {date(row.receivedAt)} · {row.brand} {row.model} · {amount(row.total)}</li>)}</ul>}
      {selected==='income'&&<p>Картой {amount(sum(payments.filter(p=>p.method==='card')))} · Наличными {amount(sum(payments.filter(p=>p.method==='cash')))}</p>}
      {['income','outgoing'].includes(selected)&&<ul>{(selected==='income'?payments:outgoing).map((row,i)=><li key={i}>
        №{row.targetId} · {date(row.paidAt)} · {amount(row.amount)}{row.method==='cash'?' · Наличными':row.method==='card'?' · Картой':''}
      </li>)}</ul>}
      {selected==='debts'&&<ul>{debts.map(row=><li key={row.id}>Закупка №{row.id} · {row.remaining===null?'Сумма неизвестна':amount(row.remaining)}</li>)}</ul>}
    </>}
  </section>
}
