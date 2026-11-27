import { useEffect, useRef, useState } from 'react'
import { animate, useReducedMotion } from 'motion/react'
import { Minus, Plus, Trash2 } from 'lucide-react'
import { Badge, Button } from '../../components/ui'
import { groupPriceInput } from '../../components/ui/price-input'
import { ru } from '../../i18n/ru'
import { formatMoney, parseMoney } from '../../lib/money'
import { CatalogPicker } from './CatalogPicker'
import { choiceDetail } from './use-order-catalog'
import type { Choice, Line } from './order-draft'

const copy = ru.newOrder
const lineKey = (line: Choice) => line.source + ':' + line.id

export function OrderChecklist({ choices, items, add, change, remove, unavailable, loading }: {
  choices: readonly Choice[]
  items: readonly Line[]
  add: (choice: Choice) => void
  change: (line: Line) => void
  remove: (line: Line) => void
  unavailable: boolean
  loading: boolean
}) {
  const [picker, setPicker] = useState<'service' | 'product' | null>(null)
  const options = choices.filter(choice => picker === 'service' ? choice.source === 'service' : choice.source !== 'service')
  function pick(id: string) {
    const choice = options.find(option => lineKey(option) === id)
    if (choice) add(choice)
    setPicker(null)
  }
  return <>
    <h3>{copy.checklist}</h3>
    <div className="order-actions">
      <Button ghost onClick={() => setPicker(picker === 'service' ? null : 'service')} aria-expanded={picker === 'service'}
        disabled={loading || unavailable}>{copy.addService}</Button>
      <Button ghost onClick={() => setPicker(picker === 'product' ? null : 'product')} aria-expanded={picker === 'product'}
        disabled={loading || unavailable}>{copy.addProduct}</Button>
    </div>
    {picker && <div className="order-choice-search" key={picker}>
      <CatalogPicker label={picker === 'service' ? copy.searchService : copy.searchProduct} options={options.map(choice => ({
        id: lineKey(choice), name: choice.name, detail: choiceDetail(choice.source),
      }))} value="" autoOpen onSelect={pick} onBlur={() => {}} />
      {!options.length && <p className="order-muted">{copy.emptyChoices}</p>}
    </div>}
    {unavailable && <p className="order-error" role="alert">{copy.catalogError}</p>}
    <div className="order-items">
      {items.map(line => <ChecklistLine key={lineKey(line)} line={line} change={change} remove={remove} />)}
      {!items.length && <p className="order-muted">{loading ? copy.loading : copy.emptyChecklist}</p>}
    </div>
  </>
}

function ChecklistLine({ line, change, remove }: {
  line: Line; change: (line: Line) => void; remove: (line: Line) => void
}) {
  const [touched, setTouched] = useState(false)
  const price = parseMoney(line.priceText)
  const invalid = price === null || price < 0
  const lowStock = line.stock !== undefined && line.quantity > line.stock
  return <div className="order-item" aria-label={line.name}>
    <div className="order-line-main"><span>{line.name}</span>
      {line.source === 'stock' && <span className="badge" data-status="4">{copy.stock}</span>}
      {line.source === 'special' && <Badge index={3} />}
    </div>
    <div className="order-line-controls">
      <input type="checkbox" aria-label={copy.completed(line.name)} checked={line.completed}
        onChange={event => change({ ...line, completed: event.target.checked })} />
      <div className="order-quantity">
        <button type="button" aria-label={copy.fewer(line.name)} disabled={line.quantity <= 1} onClick={() => change({ ...line, quantity: line.quantity - 1 })}>
          <Minus size={14} strokeWidth={1.5} />
        </button>
        <span>{line.quantity}</span>
        <button type="button" aria-label={copy.more(line.name)} disabled={line.quantity >= Number.MAX_SAFE_INTEGER}
          onClick={() => change({ ...line, quantity: line.quantity + 1 })}><Plus size={14} strokeWidth={1.5} /></button>
      </div>
      <div className="order-price">
        {!invalid && price !== line.defaultPrice && <s>{formatMoney(line.defaultPrice)}</s>}
        <input type="text" inputMode="decimal" aria-label={copy.price(line.name)} aria-invalid={touched && invalid}
          value={line.priceText} onBlur={() => setTouched(true)}
          onChange={event => change({ ...line, priceText: groupPriceInput(event.currentTarget) })} /><span>₽</span>
      </div>
      <button type="button" className="order-remove" aria-label={copy.remove(line.name)} onClick={() => remove(line)}>
        <Trash2 size={16} strokeWidth={1.5} />
      </button>
    </div>
    {lowStock && <p className="order-warning">{copy.stockWarning(line.stock!)}</p>}
    {touched && invalid && <p className="order-error">{copy.invalidPrice}</p>}
  </div>
}

export function OrderAmount({ total }: { total: number | null }) {
  const reduced = useReducedMotion()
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
