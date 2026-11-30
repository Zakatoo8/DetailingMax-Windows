import { useAppReducedMotion } from './motion-preference'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Dock, Toast, tabs, type Tab } from '../components/ui'
import { orders, type OrderSummary } from '../db/orders'
import { getSetting } from '../db/settings'
import type { SearchHit } from '../db/preferences'
import type { Section, SettingsProps } from '../features/settings/Settings'
import type { ClientPrefill } from '../features/clients/Clients'
import type { Choice } from '../features/orders/order-draft'
import '../features/inventory/inventory.css'
import { Cars } from '../features/cars/Cars'
import '../features/orders/order.css'
import { Welcome } from '../features/welcome/Welcome'
import { track } from '../lib/track'
import { ru } from '../i18n/ru'
import { useNavigation } from './navigation'

const Calendar = lazy(() => import('../features/calendar/Calendar').then(module => ({default:module.Calendar})))
const Clients = lazy(() => import('../features/clients/Clients').then(module => ({default:module.Clients})))
const OrderDetails = lazy(() => import('../features/cars/OrderDetails'))
const Inventory = lazy(() => import('../features/inventory/Inventory').then(module => ({ default: module.Inventory })))
const Settings = lazy(() => import('../features/settings/Settings').then(module => ({default:module.Settings})))
const CommandSearch = lazy(() => import('../features/settings/CommandSearch').then(module => ({default:module.CommandSearch})))
const DiagnosticsPanel = lazy(() => import('../features/settings/DiagnosticsPanel'))
const NewOrder = lazy(() => import('../features/orders/NewOrder'))

export function Workspace({onToggleTheme,...settings}:SettingsProps&{onToggleTheme:()=>void}) {
  const [welcoming, setWelcoming] = useState(true)
  const [diagnosticsOpen,setDiagnosticsOpen] = useState(false)
  const [searchOpen,setSearchOpen] = useState(false)
  const [searchTarget,setSearchTarget] = useState<SearchHit>()
  const [settingsVisit,setSettingsVisit] = useState(0)
  const [section,setSection] = useState<Section>()
  const [searchError,setSearchError] = useState('')
  const [detail, setDetail] = useState<OrderSummary>()
  const [prefill, setPrefill] = useState<ClientPrefill>()
  const [initialItem, setInitialItem] = useState<Choice>()
  const [revision, setRevision] = useState(0)
  const [newId, setNewId] = useState<number | null>(null)
  const [notice, setNotice] = useState(0)
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(0), 2200)
    return () => clearTimeout(timeout)
  }, [notice])
  const { active, orderOpen, select, changeOrder } = useNavigation()
  const finish = useCallback(() => {
    void getSetting('startup_tab').then(tab=>{if(tabs.includes(tab as Tab))select(tab as Tab)},()=>{}).finally(()=>setWelcoming(false))
  }, [select])
  const reduced = useAppReducedMotion()
  useEffect(() => { if (!welcoming) track('tab_'+active) },[active,welcoming])
  useEffect(() => {
    if (welcoming) return
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyD' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault();setDiagnosticsOpen(true)
      } else if (event.ctrlKey && event.code === 'KeyN') {
        event.preventDefault()
        if (!document.querySelector('[role="dialog"]')) changeOrder(true)
      } else if(event.ctrlKey && event.code==='KeyK' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault();setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [welcoming, changeOrder])
  return <>
    {!welcoming && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      transition={{ duration: reduced ? .15 : .9 }}>
      <main className="screen workspace">
        <div hidden={active !== 'cars'} className="h-full workspace-panel"><Cars revision={revision} newId={newId} /></div>
        {active === 'goods' && <div className='workspace-panel'><Suspense fallback={null}><Inventory target={searchTarget?.kind==='stock'||searchTarget?.kind==='special'?searchTarget:undefined}
          onAddToOrder={item => {
            setInitialItem({ source: 'special', id: item.id, name: item.name, defaultPrice: item.price })
            changeOrder(true)
          }} /></Suspense></div>}
        {active === 'settings' && <div className='workspace-panel'><Suspense fallback={null}><Settings key={settingsVisit} {...settings} onDiagnostics={()=>setDiagnosticsOpen(true)} target={section} onTargetHandled={() => setSection(undefined)} /></Suspense></div>}
        {active === 'calendar' && <div className='workspace-panel'><Suspense fallback={null}><Calendar onOrder={setDetail} /></Suspense></div>}
        {active === 'clients' && <div className='workspace-panel'><Suspense fallback={null}><Clients targetId={searchTarget?.kind==='client'?searchTarget.id:undefined} onTargetHandled={()=>setSearchTarget(undefined)} revision={revision} onOrder={setDetail}
          onNew={draft=>{setPrefill(draft);changeOrder(true)}} /></Suspense></div>}
      </main>
      <Dock active={active} onChange={tab => { setSection(undefined); if (tab === 'settings') setSettingsVisit(value => value + 1); select(tab) }} onAdd={() => changeOrder(true)} animated />
      {orderOpen && <Suspense fallback={null}><NewOrder prefill={prefill} initialItem={initialItem}
        onServices={() => { setPrefill(undefined);setInitialItem(undefined);changeOrder(false);setSection('services');select('settings') }}
        onClose={() => {setPrefill(undefined);setInitialItem(undefined);changeOrder(false)}} onCreated={id => {
        setPrefill(undefined)
        setInitialItem(undefined)
        setNewId(id)
        changeOrder(false)
        select('cars')
        setRevision(previous => previous + 1)
        setNotice(Date.now())
      }} /></Suspense>}
      {detail&&<Suspense fallback={null}><OrderDetails order={detail} onClose={()=>setDetail(undefined)}
        onSaved={()=>{setDetail(undefined);setRevision(n=>n+1)}} /></Suspense>}
      {searchOpen&&<Suspense fallback={null}><CommandSearch onClose={()=>setSearchOpen(false)} onAction={action=>{
        setSearchOpen(false);setSearchTarget(undefined)
        if(action==='new')changeOrder(true)
        else if(action==='theme')onToggleTheme()
        else {setSection(undefined);select(action)}
      }} onHit={hit=>{
        setSearchOpen(false);setSearchTarget(hit)
        if(hit.kind==='client')select('clients')
        else if(hit.kind==='order'){
          select('cars');void orders.summaries().then(list=>{
            const order=list.find(item=>item.id===hit.id)
            if(order)setDetail(order)
            else setSearchError('Заказ больше недоступен')
          },()=>setSearchError('Не удалось открыть заказ'))
        } else if(hit.kind==='service'){setSection('services');select('settings')}
        else select('goods')
      }} /></Suspense>}
      {diagnosticsOpen&&<Suspense fallback={null}><DiagnosticsPanel onClose={()=>setDiagnosticsOpen(false)} /></Suspense>}
      {searchError&&<Toast>{searchError} <button onClick={()=>setSearchError('')}>{ru.close}</button></Toast>}
      {notice > 0 && <Toast>{ru.newOrder.created}</Toast>}
    </motion.div>}
    <AnimatePresence>{welcoming && <Welcome onFinish={finish} />}</AnimatePresence>
  </>
}
