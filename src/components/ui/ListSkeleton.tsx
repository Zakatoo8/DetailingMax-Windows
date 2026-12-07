import { useEffect, useState } from 'react'

export function ListSkeleton({ count = 4, className = '', rowClassName = '' }: {
  count?: number; className?: string; rowClassName?: string
}) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 150)
    return () => clearTimeout(timer)
  }, [])
  return <div className={className} aria-hidden="true" data-skeleton-visible={visible}>
    {Array.from({ length: count }, (_, index) => <div key={index} className={`list-skeleton ${rowClassName}`}>
      <i /><i /><i />
    </div>)}
  </div>
}
