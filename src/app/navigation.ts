import { create } from 'zustand'
import type { Tab } from '../components/ui'

interface Navigation {
  active: Tab
  orderOpen: boolean
  select: (tab: Tab) => void
  changeOrder: (open: boolean) => void
}

export const useNavigation = create<Navigation>(set => ({
  active: 'cars',
  orderOpen: false,
  select: active => set({ active }),
  changeOrder: orderOpen => set({ orderOpen }),
}))
