export const userNameLimit = 60
const letters = /[A-Za-zА-Яа-яЁё]/

export function cleanUserName(value: string): string {
  return value.normalize('NFC').replace(/[^A-Za-zА-Яа-яЁё '’-]/g, '').slice(0, userNameLimit)
}

export function validUserName(value: string): boolean {
  return letters.test(value) && cleanUserName(value) === value
}
