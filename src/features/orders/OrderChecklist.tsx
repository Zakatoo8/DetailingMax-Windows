import { useAppReducedMotion } from '../../app/motion-preference'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { animate, AnimatePresence, motion } from 'motion/react'
import { Check, Minus, Plus, Trash2 } from 'lucide-react'
import { Badge } from '../../components/ui'
import { groupPriceInput } from '../../components/ui/price-input'
import { ru } from '../../i18n/ru'
import { formatMoney, parseMoney } from '../../lib/money'
import { normalizeCatalogName, searchCatalog } from '../../lib/catalog'
import { CatalogPicker, type PickerOption } from './CatalogPicker'
import { choiceDetail } from './use-order-catalog'
import { orderBreakdown, type Choice, type Line } from './order-draft'

const copy = ru.newOrder
const lineKey = (line: Choice) => line.source + ':' + line.id
const customPrefix = 'custom:'
const groups = ['service', 'stock', 'special'] as const

export function OrderChecklist({ choices, items, add, change, remove, loading, showErrors = false, showCompletion = false }: {
  choices: readonly Choice[]
  items: readonly Line[]
  add: (choice: Choice) => void
  change: (line: Line) => void
  remove: (line: Line) => void
  loading: boolean
  showErrors?: boolean
  showCompletion?: boolean
}) {
  const reduced = useAppReducedMotion()
  const [editKey, setEditKey] = useState('')
  const [picked, setPicked] = useState<{key: string}>()
  const [highlight, setHighlight] = useState('')
  const [edges, setEdges] = useState({ top: false, bottom: false })
  const scroll = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = scroll.current!
    const update = () => {
      const top = list.scrollTop > 1
      const bottom = list.scrollHeight - list.clientHeight - list.scrollTop > 1
      setEdges(previous => previous.top === top && previous.bottom === bottom ? previous : { top, bottom })
    }
    const observer = new ResizeObserver(update)
    observer.observe(list)
    observer.observe(rows.current!)
    list.addEventListener('scroll', update, { passive: true })
    update()
    return () => { observer.disconnect(); list.removeEventListener('scroll', update) }
  }, [])
  useEffect(() => {
    if (!picked) return
    const list = scroll.current!
    const row = Array.from(rows.current!.children).find(node => (node as HTMLElement).dataset.line === picked.key)
    if (!row) return
    const viewport = list.getBoundingClientRect()
    const bounds = row.getBoundingClientRect()
    const delta = bounds.top < viewport.top ? bounds.top - viewport.top - 3
      : bounds.bottom > viewport.bottom ? bounds.bottom - viewport.bottom + 3 : 0
    if (delta) list.scrollBy({ top: delta, behavior: reduced ? 'instant' : 'smooth' })
    setHighlight(picked.key)
    const timer = setTimeout(() => setHighlight(''), 1000)
    return () => clearTimeout(timer)
  }, [picked, reduced])
  const byId = useMemo(() => new Map(choices.map(choice => [lineKey(choice), choice])), [choices])
  const byGroup = useMemo(() => groups.map(group => choices.filter(choice => choice.source === group)), [choices])
  function options(query: string): PickerOption[] {
    const own = query.trim().slice(0, 160).trimEnd()
    const results = byGroup.flatMap((choices, groupIndex) =>
      searchCatalog(choices, query).slice(0, 12).map((choice, index) => ({
        id: lineKey(choice), name: choice.name, detail: choiceDetail(choice.source),
        group: index === 0 ? copy.orderGroups[groups[groupIndex]] : undefined,
        tone: choice.source === 'stock' || choice.source === 'special' ? choice.source : undefined,
      })))
    const exact = results.some(option => normalizeCatalogName(option.name) === normalizeCatalogName(own))
    return own && !exact ? [...results, { id: customPrefix + own, name: copy.ownPosition(own) }] : results
  }
  function pick(id: string) {
    if (id.startsWith(customPrefix)) {
      const key = Math.min(0, ...items.filter(item => item.source === 'custom').map(item => item.id)) - 1
      const choice: Choice = { source: 'custom', id: key, name: id.slice(customPrefix.length), defaultPrice: 0 }
      add(choice)
      setEditKey(lineKey(choice))
      setPicked({key: lineKey(choice)})
    } else {
      const choice = byId.get(id)
      if (choice) { add(choice); setPicked({key: lineKey(choice)}) }
    }
  }
  return <>
    <header className="order-checklist-header">
      <h3 id={showCompletion ? 'saved-checklist' : 'new-checklist'}>{copy.checklist}</h3>
      <div className="order-choice-search">
        <CatalogPicker label={copy.addPosition} placeholder={copy.addPosition} options={[]} prepareOptions={options}
          value="" onSelect={pick} onBlur={() => {}} />
      </div>
    </header>
    <div className="order-list-frame" data-overflow-top={edges.top} data-overflow-bottom={edges.bottom}>
      <div className="order-items" ref={scroll} tabIndex={0} role="region" aria-labelledby={showCompletion ? 'saved-checklist' : 'new-checklist'}>
      <div className="order-item-rows" ref={rows}>
      <AnimatePresence initial={false} mode="popLayout">
        {items.map(line => <motion.div layout={!reduced} key={lineKey(line)} data-line={lineKey(line)} data-highlight={highlight === lineKey(line)}
          initial={{ opacity: 0, x: reduced ? 0 : 16 }}
          animate={{ opacity: 1, x: 0, transition: { duration: reduced ? .01 : .5, ease: [.2,.8,.2,1] } }}
          exit={{ opacity: 0, scaleY: reduced ? 1 : .75, transition: { duration: reduced ? .01 : .18 } }}>
          <ChecklistLine line={line} change={change} remove={remove} showErrors={showErrors} showCompletion={showCompletion}
            autoEdit={editKey === lineKey(line)} onAutoEdit={()=>setEditKey('')} />
        </motion.div>)}
      </AnimatePresence>
      {!items.length && <p className="order-muted">{loading ? copy.loading : copy.emptyChecklist}</p>}
      </div>
      </div>
    </div>
  </>
}

