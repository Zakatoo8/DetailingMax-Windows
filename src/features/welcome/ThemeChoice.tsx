import { useState } from 'react'
import { ru } from '../../i18n/ru'
import type { Theme } from '../../lib/theme'

export function ThemeChoice({ onPreview, onChoose }: {
  onPreview: (theme?: Theme) => void
  onChoose: (theme: Theme) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const copy = ru.themeChoice

  async function choose(theme: Theme) {
    if (saving) return
    onPreview(theme)
    setSaving(true)
    setError(false)
    try { await onChoose(theme) }
    catch { setError(true) }
    finally { setSaving(false) }
  }

  return <main className="theme-choice" aria-labelledby="theme-choice-title" aria-busy={saving}
    onKeyDown={event => { if (event.key === 'Escape' && !saving) onPreview() }}>
    <h1 id="theme-choice-title">{copy.title}</h1>
    <div className="theme-choice-options">
      {(['light', 'dark'] as const).map(theme => <button key={theme} type="button" aria-disabled={saving}
        onFocus={() => { if (!saving) onPreview(theme) }}
        onPointerEnter={() => { if (!saving) onPreview(theme) }}
        onPointerLeave={() => { if (!saving) onPreview() }}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); void choose(theme) }
        }}
        onClick={() => void choose(theme)}>
        <span className="theme-miniature" data-theme={theme} aria-hidden="true">
          <span className="theme-miniature-title">{ru.headings.cars}</span>
          <span className="theme-miniature-cards"><i /><i /><i /></span>
          <span className="theme-miniature-dock"><i /><i /><i /></span>
        </span>
        <strong>{copy[theme]}</strong>
      </button>)}
    </div>
    <p className="theme-choice-status" role="status">{error ? copy.error : ''}</p>
  </main>
}
