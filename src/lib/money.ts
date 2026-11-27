const maximum = BigInt(Number.MAX_SAFE_INTEGER)
const separator = '\u00a0'
const groupRubles = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, separator)

export function parseMoney(value: string): number | null {
  const match = /^([+-]?)([0-9]+|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3})+)(?:[,.]([0-9]{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const rubles = BigInt(match[2].replace(/\s/g, ''))
  const cents = BigInt((match[3] ?? '').padEnd(2, '0'))
  const amount = rubles * 100n + cents
  if (amount > maximum) return null
  return Number(match[1] === '-' ? -amount : amount)
}

export function formatMoneyNumber(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Expected integer kopecks')
  const cents = BigInt(Math.abs(amount))
  const whole = groupRubles((cents / 100n).toString())
  const fraction = cents % 100n
  return (amount < 0 ? '−' : '') + whole + (fraction ? ',' + fraction.toString().padStart(2, '0') : '')
}

export function formatMoney(amount: number): string {
  return formatMoneyNumber(amount) + separator + '₽'
}

export function formatMoneyInput(value: string): string {
  const digits = value.replace(/[ \u00a0\u202f]/g, '')
  const match = /^([+-]?)([0-9]*)([,.][0-9]*)?$/.exec(digits)
  if (!match) return value
  return match[1] + groupRubles(match[2]) + (match[3]?.replace('.', ',') ?? '')
}
