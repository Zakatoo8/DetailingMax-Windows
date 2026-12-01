import { Dropdown } from '../../components/ui/Dropdown'
import type { PurchaseStatus } from '../../db/inventory'
import { ru } from '../../i18n/ru'

export function PurchaseSelect({ label, status, onChange, disabled }: {
  label: string
  status: PurchaseStatus
  onChange: (status: PurchaseStatus) => void
  disabled?: boolean
}) {
  return <Dropdown label={label} value={status} disabled={disabled} onChange={value=>onChange(value as PurchaseStatus)}
    options={Object.entries(ru.purchaseStatuses).map(([value,label])=>({value,label}))}/>
}
