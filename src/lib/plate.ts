import { isPlateRegion } from './plate-regions'

const letters = 'АВЕКМНОРСТУХ'
const latin = 'ABEKMHOPCTYX'

export function normalizePlate(value: string): string {
  let plate = ''
  for (const char of value.toUpperCase()) {
    if (plate.length >= 9) break
    const index = latin.indexOf(char)
    const letter = index === -1 ? char : letters[index]
    const needsLetter = plate.length === 0 || plate.length === 4 || plate.length === 5
    if (needsLetter ? letters.includes(letter) : /^[0-9]$/.test(char)) {
      plate += needsLetter ? letter : char
    }
  }
  return plate
}

export function formatPlate(value: string): string {
  const plate = normalizePlate(value)
  return [plate.slice(0, 1), plate.slice(1, 4), plate.slice(4, 6), plate.slice(6)].filter(Boolean).join(' ')
}

export function isValidPlate(value: string): boolean {
  const compact = value.toUpperCase().replace(/\s/g, '')
  const plate = normalizePlate(value)
  return compact.length === plate.length && /^[АВЕКМНОРСТУХ][0-9]{3}[АВЕКМНОРСТУХ]{2}[0-9]{2,3}$/.test(plate)
    && isPlateRegion(plate.slice(6))
}

export function displayPlate(value: string): string {
  return isValidPlate(value) ? formatPlate(value) : value
}
