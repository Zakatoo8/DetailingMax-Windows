import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Dock, Toast } from '../components/ui'
import type { OrderSummary } from '../db/orders'
import type { ClientPrefill } from '../features/clients/Clients'
import '../features/inventory/inventory.css'
import { Cars } from '../features/cars/Cars'
import '../features/orders/order.css'
import { Welcome } from '../features/welcome/Welcome'
import { ru } from '../i18n/ru'
import { useNavigation } from './navigation'

const Calendar = lazy(() => import('../features/calendar/Calendar').then(module => ({default:module.Calendar})))
const Clients = lazy(() => import('../features/clients/Clients').then(module => ({default:module.Clients})))
const OrderDetails = lazy(() => import('../features/cars/OrderDetails'))
const Inventory = lazy(() => import('../features/inventory/Inventory').then(module => ({ default: module.Inventory })))
const ServiceSettings = lazy(() => import('../features/inventory/Inventory').then(module => ({ default: module.ServiceSettings })))
const NewOrder = lazy(() => import('../features/orders/NewOrder'))

export function Workspace() {
  const [welcoming, setWelcoming] = useState(true)
  const [detail, setDetail] = useState<OrderSummary>()
  const [prefill, setPrefill] = useState<ClientPrefill>()
  const [revision, setRevision] = useState(0)
  const [newId, setNewId] = useState<number | null>(null)
  const [notice, setNotice] = useState(0)
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(0), 2200)
    return () => clearTimeout(timeout)
  }, [notice])
  const finish = useCallback(() => setWelcoming(false), [])
  const { active, orderOpen, select, changeOrder } = useNavigation()
  const reduced = useReducedMotion()
  useEffect(() => {
    if (welcoming) return
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey && event.code === 'KeyN') {
        event.preventDefault()
        changeOrder(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [welcoming, changeOrder])
  return <>
    {!welcoming && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      transition={{ duration: reduced ? .15 : .9 }}>
      <main className="screen workspace">
        <div hidden={active !== 'cars'} className="h-full"><Cars revision={revision} newId={newId} accept={() => changeOrder(true)} /></div>
        {active === 'goods' && <Suspense fallback={null}><Inventory /></Suspense>}
        {active === 'settings' && <><h1>{ru.settings}</h1><Suspense fallback={null}><ServiceSettings /></Suspense></>}
        {active === 'calendar' && <Suspense fallback={null}><Calendar onOrder={setDetail} /></Suspense>}
        {active === 'clients' && <Suspense fallback={null}><Clients revision={revision} onOrder={setDetail}
          onNew={draft=>{setPrefill(draft);changeOrder(true)}} /></Suspense>}
      </main>
      <Dock active={active} onChange={select} onAdd={() => changeOrder(true)} animated />
      {orderOpen && <Suspense fallback={null}><NewOrder prefill={prefill} onServices={() => { setPrefill(undefined);changeOrder(false); select('settings') }} onClose={() => {setPrefill(undefined);changeOrder(false)}} onCreated={id => {
        setPrefill(undefined)
        setNewId(id)
        changeOrder(false)
        select('cars')
        setRevision(previous => previous + 1)
        setNotice(Date.now())
      }} /></Suspense>}
      {detail&&<Suspense fallback={null}><OrderDetails order={detail} onClose={()=>setDetail(undefined)}
        onSaved={()=>{setDetail(undefined);setRevision(n=>n+1)}} /></Suspense>}
      {notice > 0 && <Toast>{ru.newOrder.created}</Toast>}
    </motion.div>}
    <AnimatePresence>{welcoming && <Welcome onFinish={finish} />}</AnimatePresence>
  </>
}
