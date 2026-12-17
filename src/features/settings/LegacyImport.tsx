import { useState } from 'react'
import { open, save } from '@tauri-apps/plugin-dialog'
import { Button } from '../../components/ui'
import { ru } from '../../i18n/ru'
import { invoke } from '../../lib/track'

interface Report {
  source: string
  tables: Record<string, number>
  added: number
  merged: number
  skipped: number
  issues: string[]
}

const copy = ru.legacyImport
const filters = [{ name: 'SQLite', extensions: ['db', 'sqlite', 'sqlite3'] }]

export function LegacyImport() {
  const [preview, setPreview] = useState<{ path: string | null; report: Report }>()
  const [report, setReport] = useState<Report>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (cause) { setError(typeof cause === 'string' ? cause : copy.error) }
    finally { setBusy(false) }
  }
  function select(installed: boolean) {
    void run(async () => {
      const path = installed ? null : await open({ filters, multiple: false })
      if (!installed && path === null) return
      setPreview(undefined)
      setReport(undefined)
      const result = await invoke<Report>('preview_legacy', { path })
      setPreview({ path, report: result })
      setReport(result)
    })
  }
  function apply() {
    if (!preview) return
    void run(async () => {
      const backup = await save({ filters, defaultPath: 'DetailingMax-before-import.sqlite3' })
      if (!backup) return
      const result = await invoke<Report>('import_legacy', {
        path: preview.path, source: preview.report.source, backup,
      })
      setPreview(undefined)
      setReport(result)
    })
  }
  const empty = report && Object.values(report.tables).every(count => count === 0)
  return <section className="inventory-form">
    <h3>{copy.title}</h3>
    <p>{copy.help}</p>
    <div className="inventory-controls">
      <Button ghost disabled={busy} onClick={() => select(true)}>{copy.installed}</Button>
      <Button ghost disabled={busy} onClick={() => select(false)}>{copy.select}</Button>
      {preview&&<Button disabled={busy || preview.report.added+preview.report.merged===0} onClick={apply}>{copy.apply}</Button>}
    </div>
    {error&&<p role="alert" className="order-error">{error}</p>}
    {report&&<div role="status">
      <p>{preview?copy.preview:copy.complete}</p>
      {empty && <p>{copy.empty}</p>}
      <p>{copy.counts(report.added, report.merged, report.skipped)}</p>
      <details><summary>{copy.details}</summary>
        <ul>{Object.entries(report.tables).map(([table,count])=><li key={table}>{table} · {count}</li>)}</ul>
        {report.issues.length>0&&<ul>{report.issues.map((issue,i)=><li key={i}>{issue}</li>)}</ul>}
      </details>
    </div>}
  </section>
}
