import { Minus, Plus, ShoppingBasket, Trash2 } from 'lucide-react'
import { useRef } from 'react'
import { ru } from '../../i18n/ru'

const copy = ru.supplierCart

export function SupplierQuantity({ name, quantity, manualQuantity = quantity, catalog = false,
  disabled, onAdjust, onRemove }: {
  name: string
  quantity: number
  manualQuantity?: number
  catalog?: boolean
  disabled?: boolean
  onAdjust: (delta: -1 | 1) => void
  onRemove?: () => void
}) {
  const isAdd = catalog && quantity === 0
  const increase = isAdd ? copy.addItem(name) : copy.raise(name)
  const increaseButton = useRef<HTMLButtonElement>(null)
  return <div className="supplier-cart-quantity" data-catalog={catalog} data-empty={isAdd} role="group" aria-label={name}>
    <button className="supplier-quantity-minus" type="button" disabled={disabled || manualQuantity === 0} aria-label={copy.lower(name)}
      onClick={event => {
        if (catalog && quantity === 1 && event.detail === 0) increaseButton.current?.focus()
        onAdjust(-1)
      }}><Minus size={15} strokeWidth={1.5}/></button>
    <span aria-live="polite" title={String(quantity)}>{quantity}</span>
    <button ref={increaseButton} className="supplier-quantity-plus" type="button" disabled={disabled || manualQuantity >= 10000}
      aria-label={increase} title={isAdd ? copy.add : undefined} onClick={() => onAdjust(1)}>
      {isAdd ? <ShoppingBasket size={17} strokeWidth={1.5}/> : <Plus size={15} strokeWidth={1.5}/>}
    </button>
    {onRemove && <button type="button" disabled={disabled || manualQuantity === 0} aria-label={copy.remove(name)}
      onClick={onRemove}><Trash2 size={14} strokeWidth={1.5}/></button>}
  </div>
}
