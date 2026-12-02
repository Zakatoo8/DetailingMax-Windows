import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Field, Modal } from '../../components/ui'
import { useAppCloseGuard } from '../../app/app-close'
import { Dropdown } from '../../components/ui/Dropdown'
import { clients } from '../../db/clients'
import { orders } from '../../db/orders'
import type { ClientPrefill } from '../clients/Clients'
import type { Client } from '../../db/records'
import { invoke, track } from '../../lib/track'
import { ru } from '../../i18n/ru'
import { formatMoneyNumber, parseMoney } from '../../lib/money'
import { formatPlate, normalizePlate } from '../../lib/plate'
import { editPhone, formatPhone, isValidPhone, normalizePhone, type PhoneEdit } from '../../lib/phone'
import { CatalogPicker } from './CatalogPicker'
import { OrderAmount, OrderChecklist } from './OrderChecklist'
import { catalogSelection, orderFields, orderTotal, type Choice, type Line, type OrderFields } from './order-draft'
import { useCatalogOptions, useOrderChoices } from './use-order-catalog'

const copy = ru.newOrder
const initial: OrderFields = { name: '', phone: '', brandId: '', modelId: '', generationId: '', plate: '' }
export type OrderDraft = { fields: OrderFields; items: Line[] }

function orderLine(choice: Choice): Line {
  return { ...choice, originalName: choice.name, quantity: 1, completed: false,
    priceText: choice.source === 'custom' || choice.defaultPrice === null ? '' : formatMoneyNumber(choice.defaultPrice) }
}

