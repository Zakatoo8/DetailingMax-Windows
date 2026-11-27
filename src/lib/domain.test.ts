import { describe, expect, it } from 'vitest'
import { catalogKeys, formatGeneration, searchCatalog, vehicleCatalog } from './catalog'
import { formatMoney, formatMoneyInput, formatMoneyNumber, parseMoney } from './money'
import { editPhone, formatPhone, isValidPhone, normalizePhone } from './phone'
import { formatPlate, isValidPlate, normalizePlate } from './plate'

describe('Russian mobile phone', () => {
  const sample = '9050306552'

  it('formats a digit at a time and preserves the country prefix', () => {
    const expected = [
      '+7 (9', '+7 (90', '+7 (905)', '+7 (905) 0', '+7 (905) 03',
      '+7 (905) 030', '+7 (905) 030-6', '+7 (905) 030-65', '+7 (905) 030-65-5',
      '+7 (905) 030-65-52',
    ]
    let value = '+7'
    for (const [index, digit] of [...sample].entries()) {
      value = formatPhone(value + digit)
      expect(value).toBe(expected[index])
    }
  })

  it.each(['+7 905 030 6552', '89050306552', '8 (905) 030-65-52', sample])('normalizes %s', value => {
    expect(normalizePhone(value)).toBe('+79050306552')
    expect(formatPhone(value)).toBe('+7 (905) 030-65-52')
    expect(isValidPhone(value)).toBe(true)
  })

  it.each(['', '+7', '905030655', '8050306552', '90503065522', '890503065522'])('rejects %s', value => {
    expect(isValidPhone(value)).toBe(false)
  })

  it('caps the mask and supports pasting and deleting around punctuation', () => {
    expect(formatPhone('890503065522')).toBe('+7 (905) 030-65-52')
    const original = formatPhone(sample)
    const deleted = editPhone(original, 9, 9, { kind: 'backspace' })
    expect(deleted).toEqual({ value: '+7 (900) 306-55-2', cursor: 6 })
    const replaced = editPhone(deleted.value, deleted.cursor, deleted.cursor, { kind: 'insert', text: '5' })
    expect(replaced).toEqual({ value: original, cursor: 7 })
    expect(editPhone('+7', 2, 2, { kind: 'insert', text: '+7 905 030 6552' }).value).toBe(original)
    expect(editPhone(original, 12, 12, { kind: 'delete' }).value).toBe('+7 (905) 030-55-2')
  })
})

describe('plate', () => {
  it('formats through Cyrillic, two and three-digit regions', () => {
    expect(normalizePlate('h016km164')).toBe('Н016КМ164')
    expect(formatPlate('h016km164')).toBe('Н 016 КМ 164')
    expect(isValidPlate('h016km164')).toBe(true)
    expect(isValidPlate('А 777 АА 77')).toBe(true)
  })

  it.each(['Z016KM164', 'Н016КМ00', 'Н016КМ064', 'Н016КМ100', 'Н016КМ1644', 'Н016КМ'])('rejects %s', value => {
    expect(isValidPlate(value)).toBe(false)
  })
})

describe('money in integer kopecks', () => {
  it.each([['65000', 6500000], ['65 000', 6500000], ['65000,50', 6500050], ['0.01', 1], ['-1,05', -105]])(
    'parses %s', (value, expected) => expect(parseMoney(value)).toBe(expected),
  )
  it.each(['', '65 00', '1,001', 'foo', '1e3', '90071992547409.92'])('rejects %s', value => {
    expect(parseMoney(value)).toBeNull()
  })
  it('groups digits in editable prices and preserves a partial fraction', () => {
    expect(formatMoneyNumber(1200000)).toBe('12\u00a0000')
    expect(formatMoneyNumber(1200050)).toBe('12\u00a0000,50')
    expect(formatMoneyInput('12000.')).toBe('12\u00a0000,')
    expect(formatMoneyInput('1 2000.50')).toBe('12\u00a0000,50')
    expect(parseMoney(formatMoneyInput('12000,50'))).toBe(1200050)
  })
  it('formats with non-breaking spaces and exact fractions', () => {
    expect(formatMoney(12790000)).toBe('127\u00a0900\u00a0₽')
    expect(formatMoney(6500050)).toBe('65\u00a0000,50\u00a0₽')
    expect(() => formatMoney(.5)).toThrow(RangeError)
  })
})

describe('vehicle catalog', () => {
  it.each([['лада', 'LADA'], ['dfpf', 'LADA'], ['kflf', 'LADA'], ['ваз', 'LADA'], ['bmw', 'BMW'], ['бмв', 'BMW'], ['mercedes benz', 'Mercedes-Benz']])(
    'finds %s', (query, expected) => expect(searchCatalog(vehicleCatalog, query)[0]?.name).toBe(expected),
  )

  it('prioritizes prefixes and provides a generation label', () => {
    const [lada, rover] = searchCatalog(vehicleCatalog, 'LA')
    expect([lada.name, rover.name]).toEqual(['LADA', 'Land Rover'])
    expect(formatGeneration(lada.models.find(model => model.id === '2114')!.generations[0])).toBe('I (2001–2013)')
    expect(formatGeneration({ name: 'G20', yearFrom: 2018, yearTo: null })).toBe('G20 (2018–н.в.)')
  })

  it('contains distinct brands including their aliases and distinct models within each brand', () => {
    expect(vehicleCatalog.length).toBeGreaterThanOrEqual(40)
    const owners = new Map<string, string>()
    for (const brand of vehicleCatalog) {
      for (const name of [brand.name, ...brand.aliases]) {
        for (const key of catalogKeys(name)) {
          expect(owners.get(key) ?? brand.id).toBe(brand.id)
          owners.set(key, brand.id)
        }
      }
      expect(new Set(brand.models.map(model => model.id)).size).toBe(brand.models.length)
      for (const model of brand.models) {
        expect(model.generations.length).toBeGreaterThan(0)
        for (const generation of model.generations) {
          expect(generation.yearTo ?? generation.yearFrom).toBeGreaterThanOrEqual(generation.yearFrom)
        }
      }
    }
  })
})
