import { useEffect,useState } from 'react'
import { motion,useReducedMotion } from 'motion/react'
import { Button,Segmented } from '../../components/ui'
import { appointments,type Appointment } from '../../db/appointments'
import { clients } from '../../db/clients'
import { vehicles } from '../../db/vehicles'
import { orders,type OrderSummary } from '../../db/orders'
import { getSetting } from '../../db/settings'
import type { Client,Vehicle } from '../../db/records'
import { AppointmentEditor } from './AppointmentEditor'
import { addDays,dateBounds,localDate,localTime,weekStart,type Period } from './date'
import './calendar.css'

const labels=['День','Неделя','Месяц'] as const
const periods:Period[]=['day','week','month']
const weekdays=new Intl.DateTimeFormat('ru-RU',{weekday:'short'})
const monthName=new Intl.DateTimeFormat('ru-RU',{year:'numeric',month:'long'})
const dayName=new Intl.DateTimeFormat('ru-RU',{month:'long',day:'numeric'})
export function Calendar({onOrder}: {onOrder:(order:OrderSummary)=>void}){
  const [period,setPeriod]=useState<Period>('week')
  const [date,setDate]=useState(()=>new Date())
  const [first,setFirst]=useState(1)
  const [direction,setDirection]=useState(0)
  const [events,setEvents]=useState<Appointment[]>([])
  const [directory,setDirectory]=useState<{clients:Client[];vehicles:Vehicle[];orders:OrderSummary[]}>()
  const [error,setError]=useState('')
  const [revision,refresh]=useState(0)
  const [editor,setEditor]=useState<{day:Date;entry?:Appointment}>()
  const reduced=useReducedMotion()
  const [start,end]=dateBounds(date,period,first)
  const startKey=start.getTime(),endKey=end.getTime()
  useEffect(()=>{void getSetting('week_start').then(value=>{if(value==='0')setFirst(0)},()=>{})},[])
  useEffect(()=>{
    let live=true
    Promise.all([appointments.list(new Date(startKey),new Date(endKey)),clients.list(),vehicles.list(),orders.summaries()])
      .then(([records,clients,vehicles,orders])=>{if(live){setEvents(records);setDirectory({clients,vehicles,orders});setError('')}},
        ()=>{if(live)setError('Не удалось загрузить календарь.')})
    return()=>{live=false}
  },[startKey,endKey,revision])
  function move(by:number){
    setDirection(by)
    setDate(current=>period==='month'?new Date(current.getFullYear(),current.getMonth()+by,1):addDays(current,by*(period==='week'?7:1)))
  }
  const today=localDate(new Date())
  function list(day:Date){
    return events.filter(event=>new Date(event.startsAt)<addDays(day,1)&&new Date(new Date(event.startsAt).getTime()+event.durationMinutes*60000)>day)
  }
  function entry(event:Appointment){
    return <button className="calendar-event" key={event.id} onClick={()=>setEditor({day:new Date(event.startsAt),entry:event})}>
      {event.name} · {event.brand} {event.model}<small>{localTime(new Date(event.startsAt))}{event.comment&&' · '+event.comment}</small></button>
  }
  const span=period==='day'?dayName.format(start):period==='week'?dayName.format(start)+' — '+dayName.format(addDays(end,-1)):monthName.format(start)
  const days=period==='month'?Array.from({length:42},(_,i)=>addDays(weekStart(start,first),i)):Array.from({length:7},(_,i)=>addDays(start,i))
  return <div className="calendar-page">
    <div className="cars-header"><h1>Календарь</h1><Segmented options={labels} value={labels[periods.indexOf(period)]}
      label="Период календаря" onChange={value=>{setDirection(0);setPeriod(periods[labels.indexOf(value as typeof labels[number])])}}/>
      <Button onClick={()=>setEditor({day:date})} disabled={!directory}>Новая запись</Button></div>
    <div className="calendar-period"><Button ghost aria-label="Предыдущий период" onClick={()=>move(-1)}>‹</Button>
      <strong>{span}</strong><Button ghost aria-label="Следующий период" onClick={()=>move(1)}>›</Button>
      <Button ghost onClick={()=>{setDirection(0);setDate(new Date())}}>Сегодня</Button></div>
    {error&&<p role="alert" className="order-error">{error}</p>}
    <motion.div className="calendar-scroll" key={period+startKey} initial={{x:reduced?0:direction*14,opacity:direction?0:.85}}
      animate={{x:0,opacity:1}} transition={{duration:reduced?0:.45,ease:[.2,.8,.2,1]}}>
      {period==='week'?<div className="calendar-week">{days.map(day=><section key={localDate(day)} data-today={localDate(day)===today}>
        <button onClick={()=>setEditor({day})} className="calendar-day-heading"><span>{weekdays.format(day)}</span><b>{day.getDate()}</b></button>
        {list(day).map(entry)}
      </section>)}</div>:period==='month'?<div className="calendar-month">{days.map(day=><button key={localDate(day)} data-today={localDate(day)===today}
        data-other={day.getMonth()!==date.getMonth()} onClick={()=>{setDate(day);setPeriod('day')}}>
        <b>{day.getDate()}</b>{list(day).length>0&&<small>● {list(day).length}</small>}</button>)}</div>
      :<div className="calendar-hours">{Array.from({length:14},(_,i)=>i+8).map(hour=><div key={hour}>
        <button onClick={()=>setEditor({day:start})}>{String(hour).padStart(2,'0')}:00</button>
        <div>{list(start).filter(item=>Math.max(8,Math.min(21,new Date(item.startsAt).getHours()))===hour).map(entry)}</div>
      </div>)}</div>}
    </motion.div>
    {editor&&directory&&<AppointmentEditor day={editor.day} entry={editor.entry} entries={events} {...directory}
      onClose={()=>setEditor(undefined)} onSaved={()=>{refresh(n=>n+1);setEditor(undefined)}} onOrder={id=>{
        const order=directory.orders.find(item=>item.id===id);if(order){setEditor(undefined);onOrder(order)}
      }}/>}
  </div>
}
