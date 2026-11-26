import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from '@tauri-apps/api/core'
import { Minus, Square, X } from 'lucide-react'
import '@fontsource/manrope/400.css'
import '@fontsource/manrope/500.css'
import '@fontsource/manrope/600.css'
import '@fontsource/manrope/700.css'
import '@fontsource/manrope/800.css'
import { Badge, Button, Card, Dock, Field, Modal, Plate, Segmented, Toast, type Tab } from '../components/ui'
import { ru } from '../i18n/ru'
import { resolveTheme } from '../lib/theme'
import { Workspace } from './Workspace'
import './style.css'

const system = matchMedia('(prefers-color-scheme: dark)')
const windowApi = isTauri() ? getCurrentWindow() : null

function App() {
  const [preference, setPreference] = useState(() => localStorage.getItem('theme'))
  const [systemDark, setSystemDark] = useState(system.matches)
  const theme = resolveTheme(preference, systemDark)
  useEffect(() => {
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    system.addEventListener('change', update)
    return () => system.removeEventListener('change', update)
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark'
    localStorage.setItem('theme', next)
    setPreference(next)
  }
  return <>
    <header className="titlebar">
      <span data-tauri-drag-region>DetailingMax</span>
      <button onClick={toggle} aria-label={ru.theme}>{theme === 'dark' ? ru.dark : ru.light}</button>
      {windowApi && <>
        <button aria-label={ru.minimize} onClick={() => void windowApi.minimize()}><Minus size={14} /></button>
        <button aria-label={ru.maximize} onClick={() => void windowApi.toggleMaximize()}><Square size={12} /></button>
        <button aria-label={ru.close} onClick={() => void windowApi.close()}><X size={14} /></button>
      </>}
    </header>
    {import.meta.env.DEV && location.pathname === '/dev' ? <Gallery /> : <Workspace />}
  </>
}

function Gallery() {
  const [tab, setTab] = useState<Tab>('cars')
  const [view, setView] = useState<string>(ru.cards)
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState(0)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(0), 2200)
    return () => clearTimeout(timer)
  }, [notice])
  return <main className="screen">
    <h1>{ru.components}</h1>
    <div className="demo-row">
      <Button>{ru.primary}</Button><Button ghost>{ru.secondary}</Button>
      <Segmented options={[ru.cards, ru.list]} value={view} onChange={setView} label={ru.components} />
    </div>
    <Card><strong>{ru.card}</strong><Plate>Н 016 КМ 164</Plate>
      <div className="demo-row">{ru.statuses.map((status, index) => <Badge index={index} key={status} />)}</div>
      <Field label={ru.field} />
    </Card>
    <div className="demo-row">
      <Button onClick={() => setOpen(true)}>{ru.open}</Button>
      <Button ghost onClick={() => setNotice(Date.now())}>{ru.toast}</Button>
    </div>
    <Dock active={tab} onChange={setTab} onAdd={() => setOpen(true)} />
    <Modal open={open} onChange={setOpen} title={ru.dialog}><Field label={ru.field} /></Modal>
    {notice > 0 && <Toast>{ru.message}</Toast>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
