import { useEffect, useState, type FormEvent } from 'react'
import { Button, Field } from '../../components/ui'
import { scheduling, type WorkResource } from '../../db/scheduling'
import { ru } from '../../i18n/ru'

export function WorkResources() {
  const [items, setItems] = useState<WorkResource[]>([])
  const [draft, setDraft] = useState<WorkResource>({ id: null, kind: 'bay', name: '', archived: false })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void scheduling.list().then(setItems, () => setError(ru.planning.loadError)) }, [])
  async function save(event: FormEvent) {
    event.preventDefault(); if (busy) return
    setBusy(true); setError('')
    try {
      await scheduling.save(draft); setItems(await scheduling.list())
      setDraft({ id: null, kind: draft.kind, name: '', archived: false })
    } catch (cause) { setError(typeof cause === 'string' ? cause : ru.planning.saveError) }
    finally { setBusy(false) }
  }
  return <div className="inventory-form">
    <p className="order-muted">{ru.planning.resourcesHint}</p>
    {items.map(item => <Button ghost key={item.id} onClick={() => setDraft({ ...item })}>
      {ru.planning[item.kind]} · {item.name}{item.archived ? ' · '+ru.planning.archived : ''}
    </Button>)}
    <form className="inventory-form" onSubmit={save}><fieldset disabled={busy} className="inventory-form">
      <div className="inventory-controls">{(['bay', 'worker'] as const).map(kind =>
        <Button ghost key={kind} disabled={draft.id !== null} aria-pressed={draft.kind === kind} onClick={() => setDraft({ ...draft, kind })}>{ru.planning[kind]}</Button>)}</div>
      <Field label={ru.planning.name} required maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })}/>
      {draft.id !== null && <label><input type="checkbox" checked={draft.archived} onChange={e => setDraft({ ...draft, archived: e.target.checked })}/> {ru.planning.archived}</label>}
      {error && <p role="alert" className="order-error">{error}</p>}
      <div className="inventory-controls"><Button type="submit">{ru.planning.save}</Button>
        <Button ghost onClick={() => setDraft({ id: null, kind: draft.kind, name: '', archived: false })}>{ru.planning.newResource}</Button></div>
    </fieldset></form>
  </div>
}
