import { listen } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, Modal, Toast } from '../components/ui'
import { ru } from '../i18n/ru'
import { invoke } from '../lib/track'

interface Guard { dirty?: boolean; busy?: boolean; flush?: () => Promise<void> }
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

export function AppClose() {
  const [dialog, setDialog] = useState<'confirm' | 'closing'>()
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function close(discard = false) {
    if (pending.current) return
    flushSync(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    const active = [...guards].map(guard => guard.current)
    if (active.some(guard => guard.busy)) {
      setError(copy.busy)
      return
    }
    setError('')
    if (!discard && active.some(guard => guard.dirty)) {
      setDialog('confirm')
      return
    }
    pending.current = true
    setDialog('closing')
    try {
      await Promise.all(active.map(guard => guard.flush?.()))
      await invoke('confirm_app_close')
    } catch (reason) {
      pending.current = false
      setDialog(undefined)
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
    {dialog && <Modal open title={dialog === 'confirm' ? copy.title : copy.closing} className="app-close-modal"
      hideClose={dialog === 'closing'} onChange={open => { if (!open && !pending.current) setDialog(undefined) }}>
      {dialog === 'confirm' ? <>
        <p>{copy.message}</p>
        <div className="supplier-actions">
          <Button ghost onClick={()=>setDialog(undefined)}>{copy.continue}</Button>
          <Button onClick={()=>void close(true)}>{copy.discard}</Button>
        </div>
      </> : <p role="status">{copy.savingDraft}</p>}
    </Modal>}
    {error && <Toast>{error} <button type="button" onClick={()=>setError('')}>{ru.close}</button></Toast>}
  </>
}
