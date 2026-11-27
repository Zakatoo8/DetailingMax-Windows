const maximum = BigInt(Number.MAX_SAFE_INTEGER)
const separator = '\u00a0'

export function parseMoney(value: string): number | null {
  const match = /^([+-]?)([0-9]+|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3})+)(?:[,.]([0-9]{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const rubles = BigInt(match[2].replace(/\s/g, ''))
  const cents = BigInt((match[3] ?? '').padEnd(2, '0'))
  const amount = rubles * 100n + cents
  if (amount > maximum) return null
  return Number(match[1] === '-' ? -amount : amount)
}

export function formatMoney(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Expected integer kopecks')
  const cents = BigInt(Math.abs(amount))
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, separator)
  const fraction = cents % 100n
  return (amount < 0 ? '−' : '') + whole + (fraction ? ',' + fraction.toString().padStart(2, '0') : '') + separator + '₽'
}
