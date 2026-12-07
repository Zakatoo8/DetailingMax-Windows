import { useAppReducedMotion } from '../../app/motion-preference'
import { useEffect,useState } from 'react'
import { motion } from 'motion/react'
import { Button,Segmented } from '../../components/ui'
import { ListSkeleton } from '../../components/ui/ListSkeleton'
import { appointments,type Appointment } from '../../db/appointments'
import { clients } from '../../db/clients'
import { vehicles } from '../../db/vehicles'
import { orders,type OrderSummary } from '../../db/orders'
import type { Client,Vehicle } from '../../db/records'
import { CalendarMonth } from './CalendarMonth'
import { AppointmentEditor } from './AppointmentEditor'
import { addDays,dateBounds,dayStart,localDate,localTime,monthGrid,type Period } from './date'
import './calendar.css'

const labels=['День','Неделя','Месяц'] as const
const periods:Period[]=['day','week','month']
const weekdays=new Intl.DateTimeFormat('ru-RU',{weekday:'short'})
const monthName=new Intl.DateTimeFormat('ru-RU',{year:'numeric',month:'long'})
const dayName=new Intl.DateTimeFormat('ru-RU',{month:'long',day:'numeric'})
export function Calendar({onOrder}: {onOrder:(order:OrderSummary)=>void}){
  const [period,setPeriod]=useState<Period>('week')
  const [monthSelection,setMonthSelection]=useState<Date>()
  const [date,setDate]=useState(()=>new Date())
  const [direction,setDirection]=useState(0)
  const [events,setEvents]=useState<Appointment[]>([])
  const [loaded,setLoaded]=useState('')
  const [directory,setDirectory]=useState<{clients:Client[];vehicles:Vehicle[];orders:OrderSummary[]}>()
  const [error,setError]=useState('')
  const [revision,refresh]=useState(0)
  const [editor,setEditor]=useState<{day:Date;entry?:Appointment;hour?:number}>()
  const reduced=useAppReducedMotion()
  const [start,end]=dateBounds(date,period)
  const monthDays=period==='month'?monthGrid(date):[]
  const startKey=(monthDays[0]??start).getTime()
  const endKey=(monthDays.length?addDays(monthDays[41],1):end).getTime()
  const range = `${startKey}:${endKey}:${revision}`
  const loading = loaded !== range
  useEffect(()=>{
    let live=true
    Promise.all([appointments.list(new Date(startKey),new Date(endKey)),clients.list(),vehicles.list(),orders.summaries()])
      .then(([records,clients,vehicles,orders])=>{if(live){setEvents(records);setDirectory({clients:clients.filter(item=>!item.archived),vehicles:vehicles.filter(item=>!item.archived),orders});setError('');setLoaded(range)}},
        ()=>{if(live){setError('Не удалось загрузить календарь.');setLoaded(range)}})
    return()=>{live=false}
  },[startKey,endKey,range])
  function move(by:number){
    setDirection(by)
    setMonthSelection(undefined)
    setDate(current=>period==='month'?new Date(current.getFullYear(),current.getMonth()+by,1):addDays(current,by*(period==='week'?7:1)))
  }
  const today=localDate(new Date())
  function list(day:Date){
    const start = dayStart(day)
    return events.filter(event=>new Date(event.startsAt)<addDays(start,1)&&new Date(new Date(event.startsAt).getTime()+event.durationMinutes*60000)>start)
  }
  function entry(event:Appointment){
    return <button className="calendar-event" key={event.id} onClick={()=>setEditor({day:new Date(event.startsAt),entry:event})}>
      {event.name} · {event.brand} {event.model}<small>{localTime(new Date(event.startsAt))}{event.comment&&' · '+event.comment}</small></button>
  }
  const span=period==='day'?dayName.format(start):period==='week'?dayName.format(start)+' — '+dayName.format(addDays(end,-1)):monthName.format(start)
  const days=period==='month'?monthDays:Array.from({length:7},(_,i)=>addDays(start,i))
  return <div className="calendar-page">
    <div className="cars-header"><h1>Календарь</h1><Segmented options={labels} value={labels[periods.indexOf(period)]}
      label="Период календаря" onChange={value=>{setDirection(0);setPeriod(periods[labels.indexOf(value as typeof labels[number])])}}/>
      <Button onClick={()=>setEditor({day:date})} disabled={!directory}>Новая запись</Button></div>
    <div className="calendar-period"><Button ghost aria-label="Предыдущий период" onClick={()=>move(-1)}>‹</Button>
      <strong>{span}</strong><Button ghost aria-label="Следующий период" onClick={()=>move(1)}>›</Button>
      <Button ghost onClick={()=>{setDirection(0);setMonthSelection(undefined);setDate(new Date())}}>Сегодня</Button></div>
    <div className="calendar-feedback">{error&&<p role="alert" className="order-error">{error}</p>}</div>
    <motion.div className="calendar-scroll" aria-busy={loading} key={period+startKey} initial={{x:reduced?0:direction*14,opacity:direction?0:.85}}
      animate={{x:0,opacity:1}} transition={{duration:reduced?0:.45,ease:[.2,.8,.2,1]}}>
      {period==='week'?<div className="calendar-week">{days.map(day=><section key={localDate(day)} data-today={localDate(day)===today}>
        <button onClick={()=>setEditor({day})} className="calendar-day-heading"><span>{weekdays.format(day)}</span><b>{day.getDate()}</b></button>
        <div className="calendar-day-events">
          {loading ? <ListSkeleton count={1} rowClassName="calendar-event" /> : list(day).map(entry)}
        </div>
      </section>)}</div>:period==='month'?<CalendarMonth days={days} month={date.getMonth()} selected={monthSelection??date} today={today}
        list={list} orders={directory?.orders??[]} ready={!!directory} loading={loading} onSelect={setMonthSelection}
        onOpenDay={day=>{setDirection(0);setDate(day);setPeriod('day')}}
        onEntry={entry=>setEditor({day:new Date(entry.startsAt),entry})} onNew={day=>setEditor({day})}/>
      :<div className="calendar-hours">{Array.from({length:24},(_,hour)=>hour).map(hour=><div key={hour}>
        <button onClick={()=>setEditor({day:start,hour})}>{String(hour).padStart(2,'0')}:00</button>
        <div>{loading
          ? hour < 3 && <ListSkeleton count={1} rowClassName="calendar-event" />
          : list(start).filter(item=>(new Date(item.startsAt)<start?0:new Date(item.startsAt).getHours())===hour).map(entry)}</div>
      </div>)}<p className="calendar-end">24:00</p></div>}
    </motion.div>
    {editor&&directory&&<AppointmentEditor day={editor.day} hour={editor.hour} entry={editor.entry} entries={events} {...directory}
      onClose={()=>setEditor(undefined)} onSaved={()=>{refresh(n=>n+1);setEditor(undefined)}} onOrder={id=>{
        const order=directory.orders.find(item=>item.id===id);if(order){setEditor(undefined);onOrder(order)}
      }}/>}
  </div>
}
