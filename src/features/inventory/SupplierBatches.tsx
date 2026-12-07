import { ListSkeleton } from '../../components/ui/ListSkeleton'
import { Clipboard } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Modal, Segmented } from '../../components/ui'
import { Dropdown } from '../../components/ui/Dropdown'
import { inventory, type Purchase } from '../../db/inventory'
import { ru } from '../../i18n/ru'
import { invoke } from '../../lib/track'
import { Payments } from '../payments/Payments'
import { PurchaseSelect } from './PurchaseSelect'
import { adjustSupplierCart, importLegacyCart, supplierAmount, supplierRequest, supplierSum, waitForSupplierCart, type SupplierLine } from './supplier-cart'
import { SupplierQuantity } from './SupplierQuantity'

type Status = 'draft' | 'ordered' | 'received' | 'cancelled'
interface BatchLine extends SupplierLine {
  productId: number
  manualQuantity: number
  retail: number | null
}
interface Batch {
  id: number
  status: Status
  createdAt: string
  orderedAt: string | null
  items: BatchLine[]
}
interface HistoricalPurchase {
  source: string
  oldId: number
  status: 'pending' | 'arrived'
  createdAt: string
  receivedAt: string | null
  notes: string
  total: number
  items: SupplierLine[]
}
const copy = ru.supplierCart
const batchesCopy = ru.supplierBatches
const historyStatuses = ['ordered', 'received', 'cancelled'] as const
const date = (value: string) => new Date(value).toLocaleDateString('ru-RU')
const lineKey = (item: BatchLine) => item.productId + ':' + item.cost
const draftBatch = (batches: Batch[] | undefined) => batches?.find(batch => batch.status === 'draft')

function purchaseLines(items: readonly BatchLine[]) {
  const grouped = new Map<string, BatchLine>()
  for (const item of items) {
    const key = lineKey(item)
    const existing = grouped.get(key)
    if (existing) {
      existing.quantity += item.quantity
      existing.manualQuantity += item.manualQuantity
    } else {
      grouped.set(key, { ...item })
    }
  }
  return [...grouped.values()]
}

