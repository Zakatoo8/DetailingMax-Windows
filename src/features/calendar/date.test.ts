import { expect,it } from 'vitest'
import { dateBounds, localDate, monthGrid, overlaps } from './date'

it('finds Monday and Sunday boundaries across months and years',()=>{
  const day=new Date(2026,0,1,22)
  expect(dateBounds(day,'week').map(localDate)).toEqual(['2025-12-29','2026-01-05'])
  expect(dateBounds(day,'week',0).map(localDate)).toEqual(['2025-12-28','2026-01-04'])
  expect(dateBounds(new Date(2024,1,29),'month').map(localDate)).toEqual(['2024-02-01','2024-03-01'])
})
it('builds a Monday-first month grid including neighboring days',()=>{
  const slots=monthGrid(new Date(2026,10,27))
  expect(slots).toHaveLength(42)
  expect(localDate(slots[0])).toBe('2026-10-26')
  expect(slots[0].getDay()).toBe(1)
  expect(localDate(slots[41])).toBe('2026-12-06')
})
it('treats touching start and end times as distinct slots',()=>{
  const start=new Date(2026,0,1,9)
  expect(overlaps(start,60,new Date(2026,0,1,9,59),30)).toBe(true)
  expect(overlaps(start,60,new Date(2026,0,1,10),30)).toBe(false)
})
