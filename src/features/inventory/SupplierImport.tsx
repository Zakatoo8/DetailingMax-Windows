import { useEffect, useState } from 'react'
import { Button, Modal } from '../../components/ui'
import { supplierPrice, type HeadingLevel, type SupplierPreview } from '../../db/supplier-price'
import { ru } from '../../i18n/ru'

const copy = ru.supplierPrice
const levels = [0, 1, 2, 3] as const

export function SupplierImport({ file, onClose, onFallback }: {
  file: File
  onClose: () => void
  onFallback: () => void
}) {
  const [preview, setPreview] = useState<SupplierPreview>()
  const [date, setDate] = useState('')
  const [overrides, setOverrides] = useState<Record<string, HeadingLevel>>({})
  const [reviewed, setReviewed] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    async function load() {
      try {
        if (file.size > 32 * 1024 * 1024) throw new Error(copy.tooLarge)
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()))
        const result = await supplierPrice.preview(file.name, file.lastModified, bytes)
        if (!active) return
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
    level: overrides[heading.key] ?? heading.level,
  }))
  const showStructure = !reviewed && headings.some(heading => !heading.known)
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

  return <Modal open title={showStructure ? copy.structure : copy.upload} className="supplier-dialog"
    onChange={open => { if (!open) onClose() }}>
    <div className="supplier-import">
      <p className="order-muted">{file.name}</p>
      {!preview && !error && <p role="status">{copy.reading}</p>}
      {error && <p className="order-error" role="alert">{error}</p>}
      {preview && <>
        <label className="supplier-date">{copy.date}<input type="date" required value={date}
          onChange={event => setDate(event.target.value)} /></label>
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
        {!showStructure && <p>{copy.parsed(preview.items.length, tree.filter(node => node.depth === 1).length)}</p>}
      </>}
      <div className="supplier-actions">
        <button type="button" className="supplier-link" onClick={onFallback}>{copy.otherFormat}</button>
        <Button ghost onClick={onClose}>{copy.cancel}</Button>
        {preview && (showStructure
          ? <Button disabled={!date} onClick={() => setReviewed(true)}>{copy.next}</Button>
          : <Button onClick={onFallback}>{copy.next}</Button>)}
      </div>
    </div>
  </Modal>
}
