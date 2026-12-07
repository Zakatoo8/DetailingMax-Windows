import { useEffect, useState } from 'react'
import { z } from 'zod'
import { Modal, Toast } from '../../components/ui'
import { getSetting } from '../../db/settings'
import { ru } from '../../i18n/ru'
import NewOrder, { type OrderDraft } from './NewOrder'
import { orderNotes } from './order-draft'

const draftSchema = z.object({
  fields: z.object({ name:z.string(), phone:z.string(), brandId:z.string(), modelId:z.string(), generationId:z.string(), plate:z.string() }).extend(orderNotes.shape),
  items: z.array(z.object({
    source:z.enum(['service','stock','special','custom']), id:z.int(), name:z.string(), originalName:z.string().optional(),
    defaultPrice:z.int().nullable(), stock:z.int().optional(), quantity:z.int().positive(), priceText:z.string(), completed:z.boolean(),
  })),
})

type Props = Omit<Parameters<typeof NewOrder>[0], 'savedDraft'>

export default function OrderDraftDialog(props: Props) {
  const [draft, setDraft] = useState<OrderDraft | null>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    void getSetting(props.draftKey).then(value => {
      if (active) setDraft(value ? draftSchema.parse(JSON.parse(value)) : null)
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [props.draftKey])
  if (error) return <Modal open title={ru.add} onChange={open=>{if(!open)props.onClose()}}>
    <p className="order-error" role="alert">{ru.newOrder.draftRead}</p>
  </Modal>
  return draft === undefined ? null : <>
    <NewOrder {...props} savedDraft={draft ?? undefined} />
    {draft && <RestoredNotice />}
  </>
}

function RestoredNotice() {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const timer = setTimeout(()=>setVisible(false), 2200)
    return () => clearTimeout(timer)
  }, [])
  return visible ? <Toast>{ru.newOrder.draftRestored}</Toast> : null
}
