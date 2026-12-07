import { Button } from '../../components/ui'
import { ListSkeleton } from '../../components/ui/ListSkeleton'
import { ru } from '../../i18n/ru'
import type { Appointment } from '../../db/appointments'
import type { OrderSummary } from '../../db/orders'
import { localDate, localTime } from './date'

const copy = ru.monthCalendar
const longDate = new Intl.DateTimeFormat('ru-RU', { weekday:'long', day:'numeric', month:'long' })

export function CalendarMonth({ days, month, selected, today, list, orders, onSelect, onOpenDay, onNew, onEntry, ready, loading }: {
  days:Date[]; month:number; selected:Date; today:string; list:(day:Date)=>Appointment[]
  orders:readonly OrderSummary[]; onSelect:(day:Date)=>void; onOpenDay:(day:Date)=>void
  onNew:(day:Date)=>void; onEntry:(entry:Appointment)=>void; ready:boolean; loading:boolean
}) {
  const statuses = new Map(orders.map(order => [order.id, order.status]))
  const status = (event:Appointment) => event.orderId === null ? undefined : statuses.get(event.orderId)
  const selectedKey = localDate(selected)
  const entries = list(selected)
  return <div className="month-view">
    <div className="month-grid">
      {copy.weekdays.map(day => <span className="month-weekday" key={day}>{day}</span>)}
      {days.map(day => {
        const key = localDate(day)
        const events = loading ? [] : list(day)
        return <button key={key} className="month-day" type="button" aria-pressed={key===selectedKey}
          aria-current={key===today?'date':undefined} aria-label={copy.dayLabel(longDate.format(day),events.length)}
          data-other={day.getMonth()!==month} onClick={()=>onSelect(day)} onDoubleClick={()=>onOpenDay(day)}>
          <span>{day.getDate()}</span>
          <span className="month-dots" aria-hidden="true">
            {events.slice(0,3).map(event => <i key={event.id} data-status={status(event)}/>)}
            {events.length>3&&<small>+</small>}
          </span>
        </button>
      })}
    </div>
    <section className="month-agenda" aria-label={copy.selected}>
      <span className="month-agenda-caption">{copy.selected}</span>
      <h2>{longDate.format(selected)}</h2>
      <div className="month-agenda-body" aria-busy={loading}>
      {loading ? <ListSkeleton count={3} rowClassName="calendar-event" /> : entries.length ? <ul>{entries.map(event => {
        const current = status(event)
        return <li key={event.id}><button className="calendar-event" data-status={current} onClick={()=>onEntry(event)}>
          <strong>{localTime(new Date(event.startsAt))} · {event.name}</strong>
          <small>{event.brand} {event.model}</small>
          <span className="month-event-status">{current ? copy.statuses[current] : copy.scheduled}</span>
        </button></li>
      })}</ul> : <p className="month-agenda-empty">{copy.empty}</p>}
      </div>
      <div className="month-agenda-actions">
        <Button disabled={!ready} onClick={()=>onNew(selected)}>{copy.newEntry}</Button>
        <button type="button" className="month-open-day" onClick={()=>onOpenDay(selected)}>{copy.openDay}</button>
      </div>
    </section>
  </div>
}
