import { useEffect,useMemo,useRef,useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Button, Badge, Modal, Segmented, Toast } from '../../components/ui'
import { inventory, type ImportReport, type Purchase, type PurchaseStatus } from '../../db/inventory'
import { products } from '../../db/products'
import { services } from '../../db/services'
import type { SearchHit } from '../../db/preferences'
import { getSetting } from '../../db/settings'
import type { Product,Service,SpecialOrderProduct } from '../../db/records'
import { formatMoney } from '../../lib/money'
import { catalogKeys } from '../../lib/catalog'
import { StockEditor } from './StockEditor'
import { PriceImport } from './PriceImport'
import { SupplierImport } from './SupplierImport'
import { SupplierCatalog } from './SupplierCatalog'
import { formatPriceDate, supplierPrice, type SupplierStatus } from '../../db/supplier-price'
import { ru } from '../../i18n/ru'
import './inventory.css'

export const purchaseNames: Record<PurchaseStatus,string> = {needed:'Нужно заказать',ordered:'Заказан',received:'Получен'}

export function PurchaseSelect({status,onChange,label}: {status:PurchaseStatus;onChange:(status:PurchaseStatus)=>void;label:string}) {
  return <select aria-label={label} value={status} onChange={event=>onChange(event.target.value as PurchaseStatus)}>
    {Object.entries(purchaseNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}
  </select>
}

function matches(query:string, value:string) {
  const keys=catalogKeys(query)
  const haystack=catalogKeys(value)
  return !keys.length||keys.some(key=>haystack.some(text=>text.includes(key)))
}

export function Inventory({target,onAddToOrder}:{target?:SearchHit;onAddToOrder?:(item:SpecialOrderProduct)=>void} = {}) {
  const [tab,setTab]=useState('В наличии')
  const [stock,setStock]=useState<Product[]>([])
  const [special,setSpecial]=useState<SpecialOrderProduct[]>([])
  const [purchases,setPurchases]=useState<Purchase[]>([])
  const [threshold,setThreshold]=useState(2)
  const [query,setQuery]=useState('')
  const [category,setCategory]=useState('')
  const [editor,setEditor]=useState<Product|null>()
  const [deleting,setDeleting]=useState<Product>()
  const [file,setFile]=useState<File>()
  const [manualImport,setManualImport]=useState(false)
  const [priceStatus,setPriceStatus]=useState<SupplierStatus>()
  const [priceNotice,setPriceNotice]=useState('')
  const [restoreOpen,setRestoreOpen]=useState(false)
  const [restoring,setRestoring]=useState(false)
  const [report,setReport]=useState<ImportReport>()
  const [showReport,setShowReport]=useState(false)
  const [notice,setNotice]=useState(false)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [revision,refresh]=useState(0)
  const [dragging,setDragging]=useState(false)
  const fileInput=useRef<HTMLInputElement>(null)
  const scroller=useRef<HTMLDivElement>(null)
  const stockTab=tab==='В наличии'
  useEffect(()=>{if(target){setTab(target.kind==='special'?'Под заказ':'В наличии');setCategory('');setQuery(target.name);scroller.current?.scrollTo(0,0)}},[target])
  useEffect(()=>{
    let alive=true
    Promise.all([products.list(),products.listSpecialOrders(),inventory.purchases(),getSetting('stock_threshold')]).then(([a,b,c,d])=>{
      if(!alive)return
      setStock(a);setSpecial(b);setPurchases(c);setError('')
      if(d&&/^\d+$/.test(d))setThreshold(Number(d))
    },()=>{if(alive)setError('Не удалось загрузить товары.')}).finally(()=>{if(alive)setLoading(false)})
    return()=>{alive=false}
  },[revision])
  useEffect(()=>{
    if(!notice)return
    const timer=setTimeout(()=>setNotice(false),2400)
    return()=>clearTimeout(timer)
  },[notice,report])
  const categories=useMemo(()=>[...new Set(stock.map(item=>item.category).filter(Boolean))].sort(),[stock])
  const data=useMemo(()=>stock.filter(item=>(!category||item.category===category)&&matches(query,
    item.name+' '+item.category)),[stock,category,query])
  const virtual=data.length>75
  const rows=useVirtualizer({count:data.length,getScrollElement:()=>scroller.current, estimateSize:()=>65,overscan:8,enabled:virtual})
  async function act(action:()=>Promise<void>){
    try{await action();refresh(n=>n+1)}
    catch(e){setError(typeof e==='string'?e:'Не удалось изменить данные.')}
  }
  function chooseFile(next?:File){if(next){setManualImport(false);setFile(next)}}
  useEffect(() => {
    if (stockTab) return
    let alive = true
    void supplierPrice.status().then(status => { if (alive) setPriceStatus(status) })
      .catch(() => { if (alive) setError(ru.supplierPrice.readError) })
    return () => { alive = false }
  }, [stockTab, revision])
  useEffect(() => {
    if (!priceNotice) return
    const timer = setTimeout(() => setPriceNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [priceNotice])
  async function restorePrice() {
    if (!priceStatus?.current || restoring) return
    setRestoring(true)
    setError('')
    try {
      setPriceStatus(await supplierPrice.restore(priceStatus.current.id))
      setPriceNotice(ru.supplierPrice.restored)
      setRestoreOpen(false)
      refresh(value => value + 1)
    } catch (failure) {
      setError(typeof failure === 'string' ? failure : ru.supplierPrice.restoreError)
    } finally {
      setRestoring(false)
    }
  }
  function render(item:Product,index:number){
    return <div className="inventory-row" data-animate={!virtual} key={item.id} style={{animationDelay:Math.min(index,5)*50+'ms'}}>
      <div><strong><button onClick={()=>setEditor(item)}>{item.name}</button></strong><small>{item.category}</small></div>
      <div className="inventory-quantity"><button onClick={()=>void act(()=>inventory.adjust(item.id,-1))} aria-label={'Уменьшить остаток: '+item.name}>−</button>
        <span>{item.stock}</span><button onClick={()=>void act(()=>inventory.adjust(item.id,1))} aria-label={'Увеличить остаток: '+item.name}>+</button></div>
      <span>{formatMoney(item.salePrice)}</span>
      <div className="inventory-end"><Badge index={item.stock<=item.lowStockThreshold?5:4}/><button onClick={()=>setDeleting(item)} aria-label={'Удалить: '+item.name}>×</button></div>
    </div>
  }
  const summary=report?'Добавлено '+report.added+' · Обновлено '+report.updated+' · Удалено '+report.removed:''
  return <div className="inventory-page">
    <div className="cars-header"><h1>Товары</h1>
      <Segmented options={['В наличии','Под заказ']} value={tab} label="Виды товаров" onChange={next=>{setTab(next);setCategory('');setQuery('');scroller.current?.scrollTo(0,0)}}/>
      {!stockTab&&priceStatus?.canRestore&&<details className="supplier-menu">
        <summary aria-label={ru.supplierPrice.actions}>···</summary>
        <Button ghost onClick={()=>setRestoreOpen(true)}>{ru.supplierPrice.restore}</Button>
      </details>}
      <Button onClick={()=>stockTab?setEditor(null):fileInput.current?.click()}>{stockTab?'Добавить товар':ru.supplierPrice.upload}</Button>
    </div>
    <input type="file" accept=".xlsx,.xls,.csv" hidden ref={fileInput} onChange={event=>{chooseFile(event.target.files?.[0]);event.target.value=''}}/>
    {!stockTab&&<div className="supplier-toolbar">
      <p className="order-muted">{priceStatus?.current?.date
        ? ru.supplierPrice.active(formatPriceDate(priceStatus.current.date), priceStatus.current.itemsCount)
        : special.length > 0 ? ru.supplierPrice.undated(special.length) : ru.supplierPrice.noPriceList}</p>
      <button className="inventory-drop" data-dragging={dragging} onClick={()=>fileInput.current?.click()}
        onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)}
        onDrop={e=>{e.preventDefault();setDragging(false);chooseFile(e.dataTransfer.files[0])}}>{ru.supplierPrice.drop}</button>
      {report&&<Button ghost onClick={()=>setShowReport(true)}>{ru.supplierPrice.report}</Button>}
    </div>}
    {stockTab&&<div className="inventory-controls">
      <input className="cars-search" aria-label="Поиск товаров" placeholder="Поиск по названию или артикулу" value={query}
        onChange={event=>{setQuery(event.target.value);scroller.current?.scrollTo(0,0)}}/>
      <select aria-label="Категория" value={category} onChange={event=>{setCategory(event.target.value);scroller.current?.scrollTo(0,0)}}>
        <option value="">Все категории</option>{categories.map(item=><option key={item}>{item}</option>)}</select>
    </div>}
    {error&&<p role="alert" className="order-error">{error}</p>}
    {stockTab?<div className="inventory-scroll" ref={scroller}>
      {loading?<div className="empty-state" aria-busy="true">Загрузка товаров…</div>
        :!data.length?<div className="empty-state">{query?'Ничего не найдено':'Товаров пока нет.'}</div>
        :virtual?<div style={{height:rows.getTotalSize(),position:'relative'}}>{rows.getVirtualItems().map(row=>
          <div key={data[row.index].id} style={{position:'absolute',width:'100%',top:row.start}}>{render(data[row.index],row.index)}</div>)}</div>
        :data.map(render)}
    </div>:<SupplierCatalog items={special} query={query} onQuery={setQuery} loading={loading} onAdd={onAddToOrder}/>}
    {!stockTab&&purchases.length>0&&<details className="inventory-purchases"><summary>Что нужно заказать · {purchases.filter(item=>item.status==='needed').length}</summary>
      {purchases.map(item=><div className="inventory-controls" key={item.id}><span>Заказ №{item.orderId} · {item.name} × {item.quantity}</span>
        <PurchaseSelect label={'Статус закупки: '+item.name} status={item.status} onChange={status=>void act(()=>inventory.purchaseStatus(item.id,status))}/></div>)}</details>}
    {editor!==undefined&&<StockEditor kind="stock" item={editor??undefined} defaultThreshold={threshold} onClose={()=>setEditor(undefined)}
      onSaved={()=>{setEditor(undefined);refresh(n=>n+1)}}/>}
    {deleting&&<Modal open title="Удалить товар?" className="inventory-modal" onChange={open=>{if(!open)setDeleting(undefined)}}>
      <p>{deleting.name}. Если товар использовался в заказах, он будет помещён в архив.</p>
      <div className="inventory-controls"><Button ghost onClick={()=>setDeleting(undefined)}>Отмена</Button>
        <Button onClick={()=>{void act(()=>inventory.deleteStock(deleting.id));setDeleting(undefined)}}>Удалить</Button></div></Modal>}
    {file&&(manualImport
      ? <PriceImport file={file} onClose={()=>setFile(undefined)} onImported={result=>{setFile(undefined);setReport(result);setNotice(true);refresh(n=>n+1)}}/>
      : <SupplierImport file={file} onClose={()=>setFile(undefined)} onFallback={()=>setManualImport(true)}
        onImported={()=>{setFile(undefined);setPriceNotice(ru.supplierPrice.updated);refresh(value=>value+1)}}/>)}
    {restoreOpen&&<Modal open title={ru.supplierPrice.restore} className="inventory-modal"
      onChange={open=>{if(!open&&!restoring)setRestoreOpen(false)}}>
      <p>{ru.supplierPrice.restoreHint}</p>
      {error&&<p className="order-error" role="alert">{error}</p>}
      <div className="supplier-actions">
        <Button ghost disabled={restoring} onClick={()=>setRestoreOpen(false)}>{ru.supplierPrice.cancel}</Button>
        <Button disabled={restoring} onClick={()=>void restorePrice()}>{ru.supplierPrice.restore}</Button>
      </div>
    </Modal>}
    {priceNotice&&<Toast>{priceNotice}</Toast>}
    {notice&&<Toast>{summary}</Toast>}
    {showReport&&report&&<Modal open title="Отчёт импорта" onChange={setShowReport}>
      <p>{summary}</p><p>Пропущено строк: {report.skipped.length}</p><ul>{report.skipped.map((reason,index)=><li key={index}>{reason}</li>)}</ul></Modal>}
  </div>
}

export function ServiceSettings(){
  const [entries,setEntries]=useState<Service[]>([])
  const [revision,refresh]=useState(0)
  const [editor,setEditor]=useState<Service|null>()
  const [archiving,setArchiving]=useState<Service>()
  const [error,setError]=useState('')
  useEffect(()=>{let alive=true;services.list().then(data=>{if(alive)setEntries(data)},()=>{if(alive)setError('Не удалось загрузить услуги.')});return()=>{alive=false}},[revision])
  return <section className="inventory-page">
    <div className="cars-header"><h2>Услуги и цены</h2><Button onClick={()=>setEditor(null)}>Добавить услугу</Button></div>
    {error&&<p role="alert" className="order-error">{error}</p>}
    <div className="inventory-scroll">{!entries.length&&<div className="empty-state">Список услуг пока пуст.</div>}
      {entries.map(item=><div className="inventory-row service-row" key={item.id}>
        <div><strong><button onClick={()=>setEditor(item)}>{item.name}</button></strong><small>{item.category}</small></div>
        <span>{formatMoney(item.defaultPrice)}</span>
        <button onClick={()=>setArchiving(item)}>В архив</button>
      </div>)}</div>
    {editor!==undefined&&<StockEditor kind="service" item={editor??undefined} onClose={()=>setEditor(undefined)}
      onSaved={()=>{setEditor(undefined);refresh(n=>n+1)}}/>}
    {archiving&&<Modal open title="Архивировать услугу?" className="inventory-modal" onChange={open=>{if(!open)setArchiving(undefined)}}>
      <p>{archiving.name}</p><div className="inventory-controls"><Button ghost onClick={()=>setArchiving(undefined)}>Отмена</Button>
        <Button onClick={()=>{void inventory.archiveService(archiving.id).then(()=>refresh(n=>n+1),()=>setError('Не удалось архивировать услугу.'));setArchiving(undefined)}}>В архив</Button></div>
    </Modal>}
  </section>
}