export function SupplierBatches({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const [history, setHistory] = useState<HistoricalPurchase[]>([])
  const [unbatched, setUnbatched] = useState<Purchase[]>([])
  const [batches, setBatches] = useState<Batch[]>()
  const [filter, setFilter] = useState('all')
  const [pending, setPending] = useState(false)
  const actionPending = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    async function load() {
      try {
        await importLegacyCart()
        await waitForSupplierCart()
        await invoke('collect_batch')
        const [rows, archived, purchases] = await Promise.all([
          invoke<Batch[]>('list_batches'),
          invoke<HistoricalPurchase[]>('legacy_supplier_history'),
          inventory.purchases(),
        ])
        if (active) { setBatches(rows); setHistory(archived); setUnbatched(purchases) }
      } catch (cause) {
        if (active) setError(typeof cause === 'string' ? cause : batchesCopy.error)
      }
    }
    void load()
    return () => { active = false }
  }, [])

  async function action(run: () => Promise<unknown>, after?: () => void) {
    if (actionPending.current) return
    actionPending.current = true
    setPending(true)
    setError('')
    setNotice('')
    try {
      await run()
      onChanged()
      after?.()
      const [rows, purchases] = await Promise.all([invoke<Batch[]>('list_batches'), inventory.purchases()])
      const previous = purchaseLines(draftBatch(batches)?.items ?? [])
      const rank = new Map(previous.map((item, index) => [lineKey(item), index]))
      draftBatch(rows)?.items.sort((a, b) => (rank.get(lineKey(a)) ?? previous.length) - (rank.get(lineKey(b)) ?? previous.length))
      setBatches(rows)
      setUnbatched(purchases)
    } catch (cause) {
      setError(typeof cause === 'string' ? cause : batchesCopy.error)
    } finally {
      actionPending.current = false
      setPending(false)
    }
  }
  function transition(id: number, next: Status) {
    return invoke<void>('transition_batch', { id, next })
  }
  async function copyRequest(items: SupplierLine[], date: Date) {
    setError('')
    setNotice('')
    try {
      await navigator.clipboard.writeText(supplierRequest(items, date))
      setNotice(copy.copied)
    } catch { setError(copy.copyError) }
  }
  const draft = draftBatch(batches)
  const items = purchaseLines(draft?.items ?? [])
  const manualProducts = new Set(items.filter(item => item.manualQuantity > 0).map(item => item.productId))
  const total = supplierSum(items, item => item.cost)
  const expectedSales = supplierSum(draft?.items ?? [], item => item.retail)
  const historyVisible = batches?.filter(batch => batch.status !== 'draft' && (filter === 'all' || batch.status === filter)) ?? []
  const importedVisible = history.filter(batch => filter === 'all' || filter === (batch.status === 'arrived' ? 'received' : 'ordered'))
  const unbatchedVisible = unbatched.filter(item => !item.managedByBatch && item.status !== 'needed' && (filter === 'all' || filter === item.status))
  return <Modal open onChange={open => { if (!open && !actionPending.current) onClose() }} title={copy.title} className="supplier-cart">
    <div className="supplier-cart-toolbar">
      <Segmented options={[copy.title, copy.history]} value={historyOpen ? copy.history : copy.title} label={copy.title}
        onChange={value => { setHistoryOpen(value === copy.history); setNotice('') }}/>
      {historyOpen && <Dropdown label={batchesCopy.filter} value={filter} onChange={setFilter}
        options={[{ value: 'all', label: batchesCopy.all }, ...historyStatuses.map(value => ({ value, label: batchesCopy.status[value] }))]}/>}
    </div>
    <div className="supplier-cart-scroll" key={String(historyOpen)} aria-busy={!batches && !error}>
      {!batches ? (error ? null : <ListSkeleton rowClassName={historyOpen ? "supplier-history" : "supplier-cart-skeleton"} />) : historyOpen ? <>
        {!historyVisible.length && !importedVisible.length && !unbatchedVisible.length && <p className="empty-state">{copy.noHistory}</p>}
        {historyVisible.map(batch => <details className="supplier-history" key={batch.id}>
          <summary><strong>№{batch.id}</strong><time>{date(batch.orderedAt ?? batch.createdAt)}</time>
            <span>{batchesCopy.status[batch.status]}</span><b>{supplierAmount(supplierSum(batch.items, item => item.cost))}</b></summary>
          <CartTable items={purchaseLines(batch.items)} getKey={lineKey}/>
          <div className="supplier-history-actions">
            <Button ghost onClick={()=>void copyRequest(purchaseLines(batch.items), new Date(batch.orderedAt ?? batch.createdAt))}>{copy.copy}</Button>
            {batch.status === 'ordered' && (['received', 'cancelled'] as const).map(next =>
              <Button ghost key={next} disabled={pending} onClick={()=>void action(async()=>{
                await transition(batch.id,next)
                if (next==='cancelled') await invoke('collect_batch')
              })}>{batchesCopy.action[next]}</Button>)}
          </div>
          {(batch.status === 'ordered' || batch.status === 'received') &&
            <Payments kind="supplier" id={batch.id} total={supplierSum(batch.items, item => item.cost)}/>}
        </details>)}
        {importedVisible.length > 0 && <section className="supplier-legacy">
          <h3>{batchesCopy.legacyHistory}</h3>
          {importedVisible.map(batch => <details className="supplier-history" key={batch.source + ':' + batch.oldId}>
            <summary><strong>№{batch.oldId}</strong><time>{date(batch.createdAt)}</time>
              <span>{batchesCopy.status[batch.status==='arrived'?'received':'ordered']}</span><b>{supplierAmount(batch.total)}</b></summary>
            <CartTable items={batch.items}/>
            {batch.notes && <p>{batch.notes}</p>}
            <div className="supplier-history-actions"><Button ghost onClick={()=>void copyRequest(batch.items,new Date(batch.createdAt))}>{copy.copy}</Button></div>
          </details>)}
        </section>}
        {unbatchedVisible.length > 0 && <section className="supplier-legacy">
          <h3>{copy.unbatched}</h3>
          {unbatchedVisible.map(item => <div className="supplier-history-line" key={item.id}>
            <div><strong>{item.name}</strong><small>{copy.fromCustomerOrder(item.orderId, item.quantity)}</small></div>
            <PurchaseSelect label={copy.purchaseStatus(item.name)} status={item.status} disabled={pending || item.archived}
              onChange={status=>void action(async()=>{
                await inventory.purchaseStatus(item.id,status)
                await invoke('collect_batch')
              })}/>
          </div>)}
        </section>}
      </> : items.length ? <CartTable items={items} getKey={lineKey} renderQuantity={item =>
        <SupplierQuantity name={item.name} quantity={item.quantity} manualQuantity={item.manualQuantity}
          disabled={pending || (item.manualQuantity === 0 && manualProducts.has(item.productId))}
          onAdjust={delta=>void action(()=>adjustSupplierCart(item.productId,delta))}
          onRemove={()=>void action(()=>adjustSupplierCart(item.productId,-item.manualQuantity))}/>
        } renderSource={item => item.quantity > item.manualQuantity
          ? copy.fromOrders(item.quantity - item.manualQuantity) : undefined}/>
        : <p className="empty-state">{copy.empty}</p>}
    </div>
    {historyOpen && <div className="supplier-cart-feedback">
      {error ? <p role="alert">{error}</p> : <p role="status">{notice}</p>}
    </div>}
    {!historyOpen && <footer className="supplier-cart-footer">
      <dl>
        <div><dt>{copy.positions}</dt><dd>{items.length}</dd></div>
        <div><dt>{copy.pieces}</dt><dd>{items.reduce((sum, item) => sum + item.quantity, 0)}</dd></div>
        <div><dt>{copy.margin}</dt><dd>{total === null || expectedSales === null || !Number.isSafeInteger(expectedSales - total)
          ? copy.marginUnavailable : supplierAmount(expectedSales - total)}</dd></div>
        <div className="supplier-payable"><dt>{copy.payable}</dt><dd>{supplierAmount(total)}</dd></div>
      </dl>
      <div className="supplier-cart-actions">
        <div className="supplier-cart-feedback">
          {error ? <p role="alert">{error}</p> : <p role="status">{notice}</p>}
        </div>
        <Button ghost disabled={!items.length || pending} onClick={()=>void copyRequest(items,new Date())}><Clipboard size={16} strokeWidth={1.5}/>{copy.copy}</Button>
        <Button disabled={!draft || !items.length || pending} onClick={()=>{
          if (draft) void action(()=>transition(draft.id,'ordered'),()=>{
            setFilter('all'); setHistoryOpen(true); setNotice(copy.ordered(draft.id))
          })
        }}>{copy.order}</Button>
      </div>
    </footer>}
  </Modal>
}

function CartTable<T extends SupplierLine>({ items, getKey, renderQuantity, renderSource }: {
  items: T[]
  getKey?: (item: T) => string
  renderQuantity?: (item: T) => ReactNode
  renderSource?: (item: T) => string | undefined
}) {
  return <div className="supplier-table-wrap"><table className="supplier-table" data-editable={!!renderQuantity}>
    <colgroup><col className="supplier-column-number"/><col/><col className="supplier-column-price"/>
      <col className="supplier-column-quantity"/><col className="supplier-column-price"/></colgroup>
    <thead><tr>{[copy.number, copy.name, copy.wholesale, copy.quantity, copy.sum].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{items.map((item, index) => {
      const source = renderSource?.(item)
      return <tr key={getKey?.(item) ?? index}><td>{index+1}</td><th scope="row">{item.name}{source && <small>{source}</small>}</th>
        <td>{supplierAmount(item.cost)}</td><td>{renderQuantity ? renderQuantity(item) : item.quantity}</td>
        <td>{supplierAmount(item.cost === null ? null : item.cost * item.quantity)}</td></tr>
    })}</tbody>
  </table></div>
}
