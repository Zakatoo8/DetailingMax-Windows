export function cleanUserName(value: string): string {
  return value.normalize('NFC').replace(/[^А-Яа-яЁё -]/g, '')
}
