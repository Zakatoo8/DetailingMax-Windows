import { createContext, useContext } from 'react'
import { useReducedMotion } from 'motion/react'

export const AppMotionPreference = createContext(false)

export function useAppReducedMotion(): boolean {
  const appReduced = useContext(AppMotionPreference)
  const systemReduced = useReducedMotion()
  return appReduced || systemReduced === true
}
