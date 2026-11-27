import type { Client,Vehicle } from '../../db/records'
import type { OrderSummary } from '../../db/orders'
import { catalogKeys } from '../../lib/catalog'

export function clientSummaries(clients:Client[],vehicles:Vehicle[],orders:OrderSummary[]){
  const result=new Map(clients.map(client=>[client.phone,{client,vehicles:[] as Vehicle[],orders:[] as OrderSummary[],total:0}]))
  const byId=new Map([...result.values()].map(entry=>[entry.client.id,entry]))
  for(const vehicle of vehicles) byId.get(vehicle.clientId)?.vehicles.push(vehicle)
  for(const order of orders){
    const entry=result.get(order.phone)
    if(entry){entry.orders.push(order);entry.total+=order.total}
  }
  return [...result.values()]
}
export type ClientSummary=ReturnType<typeof clientSummaries>[number]
export function matchesClient(entry:ClientSummary,query:string){
  const keys=catalogKeys(query)
  const digits=query.replace(/\D/g,'')
  const plate=query.toUpperCase().replace(/\s/g,'').replace(/[ABEKMHOPCTYX]/g, letter=>'АВЕКМНОРСТУХ'['ABEKMHOPCTYX'.indexOf(letter)])
  return !keys.length||keys.some(key=>catalogKeys(entry.client.name).some(name=>name.includes(key)))
    || (!!digits&&/^[+0-9()\s-]+$/.test(query)&&entry.client.phone.includes(digits))
    || (!!plate&&entry.vehicles.some(vehicle=>vehicle.plate.includes(plate)))
}
