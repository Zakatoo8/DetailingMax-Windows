import { MotionConfig } from 'motion/react'
import { AppMotionPreference } from './motion-preference'
import { AppClose } from './app-close'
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
import { resolveTheme, type Theme } from '../lib/theme'
import { ThemeChoice } from '../features/welcome/ThemeChoice'
import { getSetting, setSetting } from '../db/settings'
import type { ThemePreference } from '../features/settings/Settings'
import { Workspace } from './Workspace'
import { ErrorBoundary, observeRuntimeFailures } from './ErrorBoundary'
import { installFormFeedback } from './form-feedback'
import './style.css'

const system = matchMedia('(prefers-color-scheme: dark)')
const windowApi = isTauri() ? getCurrentWindow() : null

function App({ initialTheme, initialReduced }: { initialTheme: ThemePreference | null; initialReduced: boolean }) {
  const [preference, setPreference] = useState(initialTheme)
  const [preview, setPreview] = useState<Theme>()
  const [reduced, setReduced] = useState(initialReduced)
  const [systemDark, setSystemDark] = useState(system.matches)
  const theme = preview ?? resolveTheme(preference, systemDark)
  useEffect(() => {
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    system.addEventListener('change', update)
    return () => system.removeEventListener('change', update)
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  useEffect(() => { document.documentElement.dataset.reducedMotion = String(reduced) }, [reduced])
  function changeTheme(next: ThemePreference) {
    localStorage.setItem('theme', next)
    setPreference(next)
    if (isTauri()) void setSetting('theme', next).catch(console.error)
  }
  function changeReduced(next: boolean) {
    localStorage.setItem('reduced_motion', next ? '1' : '0')
    setReduced(next)
    if (isTauri()) void setSetting('reduced_motion', next ? '1' : '0').catch(console.error)
  }
  function toggle() { changeTheme(theme === 'dark' ? 'light' : 'dark') }
  async function chooseTheme(next: Theme) {
    if (isTauri()) await setSetting('theme', next)
    localStorage.setItem('theme', next)
    setPreference(next)
    setPreview(undefined)
  }
  return <AppMotionPreference.Provider value={reduced}><MotionConfig reducedMotion={reduced ? 'always' : 'user'}>
    <header className="titlebar">
      <span data-tauri-drag-region>DetailingMax</span>
      {windowApi && <>
        <button aria-label={ru.minimize} onClick={() => void windowApi.minimize()}><Minus size={14} /></button>
        <button aria-label={ru.maximize} onClick={() => void windowApi.toggleMaximize()}><Square size={12} /></button>
        <button aria-label={ru.close} onClick={() => void windowApi.close()}><X size={14} /></button>
      </>}
    </header>
    {import.meta.env.DEV && location.pathname === '/dev' ? <Gallery /> : preference === null
      ? <ThemeChoice onChoose={chooseTheme} onPreview={setPreview} />
      : <Workspace theme={preference} onTheme={changeTheme} reduced={reduced}
      onReduced={changeReduced} onToggleTheme={toggle} />}
    <AppClose />
  </MotionConfig></AppMotionPreference.Provider>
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

if (windowApi && import.meta.env.PROD) {
  document.addEventListener('contextmenu', event => {
    if (!(event.target instanceof Element) || !event.target.closest('input, textarea, [contenteditable="true"]')) {
      event.preventDefault()
    }
  })
  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase()
    const browserKey = ['f5', 'f7', 'f12'].includes(key)
    const browserShortcut = event.ctrlKey && !event.altKey && ['r', 'l', 'u', 'p', 's', 'f'].includes(key)
    if (browserKey || browserShortcut) event.preventDefault()
  })
}

installFormFeedback()
observeRuntimeFailures()
function readTheme(value: string | null): ThemePreference | null {
  return value === 'light' || value === 'dark' || value === 'system' ? value : null
}

async function start() {
  let theme = readTheme(localStorage.getItem('theme'))
  let reduced = localStorage.getItem('reduced_motion') === '1'
  document.documentElement.dataset.theme = resolveTheme(theme, system.matches)
  if (isTauri()) {
    const [savedTheme, savedMotion] = await Promise.allSettled([getSetting('theme'), getSetting('reduced_motion')])
    if (savedTheme.status === 'fulfilled') theme = readTheme(savedTheme.value) ?? theme
    if (savedMotion.status === 'fulfilled' && savedMotion.value !== null) reduced = savedMotion.value === '1'
    if (theme !== null) localStorage.setItem('theme', theme)
    localStorage.setItem('reduced_motion', reduced ? '1' : '0')
  }
  document.documentElement.dataset.theme = resolveTheme(theme, system.matches)
  document.documentElement.dataset.reducedMotion = String(reduced)
  createRoot(document.getElementById('root')!).render(<ErrorBoundary><App initialTheme={theme} initialReduced={reduced} /></ErrorBoundary>)
}
void start()
