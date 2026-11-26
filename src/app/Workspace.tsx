import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { Dock, Modal } from '../components/ui'
import { Welcome } from '../features/welcome/Welcome'
import { ru } from '../i18n/ru'
import { useNavigation } from './navigation'

export function Workspace() {
  const [welcoming, setWelcoming] = useState(true)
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
          <h1>{ru.headings[active]}</h1>
          <div className="empty-state">{ru.empty[active]}</div>
        </motion.main>
      </AnimatePresence>
      <LayoutGroup><Dock active={active} onChange={select} onAdd={() => changeOrder(true)} animated /></LayoutGroup>
      <Modal open={orderOpen} onChange={changeOrder} title={ru.add}><p>{ru.orderPlaceholder}</p></Modal>
    </motion.div>}
    <AnimatePresence>{welcoming && <Welcome onFinish={finish} />}</AnimatePresence>
  </>
}
