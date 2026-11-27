import { invoke } from '../lib/track'

export type HeadingLevel = 0 | 1 | 2 | 3

export interface PriceHeading {
  key: string
  title: string
  label: string
  description: string
  level: HeadingLevel
  known: boolean
  sourceRow: number
}

export interface SupplierItem {
  name: string
  shortName: string
  cost: number | null
  price: number | null
  stock: number | null
  sourceRow: number
}

export interface PriceIssue { row: number; reason: string }
export interface SupplierPreview {
  date: string
  headings: PriceHeading[]
  items: SupplierItem[]
  skipped: PriceIssue[]
  warnings: PriceIssue[]
  current: PriceList | null
  difference: { added: string[]; removed: string[]; pricesChanged: number; stockChanged: number }
}

export interface PriceList { id: number; date: string | null; itemsCount: number }
export interface SupplierStatus { current: PriceList | null; canRestore: boolean }
export interface ReplacementDraft {
  date: string
  expectedCurrent: number | null
  allowOlder: boolean
  levels: Record<string, HeadingLevel>
}

export const supplierPrice = {
  preview: (filename: string, modifiedMs: number, bytes: number[]) =>
    invoke<SupplierPreview>('preview_supplier_price', { filename, modifiedMs, bytes }),
  status: () => invoke<SupplierStatus>('supplier_price_status'),
  restore: (expectedCurrent: number) => invoke<SupplierStatus>('restore_supplier_price', { expectedCurrent }),
  replace: (filename: string, bytes: number[], draft: ReplacementDraft) =>
    invoke<SupplierStatus>('replace_supplier_price', { filename, bytes, draft }),
}

export function formatPriceDate(date: string) {
  const [year, month, day] = date.split('-')
  return `${day}.${month}.${year}`
}