function ChecklistLine({ line, change, remove, showErrors, showCompletion, autoEdit, onAutoEdit }: {
  line: Line; change: (line: Line) => void; remove: (line: Line) => void; showErrors: boolean
  showCompletion: boolean
  autoEdit: boolean; onAutoEdit: () => void
}) {
  const [nameDraft, setNameDraft] = useState<string>()
  function finishName() {
    const name = nameDraft?.trim()
    if (name && name !== line.name) change({ ...line, name })
    setNameDraft(undefined)
  }
  const price = parseMoney(line.priceText)
  const invalid = price === null || price < 0
  const [editing, setEditing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const priceButton = useRef<HTMLButtonElement>(null)
  const active = editing || autoEdit || invalid
  useEffect(() => {
    if (editing || autoEdit) input.current?.focus({ preventScroll: true })
  }, [editing, autoEdit])
  function finish() {
    setEditing(false)
    if (autoEdit) onAutoEdit()
  }
  const lowStock = line.stock !== undefined && line.quantity > line.stock
  return <div className="order-item" data-completed={showCompletion && line.completed} aria-label={line.name}>
    <div className="order-line-main">
      {showCompletion && <button type="button" className="order-completion" role="checkbox"
        aria-label={copy.completed(line.name)} aria-checked={line.completed}
        onClick={() => change({ ...line, completed: !line.completed })}><Check size={14} strokeWidth={2} /></button>}
      <div className="order-line-label">
        {nameDraft === undefined
        ? <button type="button" className="order-line-name" onClick={()=>setNameDraft(line.name)}>{line.name}</button>
        : <input autoFocus className="order-line-name" aria-label={copy.editName} maxLength={160}
            value={nameDraft} onChange={event=>setNameDraft(event.target.value)} onBlur={finishName}
            onKeyDown={event=>{
              if (event.key === 'Enter') { event.preventDefault(); finishName() }
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setNameDraft(undefined) }
            }}/>}
        {line.source === 'stock' && <span className="badge" data-status="4">{copy.stock}</span>}
        {line.source === 'special' && <Badge index={3} />}
      </div>
    </div>
    <div className="order-line-controls">
      <div className="order-quantity">
        <button type="button" aria-label={copy.fewer(line.name)} disabled={line.quantity <= 1}
          onClick={() => change({ ...line, quantity: line.quantity - 1 })}><Minus size={12} strokeWidth={1.5} /></button>
        <span>× {line.quantity}</span>
        <button type="button" aria-label={copy.more(line.name)} disabled={line.quantity >= Number.MAX_SAFE_INTEGER}
          onClick={() => change({ ...line, quantity: line.quantity + 1 })}><Plus size={12} strokeWidth={1.5} /></button>
      </div>
      <div className="order-price">
        {line.source !== 'custom' && !invalid && line.defaultPrice !== null && price !== line.defaultPrice && <s>{formatMoney(line.defaultPrice)}</s>}
        {active ? <><input ref={input} type="text" inputMode="decimal" aria-label={copy.price(line.name)} aria-invalid={showErrors && invalid}
          value={line.priceText} onBlur={finish} onFocus={()=>setEditing(true)}
          onKeyDown={event => { if (event.key === 'Enter') {
            event.preventDefault()
            if (!invalid) { event.currentTarget.blur(); requestAnimationFrame(()=>priceButton.current?.focus()) }
          } }}
          onChange={event => change({ ...line, priceText: groupPriceInput(event.currentTarget) })} /><span>₽</span></>
          : <button ref={priceButton} type="button" aria-label={copy.price(line.name)} onClick={()=>setEditing(true)}>{formatMoney(price!)}</button>}
      </div>
      <button type="button" className="order-remove" aria-label={copy.remove(line.name)} onClick={() => remove(line)}>
        <Trash2 size={14} strokeWidth={1.5} />
      </button>
    </div>
    {lowStock && <p className="order-warning">{copy.stockWarning(line.stock!)}</p>}
    {showErrors && invalid && <p className="order-error">{copy.requiredPrice(line.name)}</p>}
  </div>
}

