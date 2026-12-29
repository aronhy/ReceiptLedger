const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const source = readFileSync(join(__dirname, '..', 'taptap.js'), 'utf8')
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

// 保留脚本内的业务函数，跳过依赖 iOS 的启动段。
const body = source.split(/\ntry\s*\{\s*await runLedger\(\)/)[0]
const opened = []
const ledger = new Function('UUID', 'Safari', body + `
  return { parseOCR, inputText, handleAction, DEFAULTS, makeLedgerWidget, dashboardHTML }
`)({ string: () => 'demo-id' }, { open: url => opened.push(url) })
const { parseOCR } = ledger

test('完整脚本可编译，首页与小组件都使用 taptap', () => {
  assert.doesNotThrow(() => new AsyncFunction(source))
  assert.match(ledger.makeLedgerWidget.toString(), /\.url\s*=\s*["']scriptable:\/\/\/run\/taptap["']/)
  assert.match(source, /w\.url\s*=\s*["']scriptable:\/\/\/run\/taptap["']/)
  assert.match(ledger.dashboardHTML({}), /<title>taptap<\/title>/)
})

test('扫当前账单只打开「taptap 相册」', async () => {
  await ledger.handleAction(null, null, { op: 'scan' })
  assert.deepEqual(opened, ['shortcuts://run-shortcut?name=' + encodeURIComponent('taptap 相册')])
})

const wechat = '微信支付\n小月咖啡\n支付成功\n−16.50\n支付时间：2026年12月28日 09:38:12\n交易单号：WX123456789012'

test('微信支付识别商户、负号、时间及单号', () => {
  assert.deepEqual(parseOCR(wechat), {
    txId: 'WX123456789012', type: 'expense', amount: 16.5, category: '餐饮',
    merchant: '小月咖啡', datetime: '2026-12-28T09:38:12', note: ''
  })
})

test('支付宝分栏截图按标签配对，退款计入收入', () => {
  const row = parseOCR('支付宝\n退款成功\n商家名称\n交易时间\n金额\n订单号\n云朵商店\n2026-12-28 09:38\n￥32.80\nAL123456789012')
  assert.equal(row.merchant, '云朵商店')
  assert.equal(row.datetime, '2026-12-28T09:38:00')
  assert.equal(row.txId, 'AL123456789012')
  assert.equal(row.type, 'income')
  assert.equal(row.amount, 32.8)
})

test('云闪付按符号识别收支，小票优先实付', () => {
  assert.equal(parseOCR('云闪付\n+520.00').type, 'income')
  assert.equal(parseOCR('云闪付\n退款成功\n-3.20').type, 'expense')
  const row = parseOCR('星点超市\n合计：￥20.00\n优惠：-2.50\n实付：￥17.50')
  assert.equal(row.amount, 17.5)
  assert.equal(row.merchant, '星点超市')
})

test('空参数和空白文本不产生金额或交易号', () => {
  assert.equal(ledger.inputText([null, '  ', { ocr: '' }]), '')
  const row = parseOCR('')
  assert.equal(row.amount, 0)
  assert.equal(row.txId, '')
})

test('同一交易重复确认时只写入一次', async () => {
  const data = { entries: [], settings: ledger.DEFAULTS }
  let writes = 0
  const store = { load: async () => ({ data, saveBook() { writes++ } }), clearInbox() {} }
  const value = parseOCR(wechat)
  const submit = () => ledger.handleAction(store, { data, pending: value }, { op: 'entry', ocr: true, value })
  await submit()
  assert.equal((await submit()).duplicate, '该账单已记过，自动跳过防重')
  assert.equal(data.entries.length, 1)
  assert.equal(writes, 1)
})
