const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

// 只替换分页识别结果，不运行依赖 iOS 的启动段。查重、校验和保存均走脚本内的函数。
const source = readFileSync(join(__dirname, '..', 'taptap.js'), 'utf8')
const body = source.split(/\ntry\s*\{\s*await runLedger\(\)/)[0]
const load = new Function('UUID', 'parseFixture', body + `
  function parseBillPages(pages, now) { return parseFixture(pages, now) }
  return { decodeBillPages, prepareBatch, handleAction, DEFAULTS }
`)
const pages = Object.freeze(['第一屏原文\n第二行', '第二屏原文', '第三屏原文', '第四屏原文'])
const now = new Date(2026, 11, 28, 13, 0)
const txA = 'WX123456789012'
const txB = 'AL123456789012'

function row(changes = {}) {
  return {
    txId: '', type: 'expense', amount: 16.5, merchant: '示例咖啡', category: '餐饮',
    datetime: '2026-12-28T09:38:12', note: '', page: 1, warning: '', ...changes
  }
}

function entry(changes = {}) {
  const { page, warning, ...data } = row(changes)
  return { id: 'existing', ...data }
}

function setup(rows, existing = [], missed = 0) {
  let id = 0
  const ledger = load({ string: () => 'new-' + ++id }, (input, date) => {
    assert.deepEqual(input, pages)
    assert.equal(date.getTime(), now.getTime())
    return { rows: structuredClone(rows), missed }
  })
  // 每次读盘返回独立快照。确认前其他窗口可以写入，保存失败则原账本不变。
  const disk = { entries: structuredClone(existing), writes: 0, fail: false }
  const snapshot = () => structuredClone({ entries: disk.entries, settings: ledger.DEFAULTS })
  const store = {
    async load() {
      const data = snapshot()
      return {
        data,
        saveBook() {
          if (disk.fail) throw new Error('测试写入失败')
          disk.entries = structuredClone(data.entries)
          disk.writes++
        }
      }
    },
    async clearInbox() {}
  }
  const data = snapshot()
  const session = { data, batch: ledger.prepareBatch(pages, data, now) }
  const send = msg => ledger.handleAction(store, session, msg)
  function item(index, changes = {}) {
    const { merchant, type, amount, category, datetime, note } = rows[index]
    return { index, merchant, type, amount, category, datetime, note, ...changes }
  }
  return {
    session, disk, item, cancel: () => send({ op: 'cancelOCR' }),
    submit: (...value) => send({ op: 'importBatch', value })
  }
}

test('快捷指令须传完四屏，缺少首尾、屏数不对或传输过长均拒绝解析', () => {
  const { decodeBillPages } = load()
  const pack = items => 'TAP2_BEGIN\n' + items.join('\n--TAP2--\n') + '\nTAP2_END'
  const input = pack(pages)
  assert.deepEqual(decodeBillPages(input.replaceAll('\n', '\r\n')), pages)
  assert.throws(() => decodeBillPages(input.slice(1)))
  assert.throws(() => decodeBillPages(input.slice(0, -1)))
  assert.throws(() => decodeBillPages(pack(pages.slice(0, 3))))
  assert.throws(() => decodeBillPages(pack([...pages, '多出的一屏'])))
  assert.throws(() => decodeBillPages(pack(['超'.repeat(32000), ...pages.slice(1)])))
})

test('预览保留每屏原文和漏识别数，跨屏及账本内的同单号忽略大小写并锁定', () => {
  const { session: { batch } } = setup([
    row({ txId: txA }),
    row({ txId: txA.toLowerCase(), page: 2, amount: 99 }),
    row({ txId: txB.toLowerCase(), page: 2, merchant: '另一商户' })
  ], [entry({ txId: txB })], 2)
  assert.deepEqual(batch.pages, pages)
  assert.equal(batch.missed, 2)
  assert.deepEqual(batch.rows.map(r => [r.locked, r.selected]), [
    [false, true], [true, false], [true, false]
  ])
  for (const r of batch.rows.slice(1)) assert.match(r.duplicate, /\S/)
})

test('同店同分钟同价的两笔有不同单号时均可入账', async () => {
  const { session, item, submit, disk } = setup([row({ txId: txA }), row({ txId: txB, page: 2 })])
  assert.ok(session.batch.rows.every(r => r.selected && !r.duplicate))
  await submit(item(0), item(1))
  assert.deepEqual(new Set(disk.entries.map(e => e.txId)), new Set([txA, txB]))
  assert.equal(disk.writes, 1)
})

test('无单号时跨屏同分钟只默认勾选第一条，金额、商户、收支或分钟不同不误判', () => {
  const { session: { batch } } = setup([
    row(), row({ page: 2, datetime: '2026-12-28T09:38:59' }),
    row({ amount: 16.51 }), row({ merchant: '第二家店' }), row({ type: 'income' }),
    row({ datetime: '2026-12-28T09:39:00' }), row({ amount: 5, warning: '请核对日期' })
  ])
  assert.deepEqual(batch.rows.map(r => r.selected), [true, false, true, true, true, true, false])
  assert.ok(batch.rows.every(r => r.locked === false))
  assert.match(batch.rows[1].duplicate, /\S/)
  assert.equal(batch.rows[6].warning, '请核对日期')
})

test('账本里的无单号疑似重复允许核实后单独勾选', async () => {
  const { session, item, submit, disk } = setup([row()], [entry({ datetime: '2026-12-28T09:38:01' })])
  const [first] = session.batch.rows
  assert.equal(first.selected, false)
  assert.equal(first.locked, false)
  assert.match(first.duplicate, /\S/)
  await submit(item(0))
  assert.equal(disk.entries.length, 2)
  assert.equal(disk.writes, 1)
})

test('只写所选记录，保留核对后的值，一次保存且浏览器不能改写或伪造单号', async () => {
  const { session, item, submit, disk } = setup([
    row({ txId: txA }), row({ amount: 7 }), row({ amount: 32, page: 2 })
  ])
  const edit = { merchant: '修改后店名', type: 'income', amount: 15.25, category: '收入',
    datetime: '2026-12-26T11:25:42', note: '修改后备注' }
  await submit(item(0, { ...edit, txId: txB }), item(2, { txId: txA }))
  assert.equal(disk.writes, 1)
  assert.equal(disk.entries.length, 2)
  const saved = disk.entries.find(e => e.txId === txA)
  const other = disk.entries.find(e => e.txId === '')
  assert.ok(saved?.id && other?.id && saved.id !== other.id)
  assert.deepEqual(saved, { id: saved.id, txId: txA, ...edit })
  assert.equal(other.amount, 32)
  assert.deepEqual(session.data.entries, disk.entries)
  await assert.rejects(submit(item(1)))
  assert.equal(disk.writes, 1)
})

test('取消后原批次失效，旧页面重放无法入账', async () => {
  const { item, submit, cancel, disk } = setup([row()])
  const pending = item(0)
  await cancel()
  await assert.rejects(submit(pending))
  assert.deepEqual(disk.entries, [])
  assert.equal(disk.writes, 0)
})

test('写入失败不消费核对会话，使用原提交内容重试不会写入两份', async () => {
  const { item, submit, disk } = setup([row(), row({ amount: 8 })])
  const values = [item(0), item(1)]
  disk.fail = true
  await assert.rejects(submit(...values), /测试写入失败/)
  assert.deepEqual(disk.entries, [])
  disk.fail = false
  await submit(...values)
  assert.equal(disk.writes, 1)
  assert.equal(disk.entries.length, 2)
})

test('空选择、越界、重复下标及无效金额均拒绝整批，不留下部分账目', async () => {
  const { item, submit, disk } = setup([row(), row({ amount: 8 })])
  await assert.rejects(submit())
  for (const index of [-1, 2, 0.5, 0, '1', true, null]) {
    await assert.rejects(submit(item(0), item(1, { index })), 'index=' + index)
  }
  await assert.rejects(submit(item(0), item(1, { amount: 0 })))
  await assert.rejects(submit(item(0), item(1, { datetime: '2026-02-29T12:34:56' })))
  assert.deepEqual(disk.entries, [])
  assert.equal(disk.writes, 0)
  await submit(item(1))
  assert.equal(disk.entries.length, 1)
})

test('不能绕过锁定导入跨屏重复行，即使更改单号或商户也不行', async () => {
  const { item, submit, disk } = setup([row({ txId: txA }), row({ txId: txA.toLowerCase(), page: 2 })])
  await assert.rejects(submit(item(1, { txId: txB, merchant: '修改商户' })))
  assert.equal(disk.writes, 0)
  await submit(item(0))
  assert.equal(disk.entries.length, 1)
})

test('核对后其他窗口新增同单号时，整批拒绝并保留另一窗口的账目', async () => {
  const { item, submit, disk } = setup([row({ txId: txA }), row({ txId: txB, amount: 20 })])
  const concurrent = entry({ txId: txB.toLowerCase(), amount: 20 })
  disk.entries.push(concurrent)
  await assert.rejects(submit(item(0), item(1)))
  assert.equal(disk.writes, 0)
  assert.deepEqual(disk.entries, [concurrent])
})

test('核对后才出现的同分钟无单号疑似重复不能直接写入', async () => {
  const { item, submit, disk } = setup([row({ amount: 5 }), row()])
  const concurrent = entry({ datetime: '2026-12-28T09:38:47' })
  disk.entries.push(concurrent)
  await assert.rejects(submit(item(0), item(1)))
  assert.equal(disk.writes, 0)
  assert.deepEqual(disk.entries, [concurrent])
})

test('其他窗口新增的不相干账目应保留，当前批次仍可一次写入', async () => {
  const { item, submit, disk } = setup([row({ txId: txA }), row({ amount: 8 })])
  const concurrent = entry({ txId: txB, merchant: '第二家店', amount: 35 })
  disk.entries.push(concurrent)
  await submit(item(0), item(1))
  assert.equal(disk.writes, 1)
  assert.equal(disk.entries.length, 3)
  assert.deepEqual(disk.entries.find(e => e.id === concurrent.id), concurrent)
})

test('列表中的订单后缀不妨碍与单笔详情比对，原始商户名保持不变', () => {
  const {session} = setup([row({merchant:'示例咖啡订单'})], [entry()])
  const record=session.batch.rows[0]
  assert.ok(!record.locked && record.duplicate && !record.selected)
  assert.equal(record.merchant, '示例咖啡订单')
})

test('四屏中文和标点完整往返，兼容保留转义和换行的 Base64 参数', () => {
  const mockData = { fromBase64String: text => ({toRawString: () => Buffer.from(text, 'base64').toString('utf8')}) }
  const {batchPayload, decodeBillPages} = new Function('Data',body+'\nreturn {batchPayload,decodeBillPages}')(mockData)
  const screens = pages.map(p => p+' 🎁 A+B & ?= % / # \n-8.20')
  const packed = 'TAP2_BEGIN\n' + screens.join('\n--TAP2--\n') + '\nTAP2_END'
  const encoded = Buffer.from(packed).toString('base64')
  for (const batch64 of [encoded, encodeURIComponent(encoded), encoded.replace(/.{16}/g,'$&\r\n'), encoded.replaceAll('+',' ')]) {
    assert.deepEqual(decodeBillPages(batchPayload({batch64})), screens)
  }
  assert.equal(batchPayload({ocr:'单笔'}), undefined)
  assert.throws(()=>decodeBillPages(batchPayload({batch64:encoded.slice(0,-10)})))
  for (const batch64 of ['','a=b','%0','bad!']) assert.throws(()=>batchPayload({batch64}))
})

test('URL 丢失结尾等号时恢复标准填充，实际丢失正文时仍拒绝入账', () => {
  const Data = {fromBase64String: s => s.length%4 ? null : {toRawString:()=>Buffer.from(s,'base64').toString('utf8')}}
  const {batchPayload,decodeBillPages} = new Function('Data',body+'\nreturn {batchPayload,decodeBillPages}')(Data)
  for (const tail of ['', 'x', 'xx']) {
    const parts=[...pages.slice(0,3),pages[3]+tail]
    const text='TAP2_BEGIN\n'+parts.join('\n--TAP2--\n')+'\nTAP2_END'
    const batch64=Buffer.from(text).toString('base64').replace(/=+$/,'')
    assert.deepEqual(decodeBillPages(batchPayload({batch64})),parts)
    assert.throws(()=>decodeBillPages(batchPayload({batch64:batch64.slice(0,-3)})))
  }
})
