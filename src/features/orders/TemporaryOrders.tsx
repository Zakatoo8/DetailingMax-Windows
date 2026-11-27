import { useEffect, useState } from 'react'
import { Badge, Plate } from '../../components/ui'
import { clients } from '../../db/clients'
import { orders } from '../../db/orders'
import { vehicles } from '../../db/vehicles'
import type { Order } from '../../db/records'
import { ru } from '../../i18n/ru'
import { formatPlate } from '../../lib/plate'

type Entry = Order & { name: string; plate: string }
const statuses = { in_progress: 0, ready: 1, archived: 2 } as const

export function TemporaryOrders({ revision }: { revision: number }) {
  const [state, setState] = useState<{ entries: Entry[]; failed: boolean }>()
  useEffect(() => {
    let alive = true
    Promise.all([orders.list(), clients.list(), vehicles.list()]).then(([orders, clients, vehicles]) => {
      if (!alive) return
      const names = new Map(clients.map(client => [client.id, client.name]))
      const plates = new Map(vehicles.map(vehicle => [vehicle.id, vehicle.plate]))
      setState({ failed: false, entries: orders.map(order => ({
        ...order, name: names.get(order.clientId) ?? '—', plate: plates.get(order.vehicleId) ?? '',
      })) })
    }, () => {
      if (alive) setState({ failed: true, entries: [] })
    })
    return () => { alive = false }
  }, [revision])

  if (!state || state.failed || !state.entries.length) {
    return <div className="empty-state" role={state?.failed ? 'alert' : 'status'}>
      {!state ? ru.newOrder.loading : state.failed ? ru.newOrder.ordersError : ru.empty.cars}
    </div>
  }
  return <ul className="temporary-orders">
    {state.entries.map(order => <li key={order.id}>
      <Plate>{formatPlate(order.plate)}</Plate><span>{order.name}</span><Badge index={statuses[order.status]} />
    </li>)}
  </ul>
}
