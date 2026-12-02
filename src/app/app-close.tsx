import { listen } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Modal, Toast } from '../components/ui'
import { ru } from '../i18n/ru'
import { hasActiveRequests, invoke } from '../lib/track'
import { getSetting, setSetting } from '../db/settings'

interface Guard { busy?: boolean; flush?: () => Promise<void> }
const guards = new Set<{ current: Guard }>()
const copy = ru.appClose

export function useAppCloseGuard(guard: Guard) {
  const ref = useRef(guard)
  useLayoutEffect(() => { ref.current = guard }, [guard])
  useLayoutEffect(() => {
    guards.add(ref)
    return () => { guards.delete(ref) }
  }, [])
}

export function useCloseDraft<T>({ id, busy, dirty, read, restore, ready = true }: {
  id: string; busy: boolean; dirty: boolean; read: () => T; restore: (value: T) => void; ready?: boolean
}) {
  const key = 'draft:close:v1:' + id
  const [notice, setNotice] = useState('')
  const active = useRef({ dirty, restore })
  const persisted = useRef(false)
  useLayoutEffect(() => { active.current = { dirty, restore } }, [dirty, restore])
  useEffect(() => {
    if (!ready || !isTauri()) return
    let mounted = true
    void getSetting(key).then(value => {
      if (!mounted || !value) return
      persisted.current = true
      if (active.current.dirty) return
      active.current.restore(JSON.parse(value) as T)
      setNotice(ru.newOrder.draftRestored)
    }).catch(() => { if (mounted) setNotice(ru.newOrder.draftRead) })
    return () => { mounted = false }
  }, [key, ready])
  const saved = useRef(false)
  useAppCloseGuard({ busy, flush: async () => {
    if (!saved.current && (dirty || persisted.current)) {
      await setSetting(key, dirty ? JSON.stringify(read()) : '')
    }
  } })
  return {
    notice: notice ? <p className="order-muted" role="status">{notice}</p> : null,
    clear: async (alreadyCleared = false) => {
      saved.current = true
      setNotice('')
      if (!alreadyCleared && persisted.current) {
        await setSetting(key, '').catch(() => setNotice(ru.newOrder.draftSave))
      }
      persisted.current = false
    },
    resume: () => { saved.current = false },
  }
}

export function AppClose() {
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function close() {
    if (pending.current) return
    flushSync(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    pending.current = true
    setError('')
    setClosing(true)
    try {
      const deadline = performance.now() + 15_000
      while (hasActiveRequests() || [...guards].some(guard => guard.current.busy)) {
        if (performance.now() >= deadline) throw copy.busy
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      const results = await Promise.allSettled([...guards].map(async guard => guard.current.flush?.()))
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
      await invoke('confirm_app_close')
    } catch (reason) {
      pending.current = false
      setClosing(false)
      setError(typeof reason === 'string' ? reason : copy.error)
    }
  }
  useEffect(() => {
    if (!isTauri()) return
    let active = true
    let unlisten: (() => void) | undefined
    void listen('app-close-requested', () => { void close() }).then(remove => {
      if (!active) { remove(); return }
      unlisten = remove
      return invoke('enable_close_guard')
    }).catch(() => { if (active) setError(copy.error) })
    return () => { active = false; unlisten?.() }
  }, [])
  return <>
    {closing && <Modal open title={copy.closing} className="app-close-modal" hideClose onChange={() => {}}>
      <p role="status">{copy.savingDraft}</p>
    </Modal>}
    {error && <Toast>{error} <button type="button" onClick={()=>setError('')}>{ru.close}</button></Toast>}
  </>
}