export function OrderAmount({ total }: { total: number | null }) {
  const reduced = useAppReducedMotion()
  const last = useRef(0)
  const [display, setDisplay] = useState(0)
  useEffect(() => {
    if (total === null) return
    if (reduced) {
      last.current = total
      setDisplay(total)
      return
    }
    const controls = animate(last.current, total, { duration: .7, ease: [0.215, 0.61, 0.355, 1], onUpdate(value) {
      last.current = Math.round(value)
      setDisplay(last.current)
    } })
    return () => controls.stop()
  }, [total, reduced])
  return <div className="order-amount"><small>{copy.total}</small><b>{total === null ? '—' : formatMoney(display)}</b></div>
}

export function OrderFooter({ items, total, feedback, actions, showCompletion = false }: {
  items: readonly Line[]; total: number | null; feedback?: ReactNode; actions: ReactNode; showCompletion?: boolean
}) {
  const { count, positionLabel, services, products } = orderBreakdown(items)
  const labels = ru.orderStage22
  const amount = (value: number | null) => value === null ? '—' : formatMoney(value)
  return <footer className="order-footer">
    <div className="order-feedback" tabIndex={feedback ? 0 : undefined}>{feedback}</div>
    <p className="order-breakdown">
      {count ? `${count} ${positionLabel} · ${labels.services} ${amount(services)} · ${labels.products} ${amount(products)}` : labels.noPositions}
      {showCompletion && <span>{labels.completion(items.filter(line => line.completed).length, count)}</span>}
    </p>
    <div className="order-totals"><OrderAmount total={total} /><div className="order-footer-actions">{actions}</div></div>
  </footer>
}
