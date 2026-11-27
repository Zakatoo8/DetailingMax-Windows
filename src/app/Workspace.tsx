import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Dock, Toast } from '../components/ui'
import { Cars } from '../features/cars/Cars'
import '../features/orders/order.css'
import { Welcome } from '../features/welcome/Welcome'
import { ru } from '../i18n/ru'
import { useNavigation } from './navigation'

const Inventory = lazy(() => import('../features/inventory/Inventory').then(module => ({ default: module.Inventory })))
const ServiceSettings = lazy(() => import('../features/inventory/Inventory').then(module => ({ default: module.ServiceSettings })))
const NewOrder = lazy(() => import('../features/orders/NewOrder'))

export function Workspace() {
  const [welcoming, setWelcoming] = useState(true)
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
        {active !== 'cars' && active !== 'goods' && active !== 'settings' && <>
          <h1>{ru.headings[active]}</h1>
          <div className="empty-state">{ru.empty[active]}</div>
        </>}
      </main>
      <Dock active={active} onChange={select} onAdd={() => changeOrder(true)} animated />
      {orderOpen && <Suspense fallback={null}><NewOrder onServices={() => { changeOrder(false); select('settings') }} onClose={() => changeOrder(false)} onCreated={id => {
        setNewId(id)
        changeOrder(false)
        select('cars')
        setRevision(previous => previous + 1)
        setNotice(Date.now())
      }} /></Suspense>}
      {notice > 0 && <Toast>{ru.newOrder.created}</Toast>}
    </motion.div>}
    <AnimatePresence>{welcoming && <Welcome onFinish={finish} />}</AnimatePresence>
  </>
}