export default function NewOrder({ onClose, onCreated, onServices, prefill, savedDraft, draftKey }: {
  onClose: () => void; onCreated: (id: number) => void; onServices: () => void
  prefill?: ClientPrefill; savedDraft?: OrderDraft; draftKey: string
}) {
  const [start] = useState<OrderFields>(() => prefill ? {...initial,name:prefill.client.name,phone:formatPhone(prefill.client.phone)} : initial)
  const { register, control, setValue, resetField, handleSubmit, getValues, formState } = useForm<OrderFields>({
    resolver: zodResolver(orderFields), defaultValues: savedDraft?.fields ?? start, mode: 'onSubmit', reValidateMode: 'onChange', shouldFocusError: false,
  })
  const { isSubmitting } = formState
  const [attempted,setAttempted] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const draft = useWatch({ control })
  const brandId = draft.brandId || undefined
  const modelId = draft.modelId || undefined
  const brands = useCatalogOptions(null)
  const models = useCatalogOptions(brandId)
  const generations = useCatalogOptions(modelId)
  const { choices, loadingChoices, catalogError } = useOrderChoices()
  const [items, setItems] = useState<Line[]>(savedDraft?.items ?? [])
  const [client, setClient] = useState<Client | null>(null)
  const [dismissedPhone, setDismissedPhone] = useState<string>()
  const [lookupError, setLookupError] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [draftError, setDraftError] = useState(false)
  const [closing, setClosing] = useState(false)
  const busy = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const lastSaved = useRef(savedDraft ? JSON.stringify(savedDraft) : null)
  const queue = useRef(Promise.resolve())
  const persist = useCallback((payload: string | null) => {
    const write = queue.current.catch(() => {}).then(async () => {
      if (lastSaved.current === payload) return
      await invoke('store_order_draft', { key: draftKey, payload })
      lastSaved.current = payload
    })
    queue.current = write
    return write
  }, [draftKey])
  function snapshot(fields: OrderFields) {
    return items.length || Object.keys(start).some(key => fields[key as keyof OrderFields] !== start[key as keyof OrderFields])
      ? JSON.stringify({ fields, items }) : null
  }
  const serializedDraft = snapshot({ ...start, ...draft })
  useEffect(() => {
    if (busy.current || serializedDraft === lastSaved.current) return
    timer.current = setTimeout(() => {
      if (!busy.current) void persist(serializedDraft).then(() => setDraftError(false), () => setDraftError(true))
    }, 650)
    return () => clearTimeout(timer.current)
  }, [persist, serializedDraft])
  function flushDraft() {
    clearTimeout(timer.current)
    return persist(snapshot(getValues())).catch(() => { throw copy.draftSave })
  }
  useAppCloseGuard({ busy: isSubmitting || closing, flush: flushDraft })
  const phone = draft.phone && isValidPhone(draft.phone) ? normalizePhone(draft.phone) : ''
  useEffect(() => {
    let alive = true
    setClient(null)
    setLookupError(false)
    if (phone) clients.findByPhone(phone).then(found => {
      if (alive) setClient(found)
    }, () => {
      if (alive) setLookupError(true)
    })
    return () => { alive = false }
  }, [phone])

  const total = orderTotal(items)
  const fieldLabels: Record<keyof OrderFields,string> = { name:copy.name,phone:copy.phone,brandId:copy.brand,
    modelId:copy.model,generationId:copy.generation,plate:copy.plate }
  const parsed = attempted ? orderFields.safeParse(draft) : null
  const errors: Partial<Record<keyof OrderFields,string>> = {}
  if (parsed && !parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof OrderFields
      errors[key] ??= issue.message
    }
  }
  const missing = (Object.keys(fieldLabels) as (keyof OrderFields)[]).filter(key=>errors[key]).map(key=>fieldLabels[key])
  const badPrices = items.filter(line=>{const price=parseMoney(line.priceText);return price===null||price<0})
  const summary = attempted ? [
    missing.length ? copy.missingFields(missing) : '',
    !items.length ? copy.mustAddPosition : '',
    ...badPrices.map(line=>copy.requiredPrice(line.name)),
    items.length && !badPrices.length && total===null ? copy.invalidTotal : '',
  ].filter(Boolean) : []
  function focusIssue() {
    setAttempted(true)
    requestAnimationFrame(() => {
      const node = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)')
        ?? form.current?.querySelector<HTMLElement>('.order-choice-search input')
      node?.focus({ preventScroll:true })
      node?.scrollIntoView({ block:'nearest' })
    })
  }
  const sameChoice = (a: Choice, b: Choice) => a.id === b.id && a.source === b.source
  function add(choice: Choice) {
    setItems(previous => previous.some(line => sameChoice(line, choice))
      ? previous.map(line => sameChoice(line, choice) ? { ...line, quantity: Math.min(Number.MAX_SAFE_INTEGER, line.quantity + 1) } : line)
      : [...previous, orderLine(choice)])
  }

  function select(field: 'brandId' | 'modelId' | 'generationId', id: string) {
    if (draft[field] === id) return
    const changes = catalogSelection(field, id)
    for (const [key, value] of Object.entries(changes)) {
      const name = key as keyof OrderFields
      if (name === field) setValue(field, id, { shouldDirty: true, shouldValidate: true })
      else resetField(name, { defaultValue: value })
    }
  }

  async function requestClose(discard = false, finish = onClose) {
    if (busy.current || isSubmitting) return
    busy.current = true
    setClosing(true)
    clearTimeout(timer.current)
    try {
      await persist(discard ? null : snapshot(getValues()))
      finish()
    } catch {
      setDraftError(true)
    } finally {
      busy.current = false
      setClosing(false)
    }
  }

  const submit = handleSubmit(async values => {
    setAttempted(true)
    if (!items.length || total===null) { focusIssue(); return }
    if (busy.current) return
    busy.current = true
    setSaveError('')
    try {
      await flushDraft()
      const id = await orders.create({
        draftKey,
        name: values.name, phone: normalizePhone(values.phone), plate: normalizePlate(values.plate),
        generationId: values.generationId,
        items: items.map(line => ({
          source: line.source, id: line.id, quantity: line.quantity,
          name: line.source === 'custom' || line.name !== line.originalName ? line.name : undefined,
          price: parseMoney(line.priceText)!, completed: line.completed,
        })),
      })
      onCreated(id)
    } catch (error) {
      setSaveError(typeof error === 'string' ? error : copy.saveError)
    } finally {
      busy.current = false
    }
  }, focusIssue)

  return <>
    <Modal open onChange={open => { if (!open) void requestClose() }} title={ru.add} className="new-order-modal"
      closeHint={copy.closeHint} onCloseContextMenu={() => { void requestClose(true) }}
      onEscapeKeyDown={event => {
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"], input.order-line-name')) event.preventDefault()
      }}>
      <form ref={form} className="new-order-form" onSubmit={event=>{track('create_order_submit');void submit(event)}} noValidate>
        <fieldset className="order-columns" disabled={isSubmitting || closing}>
          <div className="order-details">
            <h3>{copy.customer}</h3>
            <Field label={copy.name} {...register('name')} autoComplete="off" maxLength={160} aria-invalid={!!errors.name} />
            {errors.name && <p className="order-error">{errors.name}</p>}
            {client?.phone === phone && phone !== dismissedPhone && <div className="order-customer-match">
              <span>{copy.found(client.name)}</span>
              <Button ghost onClick={() => {
                setValue('name', client.name, { shouldDirty: true, shouldValidate: true })
                setDismissedPhone(phone)
              }}>{copy.useCustomer}</Button>
            </div>}
            <Controller name="phone" control={control} render={({ field }) =>
              <PhoneField value={field.value} onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref} error={!!errors.phone} />} />
            {errors.phone && <p className="order-error">{errors.phone}</p>}
            {lookupError && <p className="order-error">{copy.lookupError}</p>}

            <h3 className="order-vehicle-heading">{copy.vehicle}</h3>
            {(brands?.error || models?.error || generations?.error) && <p className="order-error" role="alert">{copy.vehicleError}</p>}
            {!!prefill?.vehicles.length&&<div className="field"><span>Автомобиль клиента</span>
              <Dropdown label="Автомобиль клиента" value={prefill.vehicles.find(vehicle=>vehicle.plate===normalizePlate(draft.plate??''))?.id??''}
                options={[{value:'',label:'Выберите госномер'},...prefill.vehicles.map(vehicle=>({value:vehicle.id,label:formatPlate(vehicle.plate)}))]}
                onChange={value=>{
                const selected=prefill.vehicles.find(vehicle=>vehicle.id===Number(value))
                if(!selected)return
                const [brand,model]=selected.generationId.split('/')
                setValue('brandId',brand,{shouldDirty:true})
                setValue('modelId',brand+'/'+model,{shouldDirty:true})
                setValue('generationId',selected.generationId,{shouldDirty:true,shouldValidate:true})
                setValue('plate',formatPlate(selected.plate),{shouldDirty:true,shouldValidate:true})
              }}/>
            </div>}
            <div className="order-car-fields">
              {([
                ['brandId', copy.brand, brands, false],
                ['modelId', copy.model, models, !brandId],
                ['generationId', copy.generation, generations, !modelId],
              ] as const).map(([field, label, state, disabled]) =>
                <Controller key={field} name={field} control={control} render={({ field: controlField }) =>
                  <CatalogPicker label={label} options={state?.options ?? []} value={controlField.value}
                    onSelect={id => select(field, id)} onBlur={controlField.onBlur} disabled={disabled}
                    error={errors[field]} />} />)}
              <div>
                <Controller name="plate" control={control} render={({ field }) =>
                  <Field label={copy.plate} {...field} autoComplete="off" aria-invalid={!!errors.plate}
                    onChange={event => field.onChange(formatPlate(event.target.value))} />} />
                {errors.plate && <p className="order-error">{errors.plate}</p>}
              </div>
            </div>
          </div>
          <div className="order-checklist">
            <OrderChecklist choices={choices} items={items} add={add} loading={loadingChoices} unavailable={catalogError} showErrors={attempted}
              change={line => setItems(previous => previous.map(item => sameChoice(line, item) ? line : item))}
              remove={line => setItems(previous => previous.filter(item => !sameChoice(line, item)))} />
            {!loadingChoices && !catalogError && !choices.some(choice => choice.source === 'service') &&
              <div className="order-muted">{copy.configureServices} <Button ghost onClick={() => void requestClose(false, onServices)}>{copy.openServices}</Button></div>}
            {summary.length>0 && <p className="order-error order-summary" role="alert">{summary.join(' ')}</p>}
            {saveError && <p className="order-error" role="alert">{saveError}</p>}
            {draftError && <p className="order-error" role="alert">{copy.draftSave}</p>}
            <div className="order-totals">
              <OrderAmount total={total} />
              <Button type="submit" disabled={isSubmitting || closing}>{isSubmitting ? copy.saving : copy.create}</Button>
            </div>
          </div>
        </fieldset>
      </form>
    </Modal>
  </>
}

function PhoneField({ value, onChange, onBlur, inputRef, error }: {
  value: string
  onChange: (value: string) => void
  onBlur: () => void
  inputRef: (element: HTMLInputElement | null) => void
  error: boolean
}) {
  function apply(element: HTMLInputElement, edit: PhoneEdit) {
    const result = editPhone(element.value, element.selectionStart ?? 0, element.selectionEnd ?? 0, edit)
    flushSync(() => onChange(result.value))
    element.setSelectionRange(result.cursor, result.cursor)
  }
  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault()
      apply(event.currentTarget, { kind: event.key === 'Backspace' ? 'backspace' : 'delete' })
    } else if (event.key.length === 1) {
      event.preventDefault()
      if (/^[0-9]$/.test(event.key)) apply(event.currentTarget, { kind: 'insert', text: event.key })
    }
  }
  function paste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    apply(event.currentTarget, { kind: 'insert', text: event.clipboardData.getData('text') })
  }
  return <Field label={copy.phone} inputMode="tel" autoComplete="off" ref={inputRef}
    value={value} aria-invalid={error} onBlur={onBlur}
    onKeyDown={key} onPaste={paste} onChange={event => onChange(formatPhone(event.target.value))} />
}
