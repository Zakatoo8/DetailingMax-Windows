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
}

export const supplierPrice = {
  preview: (filename: string, modifiedMs: number, bytes: number[]) =>
    invoke<SupplierPreview>('preview_supplier_price', { filename, modifiedMs, bytes }),
}
