export interface Client {
  id: number
  name: string
  phone: string
  notes: string
  createdAt: string
  updatedAt: string
  archived: boolean
}

export interface Vehicle {
  id: number
  clientId: number
  generationId: string
  plate: string
  notes: string
  archived: boolean
  createdAt: string
  updatedAt: string
  brand: string
  model: string
  generation: string
  yearFrom: number | null
  yearTo: number | null
}

export interface Order {
  id: number
  clientId: number
  vehicleId: number
  status: 'planned' | 'in_progress' | 'ready' | 'archived'
  receivedAt: string
  statusChangedAt: string
  note: string
}

export interface Service {
  id: number
  name: string
  category: string
  defaultPrice: number
  archived: boolean
}

export interface Product {
  id: number
  name: string
  category: string
  stock: number
  purchasePrice: number | null
  salePrice: number
  lowStockThreshold: number
  note: string
  archived: boolean
}

export interface SpecialOrderProduct {
  id: number
  sku: string | null
  name: string
  section: string
  subsection: string
  detailSection: string
  shortName: string
  sourceUrl?: string | null
  supplierStock: number | null
  cost: number | null
  price: number | null
  availability: string
}

export interface CatalogEntry {
  id: string
  parentId: string | null
  kind: 'brand' | 'model' | 'generation'
  name: string
  aliases: string[]
  yearFrom: number | null
  yearTo: number | null
}
