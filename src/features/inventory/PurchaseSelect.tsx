import { Dropdown } from '../../components/ui/Dropdown'
import type { PurchaseStatus } from '../../db/inventory'
import { ru } from '../../i18n/ru'

export function PurchaseSelect({ label, status, onChange }: {
  label: string
  status: PurchaseStatus
  onChange: (status: PurchaseStatus) => void
}) {
  return <Dropdown label={label} value={status} onChange={value=>onChange(value as PurchaseStatus)}
    options={Object.entries(ru.purchaseStatuses).map(([value,label])=>({value,label}))}/>
}
