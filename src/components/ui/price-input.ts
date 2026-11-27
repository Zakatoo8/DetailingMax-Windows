import { formatMoneyInput } from '../../lib/money'

export function groupPriceInput(input: HTMLInputElement): string {
  const original = input.value
  const formatted = formatMoneyInput(original)
  if (formatted === original) return original

  const start = input.selectionStart ?? original.length
  const end = input.selectionEnd ?? start
  const cursor = (index: number) => {
    let remaining = original.slice(0, index).replace(/[ \u00a0\u202f]/g, '').length
    let offset = 0
    while (offset < formatted.length && remaining > 0) {
      if (!/[ \u00a0\u202f]/.test(formatted[offset])) remaining--
      offset++
    }
    return offset
  }
  input.value = formatted
  input.setSelectionRange(cursor(start), cursor(end))
  return formatted
}
