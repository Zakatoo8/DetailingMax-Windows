import { useAppReducedMotion } from '../../app/motion-preference'
import { useCloseDraft } from '../../app/app-close'
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { getWelcomeName, setSetting } from '../../db/settings'
import { ru } from '../../i18n/ru'
import { Button } from '../../components/ui'
import { cleanUserName, userNameLimit, validUserName } from '../../lib/user-name'

export function Welcome({ onFinish }: { onFinish: () => void }) {
  const reduced = useAppReducedMotion()
  const [name, setName] = useState<string | null | undefined>()
  const [input, setInput] = useState('')
  const [readyForPrompt, setReadyForPrompt] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const draft = useCloseDraft({ id:'welcome', ready:name===null, busy:saving, dirty:input!=='',
    read:()=>input, restore:setInput })
  useEffect(() => {
    let alive = true
    getWelcomeName().then(
      value => { if (alive) setName(value) },
      error => { if (alive) setError(typeof error === 'string' ? error : ru.databaseError) },
    )
    return () => { alive = false }
  }, [attempt])
  useEffect(() => {
    const timer = setTimeout(() => setReadyForPrompt(true), reduced ? 0 : 2200)
    return () => clearTimeout(timer)
  }, [reduced])
  const message = name ? ru.greeting(name) : ''
  useEffect(() => {
    if (!message) return
    const delay = reduced ? 350 : Math.min(2950, 1500 + Array.from(message).length * 45)
    const timer = setTimeout(onFinish, delay)
    return () => clearTimeout(timer)
  }, [message, onFinish, reduced])

  async function save(event: FormEvent) {
    event.preventDefault()
    const value = cleanUserName(input).trim()
    if (saving) return
    if (!validUserName(value)) { setError(ru.ownerNameError); return }
    setSaving(true)
    setError('')
    try {
      await setSetting('user_name', value)
      await draft.clear()
      setName(value)
    } catch {
      setError(ru.saveNameError)
    } finally {
      setSaving(false)
    }
  }

  return <motion.section className="welcome" exit={{ opacity: 0, scale: reduced ? 1 : 1.05 }}
    transition={{ duration: reduced ? .15 : 1 }}>
    <motion.div className="welcome-logo" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      transition={{ delay: reduced ? 0 : .4, duration: reduced ? .15 : 1.2 }}>DETAILINGMAX</motion.div>
    {message && <div className="greeting" aria-label={message}>
      {reduced ? message : Array.from(message).map((char, index) => <span key={index} aria-hidden style={{ '--letter-delay': `${index * 45}ms` } as CSSProperties}>
        {char === ' ' ? '\u00a0' : char}
      </span>)}
    </div>}
    {name === null && readyForPrompt && <motion.form className="name-form" autoComplete="off" onSubmit={save}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? .15 : .8 }}>
      <label htmlFor="user-name">{ru.askName}</label>
      <input id="user-name" autoFocus autoComplete="off" spellCheck={false} maxLength={userNameLimit} value={input}
        onChange={event => { setInput(cleanUserName(event.target.value)); setError('') }} disabled={saving} />
      {error && <p role="alert">{error}</p>}
      {draft.notice}
    </motion.form>}
    {name === undefined && error && <div className="name-form">
      <p role="alert">{error}</p>
      <Button onClick={() => { setError(''); setAttempt(attempt + 1) }}>{ru.retry}</Button>
    </div>}
    {name === undefined && !error && <div className="load-track" aria-hidden="true">
      <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: .9 }}
        transition={{ duration: reduced ? 0 : 3.6, ease: 'easeOut' }} />
    </div>}
  </motion.section>
}
