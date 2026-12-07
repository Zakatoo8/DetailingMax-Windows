import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { searchCatalog } from '../../lib/catalog'
import { ru } from '../../i18n/ru'

export interface PickerOption {
  id: string
  name: string
  aliases?: readonly string[]
  detail?: string
  group?: string
  tone?: 'stock' | 'special'
}

export function CatalogPicker({ label, options, value, onSelect, onBlur, disabled, error, hideErrorText = false, autoOpen = false, prepareOptions, placeholder }: {
  label: string
  options: readonly PickerOption[]
  value: string
  onSelect: (id: string) => void
  onBlur: () => void
  disabled?: boolean
  autoOpen?: boolean
  error?: string
  hideErrorText?: boolean
  placeholder?: string
  prepareOptions?: (query: string) => PickerOption[]
}) {
  const id = useId()
  const scroller = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLLabelElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(autoOpen)
  const [active, setActive] = useState(0)
  const filtered = prepareOptions ? prepareOptions(query) : searchCatalog(options, query)
  const current = Math.min(active, filtered.length - 1)
  const selected = options.find(option => option.id === value)
  const virtual = useVirtualizer({
    count: filtered.length, getScrollElement: () => scroller.current,
    estimateSize: () => 36, overscan: 6, enabled: filtered.length > 50,
  })
  useLayoutEffect(() => {
    if (!open || disabled) return
    const anchor = field.current!
    const menu = scroller.current!
    menu.setAttribute('popover', 'manual')
    menu.showPopover()
    function measure() {
      const rect = anchor.getBoundingClientRect()
      const below = window.innerHeight - rect.bottom - 12
      const above = rect.top - 48
      const flip = below < 212 && above > below
      const width = Math.min(Math.max(rect.width, 185), window.innerWidth - 24)
      menu.style.left = Math.min(rect.left, window.innerWidth - width - 12) + 'px'
      menu.style.width = width + 'px'
      menu.style.top = flip ? 'auto' : rect.bottom + 5 + 'px'
      menu.style.bottom = flip ? window.innerHeight - rect.top + 5 + 'px' : 'auto'
      menu.style.maxHeight = Math.min(250, Math.max(0, flip ? above : below)) + 'px'
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(anchor)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      observer.disconnect()
      menu.hidePopover()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, disabled])
  function choose(option: PickerOption) {
    onSelect(option.id)
    setOpen(false)
    setQuery('')
  }
  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setQuery('')
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = open ? Math.max(0, Math.min(current + (event.key === 'ArrowDown' ? 1 : -1), filtered.length - 1)) : 0
      setOpen(true)
      setActive(next)
      if (filtered.length > 50) virtual.scrollToIndex(next, { align: 'auto' })
      else document.getElementById(id + '-option-' + next)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (filtered[current]) choose(filtered[current])
    }
  }
  function option(entry: PickerOption, index: number, start?: number) {
    return <div key={entry.id} data-index={start === undefined ? undefined : index}
      ref={start === undefined ? undefined : virtual.measureElement}
      style={start === undefined ? undefined : { position: 'absolute', width: '100%', top: start }}>
      {entry.group && <div className="order-option-heading" aria-hidden="true">{entry.group}</div>}
      <div id={id + '-option-' + index} role="option" aria-selected={index === current}
      className="order-option"
      onPointerMove={() => setActive(index)}
      onMouseDown={event => event.preventDefault()} onClick={() => choose(entry)}>
      {entry.name}{entry.detail && <small data-tone={entry.tone}>{entry.detail}</small>}
    </div></div>
  }
  return <div className="order-picker">
    <label className="field" ref={field} data-disabled={!!disabled}>
      {!placeholder && <span>{label}</span>}
      <input role="combobox" aria-label={placeholder ? label : undefined} placeholder={placeholder} aria-expanded={open && !disabled} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && current >= 0 ? id + '-option-' + current : undefined}
        aria-invalid={!!error} disabled={disabled} autoComplete="off" autoFocus={autoOpen}
        value={open ? query : selected?.name ?? ''}
        onClick={() => { if (!open) { setActive(0); setOpen(true) } }}
        onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true); scroller.current?.scrollTo(0, 0) }}
        onKeyDown={key} onBlur={() => { setOpen(false); setQuery(''); onBlur() }} />
    </label>
    {error && !hideErrorText && <p className="order-error">{error}</p>}
    {open && !disabled && <div id={id} role="listbox" className="order-options" ref={scroller}>
      {filtered.length > 50 ? <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map(row => option(filtered[row.index], row.index, row.start))}
      </div> : filtered.map((entry, index) => option(entry, index))}
      {!filtered.length && <div className="order-picker-empty">{ru.newOrder.noResults}</div>}
    </div>}
  </div>
}
