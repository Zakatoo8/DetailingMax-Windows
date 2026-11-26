import { expect, test } from 'vitest'
import { resolveTheme } from './theme'

test('uses system theme until the user selects a theme', () => {
  expect(resolveTheme(null, true)).toBe('dark')
  expect(resolveTheme('light', true)).toBe('light')
})
