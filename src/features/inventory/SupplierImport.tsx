import { useEffect, useState } from 'react'
import { Button, Modal } from '../../components/ui'
import { formatPriceDate, supplierPrice, type HeadingLevel, type SupplierPreview } from '../../db/supplier-price'
import { ru } from '../../i18n/ru'
import { splitHeading } from './supplier-catalog'

const copy = ru.supplierPrice
const levels = [0, 1, 2, 3] as const

export function SupplierImport({ file, onClose, onFallback, onImported }: {
  file: File
  onClose: () => void
  onFallback: () => void
  onImported: () => void
}) {
  const [preview, setPreview] = useState<SupplierPreview>()
  const [bytes, setBytes] = useState<number[]>([])
  const [date, setDate] = useState('')
  const [overrides, setOverrides] = useState<Record<string, HeadingLevel>>({})
  const [reviewed, setReviewed] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [allowOlder, setAllowOlder] = useState(false)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        if (file.size > 32 * 1024 * 1024) throw new Error(copy.tooLarge)
        const content = Array.from(new Uint8Array(await file.arrayBuffer()))
        const result = await supplierPrice.preview(file.name, file.lastModified, content)
        if (!active) return
        setBytes(content)
        setPreview(result)
        setDate(result.date)
      } catch (failure) {
        if (active) setError(typeof failure === 'string' ? failure : failure instanceof Error ? failure.message : copy.readError)
      }
    }
    void load()
    return () => { active = false }
  }, [file])

  const headings = (preview?.headings ?? []).map(heading => ({
    ...heading,
    ...splitHeading(heading.title),
    level: overrides[heading.key] ?? heading.level,
  }))
  const showStructure = !reviewed && headings.some(heading => !heading.known)
  const older = !!(date && preview?.current?.date && date < preview.current.date)
  async function replace() {
    if (!preview || !date || saving || (older && !allowOlder)) return
    setSaving(true)
    setError('')
    try {
      await supplierPrice.replace(file.name, bytes, {
        date, expectedCurrent: preview.current?.id ?? null, allowOlder, levels: overrides,
      })
      onImported()
    } catch (failure) {
      setError(typeof failure === 'string' ? failure : copy.replaceError)
    } finally {
      setSaving(false)
    }
  }
  let hasSection = false
  let hasSubsection = false
  const tree = headings.flatMap(heading => {
    if (heading.level === 0) return []
    const depth = !hasSection ? 1 : heading.level === 3 && !hasSubsection ? 2 : heading.level
    if (depth === 1) {
      hasSection = true
      hasSubsection = false
    } else if (heading.level === 2) {
      hasSubsection = true
    }
    return [{ ...heading, depth }]
  })

  return <Modal open title={showStructure ? copy.structure : preview ? copy.review : copy.upload} className="supplier-dialog"
    onChange={open => { if (!open && !saving) onClose() }}>
    <div className="supplier-import">
      <p className="order-muted">{file.name}</p>
      {!preview && !error && <p role="status">{copy.reading}</p>}
      {error && <p className="order-error" role="alert">{error}</p>}
      {preview && <>
        <label className="supplier-date">{copy.date}<input type="date" required value={date} disabled={saving}
          onChange={event => { setDate(event.target.value); setAllowOlder(false) }} /></label>
        {showStructure && <>
          <p className="order-muted">{copy.structureHint}</p>
          <div className="supplier-structure">
            <div className="supplier-headings">
              {headings.map(heading => <label key={heading.sourceRow} className="supplier-heading">
                <span><strong title={heading.title}>{heading.label}</strong>
                  {!heading.known && <small>{copy.newHeading}</small>}
                  {heading.description && <small className="supplier-heading-description">{heading.description}</small>}
                </span>
                <select aria-label={copy.levelFor(heading.label, heading.sourceRow)} value={heading.level}
                  onChange={event => setOverrides(previous => ({ ...previous, [heading.key]: Number(event.target.value) as HeadingLevel }))}>
                  {levels.map(level => <option key={level} value={level}>{copy.levels[level]}</option>)}
                </select>
              </label>)}
            </div>
            <div className="supplier-tree">
              <h3>{copy.tree}</h3>
              {tree.map(heading => <div key={heading.sourceRow} style={{ paddingInlineStart: (heading.depth - 1) * 15 }}
                data-depth={heading.depth}>{heading.label}</div>)}
              {!tree.length && <p className="order-muted">{copy.noHeadings}</p>}
            </div>
          </div>
        </>}
        {!showStructure && <>
          <p className="supplier-summary">{copy.summary(date ? formatPriceDate(date) : '—', preview.items.length, tree.filter(node => node.depth === 1).length)}</p>
          {preview.current?.date && <p className="order-muted">{copy.current(formatPriceDate(preview.current.date))}</p>}
          <div className="supplier-difference">
            {([[copy.added, preview.difference.added], [copy.removed, preview.difference.removed]] as const).map(([label, rows]) =>
              <details key={label}><summary>{label} · {rows.length}</summary>
                <ul>{rows.map((name, index) => <li key={index}>{name}</li>)}</ul></details>)}
            <p>{copy.pricesChanged} · {preview.difference.pricesChanged}</p>
            <p>{copy.stockChanged} · {preview.difference.stockChanged}</p>
          </div>
          {preview.skipped.length + preview.warnings.length > 0 && <details className="supplier-issues">
            <summary>{copy.issues(preview.skipped.length, preview.warnings.length)}</summary>
            <ul>{[...preview.skipped, ...preview.warnings].map((issue, index) =>
              <li key={index}>{copy.issue(issue.row, issue.reason)}</li>)}</ul>
          </details>}
          {older && preview.current?.date && <label className="supplier-older">
            <input type="checkbox" disabled={saving} checked={allowOlder} onChange={event => setAllowOlder(event.target.checked)}/>
            <span>{copy.older(formatPriceDate(date), formatPriceDate(preview.current.date))}</span>
          </label>}
        </>}
      </>}
      <div className="supplier-actions">
        <button type="button" className="supplier-link" disabled={saving} onClick={onFallback}>{copy.otherFormat}</button>
        <Button ghost disabled={saving} onClick={onClose}>{copy.cancel}</Button>
        {preview && (showStructure
          ? <Button disabled={!date} onClick={() => setReviewed(true)}>{copy.next}</Button>
          : <Button disabled={!date || saving || (older && !allowOlder)} onClick={() => void replace()}>{copy.replace}</Button>)}
      </div>
    </div>
  </Modal>
}
