import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { Button, Dock, Toast } from '../components/ui'
import { TemporaryOrders } from '../features/orders/TemporaryOrders'
import '../features/orders/order.css'
import { Welcome } from '../features/welcome/Welcome'
import { ru } from '../i18n/ru'
import { useNavigation } from './navigation'

const NewOrder = lazy(() => import('../features/orders/NewOrder'))

export function Workspace() {
  const [welcoming, setWelcoming] = useState(true)
  const [revision, setRevision] = useState(0)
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
      <AnimatePresence initial={false} mode="popLayout">
        <motion.main className="screen workspace" key={active}
          initial={{ opacity: 0, y: reduced ? 0 : 12 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduced ? .15 : .55, ease: [.2, .8, .2, 1] }}>
          {active === 'cars' ? <>
            <div className="order-screen-heading"><h1>{ru.headings.cars}</h1>
              <Button onClick={() => changeOrder(true)}>{ru.newOrder.accept}</Button></div>
            <TemporaryOrders revision={revision} />
          </> : <>
            <h1>{ru.headings[active]}</h1>
            <div className="empty-state">{ru.empty[active]}</div>
          </>}
        </motion.main>
      </AnimatePresence>
      <LayoutGroup><Dock active={active} onChange={select} onAdd={() => changeOrder(true)} animated /></LayoutGroup>
      {orderOpen && <Suspense fallback={null}><NewOrder onClose={() => changeOrder(false)} onCreated={() => {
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
