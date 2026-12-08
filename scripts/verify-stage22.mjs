import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyStage22({ cdp, evaluate, invoke, until, output }) {
  await mkdir(output, { recursive: true })
  const fields = { name: '', phone: '', brandId: '', modelId: '', generationId: '', plate: '' }
  const measurements = []
  await invoke('save_service', { draft: { name: 'Проверка услуги из каталога', category: '', defaultPrice: 999999900 } })
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await evaluate("document.querySelector('.dock button[aria-label=Авто]').click()")
  for (const [width, height] of [[1024, 640], [1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    for (const theme of ['light', 'dark']) {
      await evaluate(`document.documentElement.dataset.theme = '${theme}'`)
      let baseline
      for (const sample of [0, 1, 3, 5, 30, 'long']) {
        const long = sample === 'long'
        const items = Array.from({ length: long ? 1 : sample }, (_, index) => ({
          source: 'service',
          id: index + 1,
          name: long ? 'Комплексная многоэтапная восстановительная полировка кузова с защитным покрытием, очисткой колёсных дисков и подготовкой поверхности к нанесению состава' : 'Позиция ' + (index + 1),
          defaultPrice: long ? 999999900 : 10000,
          priceText: long ? '9999999' : '100',
          quantity: 1,
          completed: false,
        }))
        await invoke('store_order_draft', { key: 'draft:new-order:default', payload: JSON.stringify({ fields, items }) })
        await evaluate("document.querySelector('.dock .plus').click()")
        await until(`document.querySelector('.new-order-form') && document.querySelectorAll('.new-order-form .order-item').length === ${items.length}`)
        await until(`document.querySelector('.new-order-form .order-amount b')?.textContent.replace(/\\D/g,'') === '${long ? 9999999 : items.length * 100}'`)
        await until("document.querySelector('.new-order-modal').getAnimations().every(animation => animation.playState !== 'running')")
        const layout = await evaluate(`(() => {
          const modal = document.querySelector('.new-order-modal')
          const box = selector => {
            const { x, y, width, height } = (selector ? modal.querySelector(selector) : modal).getBoundingClientRect()
            return [x, y, width, height].map(value => Math.round(value * 100) / 100)
          }
          const list = modal.querySelector('.order-items')
          const amount = modal.querySelector('.order-amount b')
          return {
            boxes: [null, 'h2', '.order-details .field', '.order-totals', '.order-amount', 'button[type=submit]'].map(box),
            overflow: list.scrollHeight > list.clientHeight,
            amountFits: amount.scrollWidth <= amount.clientWidth,
            leftHeading: box('.order-details h3'),
            rightHeading: box('.order-checklist-header h3'),
            nameField: box('.order-details .field'),
            searchField: box('.order-choice-search .field'),
            lastNote: box('.order-details > .order-note:last-child'),
          }
        })()`)
        if (baseline) assert.deepEqual(layout.boxes, baseline, `${width}×${height} / ${theme} / ${sample}`)
        else baseline = layout.boxes
        assert.ok(layout.amountFits)
        if (sample === 3) assert.equal(layout.overflow, false, 'Three short positions should fit without scrolling')
        assert.equal(layout.leftHeading[1], layout.rightHeading[1])
        assert.deepEqual(layout.nameField.slice(1), layout.searchField.slice(1))
        const bottom = ([, y, , height]) => y + height
        assert.ok(Math.abs(bottom(layout.lastNote) - bottom(layout.boxes.at(-1))) <= 0.5,
          `${width}×${height} / ${theme} / ${sample}: notes and primary action must share a bottom edge`)
        if (sample === 30) assert.ok(layout.overflow)
        const image = await cdp('Page.captureScreenshot', { format: 'png' })
        await writeFile(join(output, `order-${width}x${height}-${theme}-${sample}.png`), Buffer.from(image.data, 'base64'))
        if (sample === 30 && width === 1024 && theme === 'dark') {
          await until("document.querySelector('.order-list-frame').dataset.overflowBottom === 'true'")
          await evaluate("document.querySelector('.order-choice-search input').focus()")
          await cdp('Input.insertText', { text: 'Проверка прокрутки' })
          await until("!![...document.querySelectorAll('.order-option')].find(x => x.textContent.includes('Проверка прокрутки'))")
          await evaluate("[...document.querySelectorAll('.order-option')].find(x => x.textContent.includes('Проверка прокрутки')).click()")
          await until("document.querySelector('.order-list-frame').dataset.overflowBottom === 'false' && document.querySelector('.order-list-frame').dataset.overflowTop === 'true' && !!document.querySelector('.order-item-rows [data-highlight=true]')")
        }
        measurements.push({ width, height, theme, sample, ...layout })
        await evaluate("document.querySelector('.new-order-modal .close').click()")
        await until("!document.querySelector('.new-order-form')")
      }
      await invoke('store_order_draft', { key: 'draft:new-order:default', payload: null })
      await evaluate("document.querySelector('.dock .plus').click()")
      await until("!!document.querySelector('.new-order-form') && document.querySelectorAll('.order-item').length === 0")
      await verifyLiveAddition(theme === 'light' ? 'Проверка услуги из каталога' : 'Проверка ручной позиции')
      if (width === 1024 && theme === 'light') {
        await verifyLiveAddition('Ручная позиция 2')
        await verifyLiveAddition('Ручная позиция 3')
        assert.ok(await evaluate(`(() => {
          const list = document.querySelector('.new-order-form .order-items')
          return list.querySelectorAll('.order-item').length === 3 && list.scrollHeight <= list.clientHeight
        })()`))
      }
      await evaluate("document.querySelector('.new-order-modal .close').click()")
      await until("!document.querySelector('.new-order-form')")
    }
  }
  await writeFile(join(output, 'layout.json'), JSON.stringify(measurements, null, 2))
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 640, deviceScaleFactor: 1, mobile: false })
  const select = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const button = (scope, label) => '[...document.querySelectorAll(' + JSON.stringify(scope + ' button') +
    ')].find(node => node.textContent.trim() === ' + JSON.stringify(label) + ')'
  async function click(expression) {
    await until(`!!(${expression})`)
    await evaluate(`(${expression}).click()`)
  }
  async function verifyLiveAddition(name) {
    const settled = "document.querySelector('.new-order-modal').getAnimations().every(animation => animation.playState !== 'running')"
    await until(settled)
    const snapshot = `(() => {
      const modal = document.querySelector('.new-order-modal')
      return [modal, ...modal.querySelectorAll('.order-totals, .order-amount, .order-footer-actions button:last-child')].map(node => {
        const {x, y, width, height} = node.getBoundingClientRect()
        return [x, y, width, height]
      })
    })()`
    const before = await evaluate(snapshot)
    await evaluate("document.querySelector('.order-choice-search input').focus()")
    await cdp('Input.insertText', { text: name })
    await until("!!document.querySelector('.order-option')")
    const { x, y } = await evaluate(`(() => {
      const {x, y, width, height} = document.querySelector('.order-option').getBoundingClientRect()
      return { x: x + width / 2, y: y + height / 2 }
    })()`)
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    assert.deepEqual(await evaluate(snapshot), before)
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    const after = await evaluate(`(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const samples = []
      for (let i = 0; i < 12; i++) {
        await frame()
        samples.push(${snapshot})
      }
      return samples
    })()`)
    await until(`[...document.querySelectorAll('.order-item')].some(item => item.getAttribute('aria-label') === ${JSON.stringify(name)})`)
    for (const sample of after) assert.deepEqual(sample, before)
  }
  async function fits(selector) {
    await until('!!' + select(selector))
    await until(`(${select(selector)}.closest('.modal')?.getAnimations() ?? []).every(animation => animation.playState !== 'running')`)
    assert.ok(await evaluate(`(() => {
      const {top, left, bottom, right} = ${select(selector)}.getBoundingClientRect()
      return top >= -1 && left >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1
    })()`), selector)
  }
  for (const [label, panel] of [
    ['Авто', '.cars-page'], ['Календарь', '.calendar-page'], ['Клиенты', '.clients-page'],
    ['Товары', '.inventory-page'], ['Настройки', '.settings-page'],
  ]) {
    await click(select(`.dock button[aria-label="${label}"]`))
    await fits(panel)
    if (label === 'Авто') {
      await click(select('.car-card'))
      await fits('.order-detail-modal .order-footer-actions button:first-child')
      await fits('.order-detail-modal .order-footer-actions button:last-child')
      await verifyLiveAddition('Проверка услуги из каталога')
      await click(select('.order-detail-modal .close'))
    } else if (label === 'Календарь') {
      for (const period of ['День', 'Неделя', 'Месяц']) await click(button('.calendar-page .seg', period))
      await click(button('.calendar-page .cars-header', 'Новая запись'))
      await fits('.calendar-editor button[type=submit]')
      await click(select('.calendar-editor-modal .close'))
    } else if (label === 'Клиенты') {
      await click(select('.client-row'))
      await fits('.client-card-modal .close')
      await click(select('.client-card-modal .close'))
      await click(button('.clients-page', 'Новый клиент'))
      await fits('.client-editor button[type=submit]')
      await click(select('.client-editor .close'))
    } else if (label === 'Товары') {
      await click(button('.inventory-page', 'Добавить товар'))
      await fits('.inventory-modal button[type=submit]')
      await click(select('.inventory-modal .close'))
      await click(button('.inventory-page', 'Корзина'))
      await fits('.supplier-cart-footer .supplier-cart-actions')
      await click(select('.supplier-cart .close'))
    } else {
      for (const section of ['Услуги и цены', 'Статистика', 'Резервная копия', 'О приложении', 'Внешний вид']) {
        await click(button('.settings-page nav', section))
        await fits('.settings-body')
        if (section === 'Услуги и цены') {
          await click(button('.settings-body', 'Добавить услугу'))
          await fits('.service-editor-modal button[type=submit]')
          assert.deepEqual(await evaluate("[...document.querySelectorAll('.service-editor-modal input')].map(field => field.name)"), ['name', 'price'])
          for (const [field, value] of [['name', 'Проверка формы услуги'], ['price', '123,45']]) {
            await evaluate(`document.querySelector('.service-editor-modal input[name=${field}]').focus()`)
            await cdp('Input.insertText', { text: value })
          }
          await click(select('.service-editor-modal button[type=submit]'))
          await until("!document.querySelector('.service-editor-modal')")
          assert.ok((await invoke('list_services')).some(service => service.name === 'Проверка формы услуги' && service.defaultPrice === 12345))
        }
      }
    }
    await until("!document.querySelector('[role=dialog]')")
  }
  const noteFields = {
    name: 'Проверка заметок', phone: '+7 (900) 002-27-22', plate: 'А 227 АА 77',
    brandId: 'lada', modelId: 'lada/2114', generationId: 'lada/2114/I-2001',
  }
  const noteItems = [{ source: 'custom', id: 1, name: 'Мойка', defaultPrice: null, quantity: 1, priceText: '100', completed: false }]
  const noteSelector = index => `.new-order-form .order-note:nth-of-type(${index})`
  await invoke('store_order_draft', { key: 'draft:new-order:default', payload: JSON.stringify({ fields: noteFields, items: noteItems }) })
  await click(select('.dock .plus'))
  await until("document.querySelectorAll('.order-note textarea:not(:disabled)').length === 3")
  await until("document.querySelector('.new-order-modal').getAnimations().every(animation => animation.playState !== 'running')")
  const fixedAreas = "[...document.querySelectorAll('.new-order-modal,.order-checklist-header,.order-totals')].map(node => node.getBoundingClientRect().toJSON())"
  const before = await evaluate(fixedAreas)
  const notes = ['Писать в мессенджер', 'Проверить зеркало', 'Заберут к 18:00']
  for (const [index, note] of notes.entries()) {
    const section = select(noteSelector(index + 1))
    await evaluate(`${section}.open = true; ${section}.querySelector('textarea').focus()`)
    if (index < 2) {
      assert.ok(await evaluate(`(() => {
        const editor = ${section}.querySelector('.order-note-compact').getBoundingClientRect()
        return editor.height < 40 && editor.width >= ${section}.clientWidth - 2
      })()`))
    }
    await cdp('Input.insertText', { text: note })
    await until(`${section}.querySelector('textarea').value === ${JSON.stringify(note)}`)
  }
  assert.deepEqual(await evaluate(fixedAreas), before)
  await click(select('.new-order-modal .close'))
  await until("!document.querySelector('.new-order-form')")
  await click(select('.dock .plus'))
  await until("document.querySelectorAll('.order-note textarea:not(:disabled)').length === 3")
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.order-note textarea')].map(field => field.value)"), notes)
  await evaluate("document.querySelectorAll('.order-note:has(.order-note-compact)').forEach(note => note.open = true)")
  for (const theme of ['light', 'dark']) {
    await evaluate(`document.documentElement.dataset.theme = '${theme}'`)
    await evaluate("document.querySelector('.new-order-form .field').getBoundingClientRect()")
    await until("document.querySelector('.new-order-modal').getAnimations({ subtree: true }).every(animation => animation.playState !== 'running')")
    const image = await cdp('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(output, `order-notes-${theme}.png`), Buffer.from(image.data, 'base64'))
  }
  await click(select('.new-order-form button[type=submit]'))
  await until("!document.querySelector('.new-order-form')")
  assert.equal((await invoke('find_client_by_phone', { phone: '+79000022722' })).notes, notes[0])
  assert.equal((await invoke('find_vehicle_by_plate', { plate: 'А227АА77' })).notes, notes[1])
  const newOrder = (await invoke('list_order_summaries')).find(order => order.plate === 'А227АА77')
  assert.equal(newOrder.note, notes[2])
  console.log('New order notes: independent scroll, draft restoration and persistence passed.')
  console.log(`Stage 22: ${measurements.length} viewport/theme/checklist cases passed.`)
  console.log('Stage 22: main sections and modal actions fit at 1024×640.')
}
