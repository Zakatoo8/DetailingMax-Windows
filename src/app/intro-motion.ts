import { useLayoutEffect, useState, type CSSProperties } from 'react'

const played = new Set<string>()

export function useIntroCascade(id: string, ready: boolean) {
  const [active, setActive] = useState(false)
  useLayoutEffect(() => {
    if (!ready) { setActive(false); return }
    if (played.has(id)) return
    played.add(id)
    setActive(true)
    const timer = setTimeout(() => setActive(false), 420)
    return () => clearTimeout(timer)
  }, [id, ready])
  return {
    stop: () => setActive(false),
    row: (index: number) => active && index < 6
      ? { 'data-enter': true, style: { '--enter-delay': index * 35 + 'ms' } as CSSProperties }
      : {},
  }
}
