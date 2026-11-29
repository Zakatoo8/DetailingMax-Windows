import { ru } from '../i18n/ru'

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

export function installFormFeedback() {
  let active: Control | undefined
  let previousDescription: string | null = null
  let previousInvalid: string | null = null
  const message = document.createElement('div')
  message.id = 'desktop-form-feedback'
  message.className = 'form-feedback'
  message.setAttribute('role', 'alert')

  function clear() {
    message.remove()
    if (!active) return
    if (previousDescription === null) active.removeAttribute('aria-describedby')
    else active.setAttribute('aria-describedby', previousDescription)
    if (previousInvalid === null) active.removeAttribute('aria-invalid')
    else active.setAttribute('aria-invalid', previousInvalid)
    active = undefined
  }

  document.addEventListener('invalid', event => {
    const field = event.target
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return
    event.preventDefault()
    const first = field.form?.querySelector<Control>('input:invalid, select:invalid, textarea:invalid')
    if (first && first !== field) return
    clear()
    field.focus()
    active = field
    previousDescription = field.getAttribute('aria-describedby')
    previousInvalid = field.getAttribute('aria-invalid')
    field.setAttribute('aria-invalid', 'true')
    field.setAttribute('aria-describedby', [previousDescription, message.id].filter(Boolean).join(' '))
    message.textContent = field.validity.valueMissing ? ru.formFeedback.required : field.validationMessage
    document.body.append(message)
    const bounds = field.getBoundingClientRect()
    const x = Math.max(12, Math.min(bounds.left, innerWidth - message.offsetWidth - 12))
    const below = bounds.bottom + 8
    const y = below + message.offsetHeight < innerHeight - 12 ? below : bounds.top - message.offsetHeight - 8
    message.style.left = x + 'px'
    message.style.top = Math.max(12, y) + 'px'
  }, true)

  document.addEventListener('input', event => { if (event.target === active) clear() })
  document.addEventListener('focusout', event => { if (event.target === active) clear() })
  document.addEventListener('keydown', event => { if (event.key === 'Escape') clear() })
  document.addEventListener('scroll', clear, true)
  window.addEventListener('resize', clear)
}
