import data from './vehicle-catalog.json'

export interface Generation {
  name: string
  yearFrom: number
  yearTo: number | null
}

export interface Model { id: string; name: string; generations: Generation[] }
export interface Brand { id: string; name: string; aliases: string[]; models: Model[] }

export const vehicleCatalog: readonly Brand[] = data

const english = "qwertyuiop[]asdfghjkl;'zxcvbnm,.\u0060"
const russian = 'йцукенгшщзхъфывапролджэячсмитьбюё'

export function normalizeCatalogName(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/[^a-zа-я0-9]/g, '')
}

export function catalogKeys(value: string): string[] {
  const lower = value.toLowerCase()
  const convert = (from: string, to: string) => Array.from(lower, char => {
    const index = from.indexOf(char)
    return index === -1 ? char : to[index]
  }).join('')
  return [...new Set([lower, convert(english, russian), convert(russian, english)]
    .map(normalizeCatalogName).filter(Boolean))]
}

export function searchCatalog<T extends { name: string; aliases?: readonly string[] }>(
  items: readonly T[], query: string,
): T[] {
  const keys = catalogKeys(query)
  if (!keys.length) return [...items]
  return items.map(item => {
    const names = [item.name, ...(item.aliases ?? [])].map(normalizeCatalogName)
    const rank = Math.min(...names.flatMap(name => keys.map(key =>
      name === key ? 0 : name.startsWith(key) ? 1 : name.includes(key) ? 2 : Infinity,
    )))
    return { item, rank }
  }).filter(({ rank }) => Number.isFinite(rank))
    .sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name))
    .map(({ item }) => item)
}

export function formatGeneration(generation: Generation): string {
  return `${generation.name} (${generation.yearFrom}–${generation.yearTo ?? 'н.в.'})`
}
