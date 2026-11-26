import { invoke } from '@tauri-apps/api/core'

export function getSetting(key: string) {
  return invoke<string | null>('get_setting', { key })
}

export function setSetting(key: string, value: string) {
  return invoke<void>('set_setting', { key, value })
}
