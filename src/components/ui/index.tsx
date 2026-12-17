import { useAppReducedMotion } from '../../app/motion-preference'
import * as Dialog from '@radix-ui/react-dialog'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { motion, usePresence } from 'motion/react'
import { Plus, Settings, X } from 'lucide-react'
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { track } from '../../lib/track'
import { isValidPlate, normalizePlate } from '../../lib/plate'
import { ru } from '../../i18n/ru'

export function Button({ ghost, className = '', ...props }: ComponentProps<'button'> & { ghost?: boolean }) {
  return <button type="button" {...props} className={`btn ${ghost ? 'ghost' : ''} ${className}`} />
}
export function Toggle({ label, checked, onChange, disabled }: {
  label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean
}) {
  return <button className="ui-toggle" type="button" role="switch" aria-label={label}
    aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>
}
export function Badge({ index }: { index: number }) {
  return <span className="badge" data-status={index}>{ru.statuses[index]}</span>
}
export function Segmented({ options, value, onChange, label }: {
  options: readonly string[], value: string, onChange: (v: string) => void, label: string
}) {
  return <ToggleGroup.Root className="seg" type="single" value={value} aria-label={label} onValueChange={v => { if (v) onChange(v) }}>
    {options.map(option => <ToggleGroup.Item value={option} key={option}>{option}</ToggleGroup.Item>)}
  </ToggleGroup.Root>
}
export function Card({ children }: { children: ReactNode }) {
  return <div className="card">{children}</div>
}
export const Field = forwardRef<HTMLInputElement, ComponentProps<'input'> & { label: string }>(
  function Field({ label, ...props }, ref) {
    return <label className="field"><span>{label}</span><input {...props} ref={ref} /></label>
  },
)
export function Modal({ open, onChange, title, children, className, onEscapeKeyDown, closeHint, onCloseContextMenu, hideClose }: {
  open: boolean, onChange: (open: boolean) => void, title: string, children: ReactNode
  className?: string
  onEscapeKeyDown?: ComponentProps<typeof Dialog.Content>['onEscapeKeyDown']
  closeHint?: string
  onCloseContextMenu?: () => void
  hideClose?: boolean
}) {
  const [present, finishExit] = usePresence()
  const reduced = useAppReducedMotion()
  useEffect(() => {
    if (present || !finishExit) return
    const timer = setTimeout(finishExit, reduced ? 0 : 170)
    return () => clearTimeout(timer)
  }, [present, finishExit, reduced])
  useEffect(() => {
    if (!open || !present) return
    track('dialog_open')
    return () => track('dialog_close')
  },[open,present])
  return <Dialog.Root open={open && present} onOpenChange={onChange}><Dialog.Portal>
    <Dialog.Overlay className="veil" />
    <Dialog.Content className={className ? 'modal ' + className : 'modal'} aria-describedby={undefined} onEscapeKeyDown={onEscapeKeyDown}
      onInteractOutside={event => {
        if (event.target instanceof Element && event.target.closest('.titlebar, .ui-select-menu')) event.preventDefault()
      }}>
      <Dialog.Title>{title}</Dialog.Title>
      {!hideClose && <Dialog.Close className="close" aria-label={ru.close} title={closeHint} onContextMenu={onCloseContextMenu ? event => {
        event.preventDefault()
        onCloseContextMenu()
      } : undefined}><X size={18} strokeWidth={1.5} /></Dialog.Close>}
      {children}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>
}
export function Toast({ children }: { children: ReactNode }) {
  return <div className="toast" role="status">{children}</div>
}
export function Plate({ children }: { children: ReactNode }) {
  return <span className="plate">{children}</span>
}
export function OrderPlate({ value }: { value: string }) {
  if (!isValidPlate(value)) return <Plate>{value}</Plate>
  const plate = normalizePlate(value)
  return <span className="order-registration" aria-label={plate}>
    <span className="order-registration-main">{plate.slice(0, 1)} {plate.slice(1, 4)} {plate.slice(4, 6)}</span>
    <span className="order-registration-region">{plate.slice(6)}</span>
  </span>
}
export const tabs = ['cars', 'calendar', 'goods', 'clients', 'settings'] as const
export type Tab = typeof tabs[number]
export function Dock({ active, onChange, onAdd, animated = false }: { active: Tab, onChange: (tab: Tab) => void, onAdd: () => void, animated?: boolean }) {
  const reduced = useAppReducedMotion()
  const nav = useRef<HTMLElement>(null)
  const [target, setTarget] = useState<{ x: number; scaleX: number }>()
  const moving = animated && !reduced
  useLayoutEffect(() => {
    const element = nav.current
    if (!element || !moving) return
    const button = element.querySelector<HTMLElement>('[aria-current="page"]')
    if (!button) return
    function measure() {
      if (!button) return
      const next = { x: button.offsetLeft, scaleX: button.offsetWidth / 100 }
      setTarget(previous => previous?.x === next.x && previous.scaleX === next.scaleX ? previous : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(button)
    return () => observer.disconnect()
  }, [active, moving])
  return <nav ref={nav} className="dock" data-animated={moving && !!target}>
    {moving && target && <motion.span className="dock-selection" aria-hidden="true"
      initial={false} animate={target} transition={{ type: 'spring', stiffness: 500, damping: 42, mass: .85 }} />}
    {tabs.map((tab, index) => <div className="dock-item" key={tab}>
      {index === 2 && <button className="plus" aria-label={ru.add} onClick={onAdd}><Plus size={20} strokeWidth={1.5} /></button>}
      <button aria-label={ru[tab]} aria-current={active === tab ? 'page' : undefined} onClick={() => onChange(tab)}>
        <span className="dock-caption">{tab === 'settings' ? <Settings size={19} strokeWidth={1.5} /> : ru[tab]}</span>
      </button>
    </div>)}
  </nav>
}
