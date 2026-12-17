import { jsPDF } from 'jspdf'
import fontUrl from '../../assets/Manrope-Regular.ttf?url'
import type { OrderSummary } from '../../db/orders'
import { ru } from '../../i18n/ru'
import { formatMoney } from '../../lib/money'
import { formatPhone } from '../../lib/phone'
import { displayPlate } from '../../lib/plate'

type PdfLine = { name: string; quantity: number; price: number }

export async function makeOrderPdf(order: OrderSummary, items: readonly PdfLine[]) {
  const font = await fetch(fontUrl)
  if (!font.ok) throw new Error('Manrope')
  const fontData = new Uint8Array(await font.arrayBuffer())
  const doc = new jsPDF({ compress: true, putOnlyUsedFonts: true })
  let binary = ''
  for (let offset = 0; offset < fontData.length; offset += 8192) {
    binary += String.fromCharCode(...fontData.subarray(offset, offset + 8192))
  }
  doc.addFileToVFS('Manrope.ttf', btoa(binary))
  doc.addFont('Manrope.ttf', 'Manrope', 'normal')
  doc.setFont('Manrope')
  doc.setTextColor(20)
  const copy = ru.orderStage22
  const title = ru.carsScreen.orderTitle(order.id)
  doc.setProperties({ title })
  const from = 16
  const to = 194
  const columns = [116, 153, to] as const
  let y = 22
  doc.setFontSize(21)
  doc.text(title, from, y)
  y += 12
  doc.setFontSize(10)
  const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium' }).format(new Date(order.receivedAt))
  for (const value of [
    copy.pdfDate + ' · ' + date,
    ru.newOrder.customer + ' · ' + order.name + ' · ' + formatPhone(order.phone),
    ru.newOrder.vehicle + ' · ' + [order.brand, order.model, order.generation, displayPlate(order.plate)].join(' '),
  ]) {
    const lines: string[] = doc.splitTextToSize(value, to - from)
    doc.text(lines, from, y)
    y += 5 * lines.length
  }
  y += 6
  function header() {
    doc.setFontSize(9)
    doc.setFillColor(247, 247, 247)
    doc.rect(from - 2, y - 5, to - from + 4, 8, 'F')
    doc.text(copy.pdfName, from, y)
    const labels = [copy.pdfQuantity, copy.pdfPrice, copy.pdfSum]
    labels.forEach((label, index) => {
      doc.text(label, columns[index], y, { align: 'right' })
    })
    y += 9
  }
  function nextPage() {
    doc.addPage()
    y = 22
    header()
  }
  header()
  let total = 0
  for (const item of items) {
    const sum = item.price * item.quantity
    if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(total + sum)) throw new Error('Order sum')
    total += sum
    const lines: string[] = doc.splitTextToSize(item.name, 76)
    const height = Math.max(8, lines.length * 4 + 3)
    if (y + height > 275) nextPage()
    doc.text(lines, from, y)
    doc.text(String(item.quantity), columns[0], y, { align: 'right' })
    doc.text(formatMoney(item.price), columns[1], y, { align: 'right' })
    doc.text(formatMoney(sum), columns[2], y, { align: 'right' })
    y += height
    doc.setDrawColor(230)
    doc.line(from, y - 4, to, y - 4)
  }
  const adjustment = order.legacyPriceAdjustment ?? 0
  if (adjustment !== 0) {
    if (y + 18 > 275) nextPage()
    doc.text(copy.legacyPriceAdjustment, from, y)
    doc.text(formatMoney(adjustment), to, y, { align: 'right' })
    y += 8
    total += adjustment
  }
  if (y + 10 > 275) nextPage()
  doc.setFontSize(14)
  doc.text(ru.newOrder.total + ' · ' + formatMoney(total), to, y + 6, { align: 'right' })
  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page)
    doc.setFontSize(9)
    doc.text(`${page} / ${pages}`, to, 285, { align: 'right' })
  }
  return new Uint8Array(doc.output('arraybuffer'))
}
