import { invoke } from '@tauri-apps/api/core'

export function getWelcomeName() {
  return invoke<string | null>('get_welcome_name')
}

export function setSetting(key: string, value: string) {
  return invoke<void>('set_setting', { key, value })
}
