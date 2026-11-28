import { expect,it } from 'vitest'
import { clientSummaries,matchesClient } from './client-list'
import type { OrderSummary } from '../../db/orders'

it('adds all order amounts and finds a client by name, phone and plate',()=>{
  const phone='+79050306552'
  const order:OrderSummary={id:1,clientId:1,vehicleId:1,name:'Снимок старого имени',phone:'+79000000000',plate:'Н016КМ164',brand:'LADA',model:'2114',generation:'I',yearFrom:2001,yearTo:2013,
    status:'archived',receivedAt:'',statusChangedAt:'',note:'',total:11900}
  const [entry]=clientSummaries([{id:1,name:'Роман Филиппов',phone,notes:'',createdAt:'',updatedAt:'',archived:false}],
    [{id:1,clientId:1,plate:'Н016КМ164',generationId:'lada/2114/I-2001',notes:'',archived:false,createdAt:'',updatedAt:'',brand:'LADA',model:'2114',generation:'I',yearFrom:2001,yearTo:2013}],[order,{...order,id:2,total:4900}])
  expect(entry.total).toBe(16800)
  for(const query of ['фИлИпПов','abkbggjd','030-65','H016KM'])expect(matchesClient(entry,query)).toBe(true)
})
