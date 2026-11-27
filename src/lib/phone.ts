const maximum = 10

function digitsOf(value: string): string {
  const digits = value.replace(/[^0-9]/g, '')
  if (/^\s*\+7/.test(value) || (/^[78]/.test(digits) && digits.length >= 11)) {
    return digits.slice(1)
  }
  return digits
}

function formatDigits(digits: string): string {
  const n = digits.length
  return '+7' +
    (n ? ' (' + digits.slice(0, 3) : '') +
    (n >= 3 ? ')' : '') +
    (n > 3 ? ' ' + digits.slice(3, 6) : '') +
    (n > 6 ? '-' + digits.slice(6, 8) : '') +
    (n > 8 ? '-' + digits.slice(8) : '')
}

export function formatPhone(value: string): string {
  return formatDigits(digitsOf(value).slice(0, maximum))
}

export function normalizePhone(value: string): string {
  return '+7' + digitsOf(value).slice(0, maximum)
}

export function isValidPhone(value: string): boolean {
  return /^9[0-9]{9}$/.test(digitsOf(value))
}

export type PhoneEdit =
  | { kind: 'insert'; text: string }
  | { kind: 'backspace' | 'delete' }

export function editPhone(value: string, start: number, end: number, edit: PhoneEdit) {
  const digits = digitsOf(value)
  let from = digitsOf(value.slice(0, start)).length
  let to = digitsOf(value.slice(0, end)).length
  if (value.startsWith('+7') && start < 2) from = 0
  if (value.startsWith('+7') && end < 2) to = 0

  let insertion = ''
  if (edit.kind === 'insert') {
    insertion = digitsOf(edit.text).slice(0, Math.max(0, maximum - digits.length + to - from))
  } else if (from === to) {
    if (edit.kind === 'backspace') from = Math.max(0, from - 1)
    else to = Math.min(digits.length, to + 1)
  }

  const next = formatDigits(digits.slice(0, from) + insertion + digits.slice(to))
  const position = from + insertion.length
  const offsets = [...next.matchAll(/[0-9]/g)]
  const cursor = offsets[position].index + 1
  return { value: next, cursor }
}
