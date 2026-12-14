import assert from 'node:assert/strict'
import { readFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
const root = await mkdtemp(join(tmpdir(), 'dm-e2e-'))
const freePort = () => new Promise((resolvePort, reject)=>{
  const srv=createServer().once('error',reject).listen(0,'127.0.0.1',()=>{
    const address=srv.address(); srv.close(()=>resolvePort(address.port))
  })
})
const executable=resolve(process.argv[2]??'src-tauri/target/debug/detailingmax.exe')
let app
let port
let launchError
async function launch() {
  launchError = undefined
  port = await freePort()
  try {
    app=spawn(executable,[],{
      env:{...process.env,DETAILINGMAX_TEST_DATA:join(root,'db'),WEBVIEW2_USER_DATA_FOLDER:join(root,'webview'),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+port},
      stdio:'ignore', windowsHide:true,
    })
  } catch (error) {
    throw new Error('Unable to launch '+executable,{cause:error})
  }
  app.once('error', error=>{launchError=error})
}
let socket
async function getPage(){
  for(let i=0;i<60;i++){
    if(launchError) throw new Error('Unable to launch '+executable,{cause:launchError})
    if(app.exitCode!==null) throw new Error('Test application exited with code '+app.exitCode)
    try {
      const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(700)})).json()
      const page=targets.find(t=>t.type==='page'&&t.url.includes('tauri.localhost'))
      if(page)return page
    } catch {}
    await wait(400)
  }
  throw Error('Test WebView did not expose a page')
}
try {
  let serial=0
  const pending=new Map()
  async function connect() {
    await launch()
    socket=new WebSocket((await getPage()).webSocketDebuggerUrl)
    await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
    socket.onmessage=({data})=>{
      const message=JSON.parse(data)
      const pair=pending.get(message.id)
      if(pair){pending.delete(message.id);if(message.error)pair.reject(message.error);else pair.resolve(message.result)}
    }
    await until("typeof window.__TAURI_INTERNALS__?.invoke === 'function'")
  }
  await connect()
  function cdp(method,params={}){
    const id=++serial
    const task=new Promise((resolve,reject)=>pending.set(id,{resolve,reject}))
    socket.send(JSON.stringify({id,method,params}))
    return task
  }
  async function evaluate(expression){
    const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text)
    return r.result.value
  }
  async function invoke(command,args={}){
    const r=await evaluate('(async()=>{try{return {ok:true,value:await window.__TAURI_INTERNALS__.invoke('+JSON.stringify(command)+','+JSON.stringify(args)+')}}catch(e){return {ok:false,error:String(e)}}})()')
    if(!r.ok)throw Error(r.error)
    return r.value
  }
  const appInfo = await invoke('get_app_info')
  assert.equal(resolve(appInfo.path), resolve(root, 'db'), 'The test executable must use the isolated QA database')
  const bytes=[...await readFile('reference/excel-examples/prai_774_s_23_09_26.xlsx')]
  await invoke('replace_supplier_price',{filename:'prai_774_s_23_09_26.xlsx',bytes,
    draft:{date:'2026-09-23',expectedCurrent:null,allowOlder:false,levels:{}}})
  const catalog=await invoke('list_special_order_products')
  assert.ok(catalog.length>300)
  const item=catalog.find(i=>i.cost>100&&i.sourceUrl)
  assert.ok(item)
  const id=await invoke('save_supplier_cart',{lines:[{id:item.id,quantity:2}]})
  assert.equal((await invoke('list_batches')).find(b=>b.id===id).items[0].quantity,2)
  await invoke('transition_batch',{id,next:'ordered'})
  await invoke('record_payment',{kind:'supplier',id,amount:item.cost,method:'supplier'})
  await assert.rejects(invoke('record_payment',{kind:'supplier',id,amount:item.cost+1,method:'supplier'}))
  const supplierPayment=(await invoke('list_payments',{kind:'supplier',id}))[0]
  await invoke('void_payment',{kind:'supplier',id,paymentId:supplierPayment.id})
  assert.equal((await invoke('list_batches')).find(b=>b.id===id).paid,0)
  assert.equal((await invoke('payment_statistics',{start:'2000-01-01',end:'2099-01-01'})).length,0)
  await invoke('record_payment',{kind:'supplier',id,amount:item.cost,method:'supplier'})
  await invoke('transition_batch',{id,next:'received'})
  await assert.rejects(invoke('transition_batch',{id,next:'received'}))
  const stock=await invoke('list_products')
  assert.equal(stock.find(p=>p.name===item.name).stock,2)
  assert.equal((await invoke('list_batches')).find(b=>b.id===id).paid,item.cost)
  const order=await invoke('create_order',{input:{name:'Тестовый клиент',phone:'+79000001010',generationId:'lada/2114/I-2001',plate:'А111АА77',
    items:[{source:'custom',id:-1,name:'Тестовая работа',quantity:1,price:10000,completed:false}]}})
  await invoke('record_payment',{kind:'customer',id:order,amount:3000,method:'card'})
  await invoke('record_payment',{kind:'customer',id:order,amount:7000,method:'cash'})
  const stats=()=>invoke('payment_statistics',{start:'2000-01-01',end:'2099-01-01'})
  const rows=await stats()
  assert.equal(rows.filter(p=>p.method!=='supplier').reduce((a,p)=>a+p.amount,0),10000)
  assert.equal(rows.filter(p=>p.method==='supplier').reduce((a,p)=>a+p.amount,0),item.cost)
  await invoke('create_order',{input:{name:'Тестовый клиент',phone:'+79000001010',generationId:'lada/2114/I-2001',plate:'А111АА77',
    items:Array.from({length:50},(_,i)=>({source:'custom',id:-i-1,name:'Работа '+(i+1),quantity:1,price:100,completed:false}))}})
  async function until(js, timeoutMs = 10_500) {
    const deadline = Date.now() + timeoutMs
    do {
      if(await evaluate(js))return
      await wait(150)
    } while (Date.now() < deadline)
    throw Error('UI not ready: '+js+' / '+await evaluate('document.body.innerText.slice(0,350)'))
  }
  await until("!!document.querySelector('.theme-choice button')")
  assert.equal(await evaluate("!!document.querySelector('#user-name')"), false)
  await evaluate("document.querySelector('.theme-choice button:last-child').focus()")
  await until("document.documentElement.dataset.theme === 'dark'")
  const stage22Output = process.env.DETAILINGMAX_LAYOUT_SCREENSHOTS
  if (stage22Output) await mkdir(resolve(stage22Output), { recursive: true })
  async function captureThemeChoice(theme) {
    if (!stage22Output) return
    const png = await cdp('Page.captureScreenshot', { format: 'png' })
    await writeFile(resolve(stage22Output, `theme-choice-${theme}.png`), Buffer.from(png.data, 'base64'))
  }
  await captureThemeChoice('dark')
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await until("document.documentElement.dataset.theme === (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')")
  await evaluate("document.querySelector('.theme-choice button:first-child').focus()")
  await until("document.documentElement.dataset.theme === 'light'")
  await captureThemeChoice('light')
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await until("!!document.querySelector('#user-name')")
  assert.equal(await invoke('get_setting',{key:'theme'}),'light')
  await evaluate("document.querySelector('#user-name').focus()")
  await cdp('Input.insertText',{text:'Тест'})
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await evaluate("document.querySelector('#user-name')?.form?.requestSubmit()")
  await until("document.querySelectorAll('.car-card').length === 2")
  assert.ok(await evaluate(`new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(false),1500)
    document.addEventListener('securitypolicyviolation',event=>{
      if(event.effectiveDirective.startsWith('script-src')&&event.blockedURI==='inline'){clearTimeout(timer);resolve(!window.qaInlineExecuted)}
    },{once:true})
    const denied=document.createElement('script')
    denied.text='window.qaInlineExecuted=true'
    document.head.append(denied)
  })`))
  assert.equal(await evaluate("document.querySelector('.order-registration-region').textContent"),'77')
  assert.ok(await evaluate("!document.querySelector('.order-registration-country')"))
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Список').click()")
  await until("!!document.querySelector('.cars-grid.list')")
  if (!(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"))) {
    assert.ok(await evaluate("parseFloat(getComputedStyle(document.querySelector('.cars-grid.list')).animationDuration)")>=.2)
  }
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Карточки').click()")
  await until("!!document.querySelector('.cars-grid.cards')")
  await evaluate("[...document.querySelectorAll('.car-card')].find(card=>card.querySelector('.car-number')?.textContent === '№"+(order+1)+"').click()")
  await evaluate("document.querySelector('#user-name')?.form?.requestSubmit()")
  await until("document.querySelectorAll('.order-item').length === 50")
  const layout=await evaluate(`(()=>{
    const list=document.querySelector('.order-items'), totals=document.querySelector('.order-totals');
    const before=totals.getBoundingClientRect().top
    list.scrollTop=list.scrollHeight
    const result={scroll:list.scrollTop,stable:before===totals.getBoundingClientRect().top}
    list.scrollTop=0
    return result
  })()`)
  assert.ok(layout.scroll>0)
  assert.ok(layout.stable)
  await evaluate("document.querySelector('.order-line-name').click()")
  await until("!!document.querySelector('input.order-line-name')")
  await evaluate("document.querySelector('input.order-line-name').select()")
  await cdp('Input.insertText',{text:'Переименованная работа'})
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await until("document.querySelector('.order-line-name').textContent === 'Переименованная работа'")
  await evaluate("document.querySelector('.order-completion').click()")
  await until("document.querySelector('.order-item').dataset.completed === 'true'")
  await evaluate("document.querySelector('.order-items').scrollTop=0")
  await wait(750)
  await cdp('DOM.enable')
  await cdp('CSS.enable')
  const {root:documentRoot}=await cdp('DOM.getDocument')
  const {nodeId:checklistRow}=await cdp('DOM.querySelector',{nodeId:documentRoot.nodeId,selector:'.order-item'})
  assert.ok(checklistRow)
  await cdp('CSS.forcePseudoState',{nodeId:checklistRow,forcedPseudoClasses:['hover']})
  await until("getComputedStyle(document.querySelector('.order-item .order-remove')).opacity === '1'")
  await cdp('CSS.forcePseudoState',{nodeId:checklistRow,forcedPseudoClasses:[]})
  await until("getComputedStyle(document.querySelector('.order-item .order-remove')).opacity === '0'")
  const evidence=resolve('src-tauri/target/delivery-qa')
  await mkdir(evidence,{recursive:true})
  async function captureThemes(screen) {
    for (const theme of ['light','dark']) {
      await evaluate("document.documentElement.dataset.theme='"+theme+"'")
      await wait(850)
      const shot=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
      await writeFile(join(evidence,screen+'-'+theme+'.png'),Buffer.from(shot.data,'base64'))
    }
  }
  await captureThemes('order')
  assert.ok(await evaluate("!document.querySelector('.order-detail-modal').textContent.includes('Исправить клиента и автомобиль')"))
  await evaluate("document.querySelector('.payment-panel > summary').click()")
  await until("!!document.querySelector('.payment-method [role=combobox]')")
  await evaluate("document.querySelector('.payment-method [role=combobox]').focus()")
  await press('Enter',13)
  await until("!!document.querySelector('.ui-select-menu[data-state=open]')")
  await captureThemes('payment')
  await press('ArrowDown',40)
  await press('Enter',13)
  await until("document.querySelector('.payment-method [role=combobox]').textContent.includes('Наличными')")
  await evaluate("document.querySelector('.payment-form input[inputmode=decimal]').focus()")
  await cdp('Input.insertText',{text:'12,30'})
  await evaluate("(()=>{const b=document.querySelector('.payment-form > button');b.click();b.click()})()")
  await until("document.querySelector('.payment-entries')?.textContent.includes('Наличными')")
  const savedPayment=(await invoke('list_payments',{kind:'customer',id:order+1}))[0]
  assert.deepEqual([savedPayment.method,savedPayment.amount],['cash',1230])
  const entries = () => invoke('list_payments',{kind:'customer',id:order+1})
  assert.equal((await entries()).length,1)
  await until("document.querySelectorAll('.payment-entries li').length===1")
  console.log('Double click: 1 payment. Panel:',await evaluate("document.querySelector('.payment-panel').innerText"))
  await captureThemes('payment-saved')
  const good=join(root,'complete.sqlite3'), bad=join(root,'incomplete.sqlite3')
  for(const path of [good,bad]) await invoke('create_backup',{path})
  await invoke('validate_backup',{path:good})
  const copy=new DatabaseSync(bad)
  copy.exec('DROP TABLE customer_payments')
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  copy.close()
  await assert.rejects(invoke('validate_backup',{path:bad}),/резервную копию/)
  await assert.rejects(invoke('restore_backup',{path:bad}),/восстановить копию/)
  assert.deepEqual(await entries(),[savedPayment])
  await evaluate("document.querySelector('.payment-undo').click()")
  await until("!!document.querySelector('.payment-confirm')")
  await evaluate("document.querySelector('.payment-confirm button:first-child').click()")
  await until("!!document.querySelector('.payment-undo')")
  assert.deepEqual(await entries(),[savedPayment])
  await evaluate("document.querySelector('.payment-undo').click()")
  await until("!!document.querySelector('.payment-confirm')")
  await captureThemes('payment-confirm')
  await evaluate("document.querySelector('.payment-confirm button:last-child').click()")
  await until("!!document.querySelector('.payment-entries s')")
  assert.ok((await entries())[0].voidedAt)
  assert.equal((await stats()).length,rows.length)
  await assert.rejects(invoke('void_payment',{kind:'customer',id:order+1,paymentId:savedPayment.id}))
  await captureThemes('payment-voided')
  console.log('Valid backup accepted. Incomplete backup rejected at validation and restore. Payment unchanged.')

  await evaluate("document.querySelector('.order-totals .btn:last-child').click()")
  await until("!document.querySelector('.order-detail-modal')")
  const saved=await invoke('read_order_details',{id:order+1})
  assert.equal(saved.items[0].name,'Переименованная работа')
  assert.equal(saved.items[0].completed,true)
  async function press(key, windowsVirtualKeyCode) {
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode})
  }
  const draftInput='.new-order-form input[name=name]'
  const openDraft="document.querySelector('.dock .plus').click()"
  const draftClose="document.querySelector('.new-order-modal .close')"
  await evaluate(openDraft)
  await until("!!document.querySelector("+JSON.stringify(draftInput)+")")
  await evaluate("document.querySelector("+JSON.stringify(draftInput)+").focus()")
  await cdp('Input.insertText',{text:'Щербакова Жанна Александровна'})
  await evaluate(draftClose+".click()")
  await until("!document.querySelector('.new-order-form')")
  await evaluate(openDraft)
  await until("document.querySelector("+JSON.stringify(draftInput)+")?.value === 'Щербакова Жанна Александровна'")
  await captureThemes('draft')
  await evaluate(draftClose+".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))")
  await until("!document.querySelector('.new-order-form')")
  await evaluate(openDraft)
  await until("document.querySelector("+JSON.stringify(draftInput)+")?.value === ''")
  await evaluate(draftClose+".click()")
  await until("!document.querySelector('.new-order-form')")
  const demand=await invoke('create_order',{input:{name:'Тестовый клиент',phone:'+79000001010',
    generationId:'lada/2114/I-2001',plate:'А111АА77',items:[{
      source:'special',id:item.id,quantity:2,price:item.price??item.cost,completed:false,
    }]}})
  await evaluate("document.querySelector('.dock button[aria-label=Товары]').click()")
  await until("!!document.querySelector('.supplier-cart-trigger')")
  await evaluate("[...document.querySelectorAll('.inventory-page button')].find(button=>button.textContent==='Под заказ').click()")
  await until("!!document.querySelector('.supplier-item .supplier-quantity-plus:enabled')")
  await evaluate("document.querySelector('.supplier-list').scrollTop=360")
  await wait(350)
  const visibleId=await evaluate(`[...document.querySelectorAll('.supplier-item')].find(row=>{
    const list=document.querySelector('.supplier-list').getBoundingClientRect(), rect=row.getBoundingClientRect()
    return rect.top >= list.top && rect.bottom <= list.bottom
  })?.dataset.productId`)
  assert.ok(visibleId)
  const box = "el=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height].map(n=>Math.round(n*10)/10)}"
  const row = '.supplier-item[data-product-id="'+visibleId+'"]'
  const catalogPlus = row+' .supplier-quantity-plus'
  const catalogMinus = row+' .supplier-quantity-minus'
  const catalogCount = row+' .supplier-cart-quantity span'
  const catalogGeometry = `[...document.querySelectorAll(${JSON.stringify(row+','+catalogPlus+','+catalogMinus+','+catalogCount)})].map(${box})`
  const startGeometry=await evaluate(catalogGeometry)
  const scrollBefore=await evaluate("document.querySelector('.supplier-list').scrollTop")
  await evaluate(`for(let n=0;n<11;n++)document.querySelector(${JSON.stringify(catalogPlus)}).click()`)
  await until(`document.querySelector(${JSON.stringify(catalogCount)})?.textContent==='11'`)
  assert.deepEqual(await evaluate(catalogGeometry),startGeometry)
  assert.equal(await evaluate("document.querySelector('.supplier-list').scrollTop"),scrollBefore)
  await captureThemes('supplier-catalog')
  await evaluate(`for(let n=0;n<11;n++)document.querySelector(${JSON.stringify(catalogMinus)}).click()`)
  await until(`!!document.querySelector(${JSON.stringify(catalogPlus)})?.querySelector('.lucide-shopping-basket')`)
  assert.deepEqual(await evaluate(catalogGeometry),startGeometry)
  const catalogSearch='.supplier-search input'
  await evaluate(`document.querySelector('${catalogSearch}').focus()`)
  await cdp('Input.insertText',{text:item.name})
  const orderProductRow='.supplier-item[data-product-id="'+item.id+'"]'
  await until(`!!document.querySelector(${JSON.stringify(orderProductRow+' .supplier-quantity-plus')})`)
  await evaluate(`document.querySelector(${JSON.stringify(orderProductRow+' .supplier-quantity-plus')}).click()`)
  await until(`(async()=>new Map(await window.__TAURI_INTERNALS__.invoke('supplier_cart_quantities')).get(${item.id})===1)()`)
  const other=catalog.find(candidate=>candidate.id!==item.id)
  await invoke('adjust_supplier_cart',{productId:other.id,delta:1})
  await evaluate("document.querySelector('.supplier-cart-trigger').click()")
  await until("document.querySelector('.supplier-cart .supplier-table')?.textContent.includes('Что нужно заказать по заказам')")
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.supplier-cart tbody th')].map(th=>th.firstChild.textContent)"),[item.name,other.name])
  const cartCount=".supplier-cart tbody tr:first-child .supplier-cart-quantity span"
  const cartPlus=".supplier-cart tbody tr:first-child .supplier-quantity-plus"
  const cartMinus=".supplier-cart tbody tr:first-child .supplier-quantity-minus"
  await until(`document.querySelector('${cartCount}')?.textContent==='3'`)
  await wait(320)
  const geometry = `[...document.querySelectorAll('.supplier-cart, .supplier-cart-scroll, .supplier-cart thead th, .supplier-cart tbody th, .supplier-cart tbody button, .supplier-cart-footer button')].map(${box})`
  const originalCart=await evaluate(geometry)
  for(let n=4;n<=10;n++){
    await evaluate(`document.querySelector('${cartPlus}').click()`)
    await until(`document.querySelector('${cartCount}')?.textContent==='${n}'&&!document.querySelector('${cartPlus}').disabled`)
    assert.deepEqual(await evaluate(geometry),originalCart)
  }
  await evaluate("navigator.clipboard.writeText = async value => { window.qaCopiedRequest = value }; document.querySelector('.supplier-cart-footer .btn.ghost').click()")
  await until("!!document.querySelector('.supplier-cart-actions .supplier-cart-feedback p')?.textContent")
  assert.ok(await evaluate("typeof window.qaCopiedRequest === 'string' && window.qaCopiedRequest.length > 0"))
  await evaluate("delete navigator.clipboard.writeText; delete window.qaCopiedRequest")
  assert.deepEqual(await evaluate(geometry),originalCart)
  for(let n=9;n>=4;n--){
    await evaluate(`document.querySelector('${cartMinus}').click()`)
    await until(`document.querySelector('${cartCount}')?.textContent==='${n}'&&!document.querySelector('${cartMinus}').disabled`)
    assert.deepEqual(await evaluate(geometry),originalCart)
  }
  await evaluate("document.querySelector('.supplier-cart tbody tr:nth-child(2) .supplier-cart-quantity button:last-child').click()")
  await until("document.querySelectorAll('.supplier-cart tbody tr').length===1")
  await until("!document.querySelector('.supplier-cart-footer button:last-child').disabled")
  await evaluate("document.querySelector('.supplier-cart .close').click()")
  await until(`document.querySelector(${JSON.stringify(orderProductRow+' .supplier-cart-quantity span')})?.textContent==='2'`)
  assert.equal(await evaluate(`document.querySelector('${catalogSearch}').value`),item.name)
  await evaluate("document.querySelector('.supplier-cart-trigger').click()")
  await until(`document.querySelector('${cartCount}')?.textContent==='4'`)
  await captureThemes('cart')
  const fixedCartLayout = `[...document.querySelectorAll('.supplier-cart, .supplier-cart-scroll, .supplier-cart thead th, .supplier-cart tbody tr:first-child button, .supplier-cart-footer button')].map(${box})`
  const shortCart = await evaluate(fixedCartLayout)
  await evaluate("document.querySelector('.supplier-cart .close').click()")
  const extraProducts=catalog.filter(candidate=>candidate.id!==item.id).slice(0,20)
  for(const product of extraProducts) await invoke('adjust_supplier_cart',{productId:product.id,delta:1})
  await evaluate("document.querySelector('.supplier-cart-trigger').click()")
  await until("document.querySelectorAll('.supplier-cart tbody tr').length===21")
  await wait(320)
  assert.ok(await evaluate("(()=>{const list = document.querySelector('.supplier-cart-scroll');return list.scrollHeight > list.clientHeight})()"))
  assert.equal(await evaluate("document.querySelector('.supplier-cart tbody th').firstChild.textContent"),item.name)
  assert.deepEqual(await evaluate(fixedCartLayout),shortCart)
  await evaluate("document.querySelector('.supplier-cart .close').click()")
  for(const product of extraProducts) await invoke('adjust_supplier_cart',{productId:product.id,delta:-1})
  await evaluate("document.querySelector('.supplier-cart-trigger').click()")
  await until("document.querySelectorAll('.supplier-cart tbody tr').length===1")
  await evaluate("[...document.querySelectorAll('.supplier-cart-footer button')].find(button=>button.textContent==='Заказать').click()")
  await until("document.querySelector('.supplier-history > summary')?.textContent.includes('Заказано')")
  const purchase=(await invoke('list_batches')).find(batch=>batch.status==='ordered')
  assert.equal(purchase.items.reduce((quantity,line)=>quantity+line.quantity,0),4)
  assert.ok(purchase.orderedAt)
  assert.equal((await invoke('read_order_details',{id:demand})).items[0].purchaseStatus,'ordered')
  await evaluate("document.querySelector('.supplier-history > summary').click()")
  await evaluate("[...document.querySelectorAll('.supplier-history-actions button')].find(button=>button.textContent==='Принять на склад').click()")
  await until("document.querySelector('.supplier-history > summary')?.textContent.includes('Получено')")
  assert.equal((await invoke('list_products')).find(product=>product.name===item.name).stock,6)
  await captureThemes('purchase-history')
  await evaluate("document.querySelector('.supplier-cart .close').click()")
  await evaluate("document.querySelector('button[aria-label=Календарь]').click()")
  await until("!!document.querySelector('.calendar-page')")
  await evaluate("[...document.querySelectorAll('.calendar-page button')].find(b=>b.textContent==='День').click()")
  await until("document.querySelectorAll('.calendar-hours > div').length === 24")
  assert.equal(await evaluate("document.querySelector('.calendar-end').textContent"),'24:00')
  await evaluate("[...document.querySelectorAll('.calendar-page button')].find(b=>b.textContent==='Месяц').click()")
  await until("document.querySelectorAll('.month-day').length === 42")
  assert.ok(await evaluate("document.querySelector('.month-grid').clientWidth > document.querySelector('.month-agenda').clientWidth"))
  await evaluate("document.querySelector('button[aria-label=Настройки]').click()")
  await until("[...document.querySelectorAll('button')].some(b=>b.textContent==='Статистика')")
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Статистика').click()")
  await until("document.querySelectorAll('.statistics-cards button').length === 7")
  await evaluate("[...document.querySelectorAll('.statistics-cards button')].find(b=>b.textContent.includes('Поступило')).click()")
  await until("document.querySelector('.statistics-panel')?.textContent.includes('Наличными')")
  await captureThemes('statistics')
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Внешний вид').click()")
  await until("!!document.querySelector('[role=switch]')")
  async function checkMenu(reduced) {
    await evaluate("document.querySelector('[role=combobox]').focus()")
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await until("!!document.querySelector('.ui-select-menu[data-state=open]')")
    const duration=await evaluate("parseFloat(getComputedStyle(document.querySelector('.ui-select-menu')).animationDuration)")
    assert.ok(reduced ? duration < .001 : duration >= .12 && duration <= .18)
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await until("!document.querySelector('.ui-select-menu')")
  }
  await checkMenu(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"))
  const panelAnimation = "parseFloat(getComputedStyle(document.querySelector('.workspace-panel:not([hidden])')).animationDuration)"
  if (!(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"))) {
    assert.ok(await evaluate(panelAnimation) >= .2)
  }
  await evaluate("document.querySelector('[role=switch]').click()")
  await until("document.documentElement.dataset.reducedMotion === 'true'")
  assert.ok(await evaluate(panelAnimation) < .001)
  await until("(async()=>await window.__TAURI_INTERNALS__.invoke('get_setting',{key:'reduced_motion'})==='1')()")
  const reducedSettings=await invoke('get_setting',{key:'reduced_motion'})
  assert.equal(reducedSettings,'1')
  await checkMenu(true)
  await evaluate("document.querySelector('button[aria-label=Авто]').click()")
  await until("!!document.querySelector('.workspace-panel:not([hidden]) .cars-grid')")
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Список').click()")
  await until("!!document.querySelector('.cars-grid.list')")
  assert.ok(await evaluate("parseFloat(getComputedStyle(document.querySelector('.cars-grid.list')).animationDuration)")<.001)
  const openEditedOrder = "[...document.querySelectorAll('.car-card')].find(card=>card.querySelector('.car-number')?.textContent === '№"+(order+1)+"').click()"
  const exitFromWindows = () => execFileSync('pwsh',['-NoProfile','-Command',
    'if (![Diagnostics.Process]::GetProcessById('+app.pid+').CloseMainWindow()) { exit 1 }'],{windowsHide:true})
  async function waitForExit() {
    const deadline=Date.now()+25000
    while (app.exitCode===null && Date.now()<deadline) await wait(100)
    assert.equal(app.exitCode,0,'The protected close did not finish in time')
    socket.close()
  }
  async function restart() {
    await connect()
    await until("!!document.querySelector('#user-name')")
    await evaluate("document.querySelector('#user-name').focus()")
    await cdp('Input.insertText',{text:'Тест'})
    await evaluate("document.querySelector('#user-name').form.requestSubmit()")
    await until("!!document.querySelector('.dock .plus')")
  }
  const paymentInput = '.payment-form input'
  const paymentCount = (await invoke('list_payments',{kind:'customer',id:order+1})).length
  await evaluate(openEditedOrder)
  await until("!!document.querySelector('.order-meta textarea')")
  await evaluate("document.querySelector('.order-meta textarea').focus()")
  await cdp('Input.insertText',{text:'Несохранённая заметка'})
  await until("document.querySelector('.order-meta textarea')?.value === 'Несохранённая заметка'")
  await evaluate("document.querySelector('.payment-panel').open=true")
  await until("!!document.querySelector('.payment-form input')")
  await evaluate("document.querySelector('.payment-form input').focus()")
  await cdp('Input.insertText',{text:'10'})
  await until("document.querySelector('.payment-form input')?.value === '10'")
  const failureDb = new DatabaseSync(join(root,'db','detailingmax.sqlite3'))
  try {
    failureDb.exec("CREATE TRIGGER qa_block_close_draft BEFORE INSERT ON settings WHEN new.key LIKE 'draft:close:v1:order:%' BEGIN SELECT RAISE(FAIL,'qa blocked draft'); END")
    exitFromWindows()
    await until(
      "!document.querySelector('.app-close-modal') && document.querySelector('.toast')?.textContent.includes('Не удалось выполнить операцию с базой данных.')",
      20_000,
    )
    assert.equal(await evaluate("document.querySelector('.order-meta textarea').value"),'Несохранённая заметка')
    assert.equal(await evaluate("document.querySelector('.payment-form input').value"),'10')
  } finally {
    try { failureDb.exec('DROP TRIGGER IF EXISTS qa_block_close_draft') }
    finally { failureDb.close() }
  }
  exitFromWindows()
  await waitForExit()
  await restart()
  await evaluate(openEditedOrder)
  await until("document.querySelector('.order-meta textarea')?.value === 'Несохранённая заметка'")
  await evaluate("document.querySelector('.payment-panel').open=true")
  await until("document.querySelector("+JSON.stringify(paymentInput)+")?.value === '10'")
  assert.equal((await invoke('list_payments',{kind:'customer',id:order+1})).length,paymentCount)
  await evaluate("document.querySelector('.payment-form button.btn').click()")
  await until("document.querySelector('.payment-form input')?.value === '' && !document.querySelector('.payment-form input')?.disabled")
  assert.equal((await invoke('list_payments',{kind:'customer',id:order+1})).length,paymentCount+1)
  assert.equal(await invoke('get_setting',{key:'draft:close:v1:payment:customer:'+(order+1)}),null)
  await evaluate("document.querySelector('.order-detail-modal .close').click()")
  await until("!document.querySelector('.order-detail-modal')")
  await evaluate(openDraft)
  await until("!!document.querySelector("+JSON.stringify(draftInput)+")")
  await evaluate("document.querySelector("+JSON.stringify(draftInput)+").focus()")
  await cdp('Input.insertText',{text:'Черновик после перезапуска'})
  await evaluate("document.querySelector('.titlebar button:last-child').click()")
  await waitForExit()
  const db=new DatabaseSync(join(root,'db','detailingmax.sqlite3'),{readOnly:true})
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    const draft=db.prepare("SELECT value FROM settings WHERE key='draft:new-order:default'").get()
    assert.equal(JSON.parse(draft.value).fields.name,'Черновик после перезапуска')
  } finally { db.close() }
  await restart()
  await evaluate(openDraft)
  await until("document.querySelector("+JSON.stringify(draftInput)+")?.value === 'Черновик после перезапуска'")
  await evaluate(draftClose+".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))")
  await until("!document.querySelector('.new-order-form')")
  assert.equal(await invoke('get_setting',{key:'draft:new-order:default'}),null)
  const openAppointmentDraft = "[...document.querySelectorAll('.calendar-page button')].find(b=>b.textContent==='Новая запись')"
  async function openNewAppointment() {
    await evaluate("document.querySelector('button[aria-label=Календарь]').click()")
    await until("!!"+openAppointmentDraft+" && !"+openAppointmentDraft+".disabled")
    await evaluate(openAppointmentDraft+".click()")
    await until("!!document.querySelector('.calendar-editor textarea')")
  }
  await openNewAppointment()
  await evaluate("document.querySelector('.calendar-editor textarea').focus()")
  await cdp('Input.insertText',{text:'Незавершённая запись'})
  exitFromWindows()
  await waitForExit()
  await restart()
  await openNewAppointment()
  await until("document.querySelector('.calendar-editor textarea').value === 'Незавершённая запись'")
  await evaluate("document.querySelector('.calendar-editor').closest('[role=dialog]').querySelector('.close').click()")
  for (const [tab, title, field, value] of [
    ['Клиенты','Новый клиент','.client-editor input[name=name]','Новый клиент из черновика'],
    ['Товары','Добавить товар','.inventory-modal input[name=name]','Новый товар из черновика'],
  ]) {
    const openEditor = "[...document.querySelectorAll('.workspace-panel:not([hidden]) button')].find(b=>b.textContent==="+JSON.stringify(title)+")"
    const selector = 'document.querySelector('+JSON.stringify(field)+')'
    async function openForm() {
      await evaluate("document.querySelector('.dock button[aria-label="+tab+"]').click()")
      await until("!!"+openEditor)
      await evaluate(openEditor+".click()")
      await until("!!"+selector)
    }
    await openForm()
    await evaluate(selector+".focus()")
    await cdp('Input.insertText',{text:value})
    exitFromWindows()
    await waitForExit()
    await restart()
    await openForm()
    await until(selector+"?.value === "+JSON.stringify(value))
    await evaluate(selector+".closest('[role=dialog]').querySelector('.close').click()")
  }
  console.log('E2E passed: stable supplier catalog and cart geometry, rapid quantity changes, scroll and search retention, orders, payments, stock, XLSX, calendar, statistics, themes, animations, CSP, and native close with draft recovery. A simulated write failure kept the application and input open.')
  if (stage22Output) {
    const { verifyStage22 } = await import('./verify-stage22.mjs')
    await verifyStage22({ cdp, evaluate, invoke, until, output: resolve(stage22Output) })
  }
} finally {
  socket?.close()
  app?.kill()
}
