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
  await invoke('transition_batch',{id,next:'received'})
  await assert.rejects(invoke('transition_batch',{id,next:'received'}))
  const stock=await invoke('list_products')
  assert.equal(stock.find(p=>p.name===item.name).stock,2)
  assert.equal((await invoke('list_batches')).find(b=>b.id===id).paid,item.cost)
  const order=await invoke('create_order',{input:{name:'Тестовый клиент',phone:'+79000001010',generationId:'lada/2114/I-2001',plate:'А111АА77',
    items:[{source:'custom',id:-1,name:'Тестовая работа',quantity:1,price:10000,completed:false}]}})
  await invoke('record_payment',{kind:'customer',id:order,amount:3000,method:'card'})
  await invoke('record_payment',{kind:'customer',id:order,amount:7000,method:'cash'})
  const rows=await invoke('payment_statistics',{start:'2000-01-01',end:'2099-01-01'})
  assert.equal(rows.filter(p=>p.method!=='supplier').reduce((a,p)=>a+p.amount,0),10000)
  assert.equal(rows.filter(p=>p.method==='supplier').reduce((a,p)=>a+p.amount,0),item.cost)
  await invoke('create_order',{input:{name:'Тестовый клиент',phone:'+79000001010',generationId:'lada/2114/I-2001',plate:'А111АА77',
    items:Array.from({length:50},(_,i)=>({source:'custom',id:-i-1,name:'Работа '+(i+1),quantity:1,price:100,completed:false}))}})
  async function until(js) {
    for(let i=0;i<70;i++){
      if(await evaluate(js))return
      await wait(150)
    }
    throw Error('UI not ready: '+js+' / '+await evaluate('document.body.innerText.slice(0,350)'))
  }
  await until("!!document.querySelector('#user-name')")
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
  await evaluate("document.querySelector('.payment-form > button').click()")
  await until("document.querySelector('.payment-entries')?.textContent.includes('Наличными')")
  const savedPayment=(await invoke('list_payments',{kind:'customer',id:order+1}))[0]
  assert.deepEqual([savedPayment.method,savedPayment.amount],['cash',1230])
  await evaluate("document.querySelector('.order-totals button').click()")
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
  await invoke('adjust_supplier_cart',{productId:item.id,delta:1})
  await evaluate("document.querySelector('.dock button[aria-label=Товары]').click()")
  await until("!!document.querySelector('.supplier-cart-trigger')")
  await evaluate("document.querySelector('.supplier-cart-trigger').click()")
  await until("document.querySelector('.supplier-cart .supplier-table')?.textContent.includes('Что нужно заказать по заказам')")
  assert.equal(await evaluate("document.querySelector('.supplier-cart .supplier-cart-quantity span').textContent"),'3')
  await evaluate("document.querySelector('.supplier-cart .supplier-cart-quantity button:nth-of-type(2)').click()")
  await until("document.querySelector('.supplier-cart .supplier-cart-quantity span')?.textContent==='4'")
  await captureThemes('cart')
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
  await evaluate("document.querySelector('.payment-panel').open=true")
  await until("!!document.querySelector('.payment-form input')")
  await evaluate("document.querySelector('.payment-form input').focus()")
  await cdp('Input.insertText',{text:'10'})
  const failureDb = new DatabaseSync(join(root,'db','detailingmax.sqlite3'))
  try {
    failureDb.exec("CREATE TRIGGER qa_block_close_draft BEFORE INSERT ON settings WHEN new.key LIKE 'draft:close:v1:order:%' BEGIN SELECT RAISE(FAIL,'qa blocked draft'); END")
    exitFromWindows()
    await until("!document.querySelector('.app-close-modal') && !!document.querySelector('.toast button')")
    assert.equal(await evaluate("document.querySelector('.order-meta textarea').value"),'Несохранённая заметка')
    failureDb.exec('DROP TRIGGER qa_block_close_draft')
  } finally { failureDb.close() }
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
  console.log('E2E passed: orders, payments, supplier cart, stock, XLSX, calendar, statistics, themes, animations, CSP, and native close with order, payment, calendar, client and stock draft recovery. A simulated write failure kept the application and input open.')
} finally {
  socket?.close()
  app?.kill()
}
