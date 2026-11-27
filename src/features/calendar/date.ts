export type Period='day'|'week'|'month'

export function dayStart(date:Date):Date{return new Date(date.getFullYear(),date.getMonth(),date.getDate())}
export function addDays(date:Date,n:number):Date{return new Date(date.getFullYear(),date.getMonth(),date.getDate()+n)}
export function weekStart(date:Date,first=1):Date{return addDays(date,-(date.getDay()-first+7)%7)}
export function dateBounds(date:Date,period:Period,first=1):[Date,Date]{
  if(period==='week'){const start=weekStart(date,first);return [start,addDays(start,7)]}
  if(period==='month')return [new Date(date.getFullYear(),date.getMonth(),1),new Date(date.getFullYear(),date.getMonth()+1,1)]
  return [dayStart(date),addDays(date,1)]
}
export function monthGrid(date:Date):Date[]{
  const [start]=dateBounds(date,'month')
  const monday=weekStart(start)
  return Array.from({length:42},(_,i)=>addDays(monday,i))
}
export function localDate(date:Date):string{
  const pad=(n:number)=>String(n).padStart(2,'0')
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())
}
export function localTime(date:Date):string{return date.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}
export function overlaps(a:Date,minutes:number,b:Date,other:number):boolean{
  return a.getTime()<b.getTime()+other*60_000 && b.getTime()<a.getTime()+minutes*60_000
}
