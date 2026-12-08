import { useRef, useState, type FormEvent } from 'react'
import { useCloseDraft } from '../../app/app-close'
import { Modal, Button, Field } from '../../components/ui'
import { inventory } from '../../db/inventory'
import type { Product, Service } from '../../db/records'
import { formatMoneyNumber, parseMoney } from '../../lib/money'
import { groupPriceInput } from '../../components/ui/price-input'

type Props = { onClose: () => void; onSaved: () => void } &
  ({ kind: 'stock'; item?: Product; defaultThreshold: number } | { kind: 'service'; item?: Service })
export function StockEditor(props: Props) {
  const [busy,setBusy] = useState(false)
  const [dirty,setDirty] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const [error,setError] = useState('')
  const stock = props.kind === 'stock' ? props.item : undefined
  const service = props.kind === 'service' ? props.item : undefined
  const isStock = props.kind === 'stock'
  const draft = useCloseDraft({
    id: props.kind + ':' + (props.item?.id ?? 'new'), busy, dirty,
    read: () => Object.fromEntries(new FormData(formRef.current!)),
    restore: values => {
      for (const [name,value] of Object.entries(values)) {
        const field = formRef.current?.elements.namedItem(name)
        if (typeof value === 'string' && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) field.value = value
      }
      setDirty(true)
    },
  })
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const name = value('name')
    const category = value('category')
    const price = parseMoney(value('price'))
    const purchase = value('purchase') ? parseMoney(value('purchase')) : null
    const quantity = Number(value('quantity'))
    const low = Number(value('low'))
    if (!name || price === null || price < 0 || (value('purchase') && (purchase === null || purchase < 0))
      || (isStock && (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(low) || low < 0))) {
      setError('Проверьте название, цены и числовые поля.')
      return
    }
    setBusy(true)
    try {
      if(isStock) await inventory.saveStock({id:stock?.id,name,category,stock:quantity,purchasePrice:purchase,salePrice:price,lowStockThreshold:low,note:value('note')})
      else await inventory.saveService({id:service?.id,name,category:service?.category ?? '',defaultPrice:price})
      await draft.clear()
      props.onSaved()
    } catch (error) { setError(typeof error === 'string' ? error : 'Не удалось сохранить.') }
    finally { setBusy(false) }
  }
  return <Modal open title={props.item ? (isStock ? 'Редактировать товар' : 'Редактировать услугу') : (isStock ? 'Добавить товар' : 'Добавить услугу')}
    className={isStock ? 'inventory-modal stock-editor-modal' : 'inventory-modal stock-editor-modal service-editor-modal'} onChange={open=>{if(!open&&!busy)props.onClose()}}>
    <form ref={formRef} className="inventory-form" onSubmit={submit} onInput={()=>setDirty(true)}>
      <div className="stock-editor-fields">
      <Field label="Название" name="name" required defaultValue={props.item?.name} />
      {isStock && <Field label="Категория" name="category" defaultValue={stock?.category} />}
      <Field label={isStock ? 'Цена продажи, ₽' : 'Цена, ₽'} name="price" inputMode="decimal" onChange={event => groupPriceInput(event.currentTarget)} required
        defaultValue={props.item ? formatMoneyNumber(stock?.salePrice ?? service?.defaultPrice ?? 0) : ''} />
      {isStock ? <>
        <Field label="Цена закупки, ₽" name="purchase" inputMode="decimal" onChange={event => groupPriceInput(event.currentTarget)} defaultValue={stock?.purchasePrice == null ? '' : formatMoneyNumber(stock.purchasePrice)} />
        <Field label="Остаток" name="quantity" type="number" required step="1" defaultValue={stock?.stock ?? 0} />
        <Field label="Порог «Мало»" name="low" type="number" required min="0" step="1" defaultValue={stock?.lowStockThreshold ?? props.defaultThreshold} />
        <label className="field"><span>Примечание</span><textarea name="note" defaultValue={stock?.note} /></label>
      </> : null}
      </div>
      <div className="stock-editor-feedback">
        {error && <p role="alert" className="order-error">{error}</p>}
        {draft.notice}
      </div>
      <Button type="submit" disabled={busy}>Сохранить</Button>
    </form>
  </Modal>
}
