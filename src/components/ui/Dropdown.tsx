import * as Select from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { useEffect, useState } from 'react'

export function Dropdown({ label, value, options, onChange, disabled, className = '' }: {
  label: string
  value: string | number
  options: readonly { value: string | number; label: string }[]
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    function closeMenu(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      // The surrounding dialog must stay open when only its list is dismissed.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', closeMenu, true)
    return () => window.removeEventListener('keydown', closeMenu, true)
  }, [open])
  const optionValue = (value: string | number) => 'option:' + value
  const selected = options.find(option => optionValue(option.value) === optionValue(value))
  return <Select.Root value={selected ? optionValue(selected.value) : ''} disabled={disabled} open={open} onOpenChange={setOpen}
    onValueChange={value => { if (value.startsWith('option:')) onChange(value.slice(7)) }}>
    <Select.Trigger aria-label={label} className={`ui-select ${className}`}>
      <Select.Value placeholder="—" />
      <Select.Icon asChild><ChevronDown size={15} strokeWidth={1.5} /></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content position="popper" align="start" sideOffset={5} className="ui-select-menu">
        <Select.ScrollUpButton className="ui-select-scroll"><ChevronUp size={14} /></Select.ScrollUpButton>
        <Select.Viewport className="ui-select-viewport">
          {options.map(option => <Select.Item key={optionValue(option.value)} value={optionValue(option.value)} className="ui-select-item">
            <Select.ItemText>{option.label}</Select.ItemText>
            <Select.ItemIndicator><Check size={15} strokeWidth={1.75} /></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Viewport>
        <Select.ScrollDownButton className="ui-select-scroll"><ChevronDown size={14} /></Select.ScrollDownButton>
      </Select.Content>
    </Select.Portal>
  </Select.Root>
}
