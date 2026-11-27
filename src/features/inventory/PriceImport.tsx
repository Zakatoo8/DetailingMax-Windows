import { useEffect, useState } from 'react'
import { Button, Modal } from '../../components/ui'
import { inventory, type ImportProfile, type ImportReport } from '../../db/inventory'

import { track } from '../../lib/track'
import { formatMoney, parseMoney } from '../../lib/money'

function previewPrice(cell: string | undefined) {
  if (!cell) return cell
  const amount = parseMoney(cell.replace(/\s*(?:₽|руб\.?)\s*$/i, ''))
  return amount !== null && amount >= 0 ? formatMoney(amount) : cell
}

const fields = [['name','Название'],['sku','Артикул'],['price','Цена'],['availability','Наличие или срок'],['category','Категория']] as const

export function PriceImport({ file, onClose, onImported }: { file:File;onClose:()=>void;onImported:(result:ImportReport)=>void }) {
  const [data,setData] = useState<number[]>()
  const [preview,setPreview] = useState<Awaited<ReturnType<typeof inventory.preview>>>()
  const [profile,setProfile] = useState<ImportProfile>()
  const [row,setRow] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(true)
  useEffect(()=>{
    let alive=true
    async function load() {
      try {
        if(file.size>32*1024*1024) throw new Error('Размер файла превышает 32 МБ.')
        const bytes=Array.from(new Uint8Array(await file.arrayBuffer()))
        const result=await inventory.preview(file.name,bytes)
        if(!alive)return
        setData(bytes);setPreview(result);setProfile(result.profile);setRow(String(result.profile.header+1))
      } catch(error){if(alive)setError(typeof error==='string'?error:error instanceof Error?error.message:'Не удалось прочитать файл.')}
      finally{if(alive)setBusy(false)}
    }
    void load()
    return()=>{alive=false}
  },[file])
  async function refresh(sheet:string,header?:number){
    if(!data||busy)return
    setBusy(true);setError('')
    try{
      const result=await inventory.preview(file.name,data,sheet,header)
      setPreview(result);setProfile(result.profile);setRow(String(result.profile.header+1))
    }catch(error){setError(typeof error==='string'?error:'Не удалось прочитать лист.')}
    finally{setBusy(false)}
  }
  async function apply(){
    if(!data||!profile||busy)return
    setBusy(true);setError('')
    try{track('price_import_submit');onImported(await inventory.import(file.name,data,profile))}
    catch(error){setError(typeof error==='string'?error:'Не удалось загрузить прайс.')}
    finally{setBusy(false)}
  }
  return <Modal open title="Загрузить Excel" onChange={open=>{if(!open&&!busy)onClose()}}>
    <div className="inventory-form"><p>{file.name}</p>
      {profile && preview && <fieldset disabled={busy} className="inventory-form">
        <div className="inventory-controls">
          <label>Лист <select value={profile.sheet} onChange={e=>void refresh(e.target.value)}>{preview.sheets.map(sheet=><option key={sheet}>{sheet}</option>)}</select></label>
          <label>Строка заголовков <input type="number" min="1" value={row} onChange={e=>setRow(e.target.value)} /></label>
          <Button ghost disabled={!Number.isInteger(Number(row))||Number(row)<1} onClick={()=>void refresh(profile.sheet,Number(row)-1)}>Обновить предпросмотр</Button>
        </div>
        <div className="inventory-mapping">{fields.map(([key,label])=><label key={key}>{label}
          <select value={profile.mapping[key]??''} onChange={e=>setProfile({...profile,mapping:{...profile.mapping,[key]:e.target.value===''?null:Number(e.target.value)}})}>
            <option value="">Не выбрано</option>
            {preview.headers.map((header,index)=><option key={index} value={index}>{header || 'Столбец '+(index+1)}</option>)}
          </select></label>)}</div>
        <div className="inventory-preview"><table><thead><tr>{preview.headers.map((cell,i)=><th key={i}>{cell}</th>)}</tr></thead>
          <tbody>{preview.rows.map((line,i)=><tr key={i}>{preview.headers.map((_,j)=><td key={j}>{j === profile.mapping.price ? previewPrice(line[j]) : line[j]}</td>)}</tr>)}</tbody></table></div>
        <p className="order-muted">Позиции, отсутствующие в новом прайсе, станут недоступны для новых заказов.</p>
        <Button onClick={()=>void apply()} disabled={profile.mapping.name===null||profile.mapping.price===null || Number(row)!==profile.header+1}>Импортировать</Button>
      </fieldset>}
      {busy && <p role="status">Обрабатываем файл…</p>}
      {error && <p role="alert" className="order-error">{error}</p>}
    </div>
  </Modal>
}
