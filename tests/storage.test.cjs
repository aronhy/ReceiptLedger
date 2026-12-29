const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const source = readFileSync(join(__dirname, '..', 'taptap.js'), 'utf8')
const body = source.split(/\ntry\s*\{\s*await runLedger\(\)/)[0]
const load = new Function('UUID', 'FileManager', body + '\nreturn { openStorage, handleAction, BOOK, PREFS, INBOX }')

test('更名后沿用原账本、配置和收件箱', () => {
  const { BOOK, PREFS, INBOX } = load()
  assert.deepEqual([BOOK, PREFS, INBOX], [
    'receipt_ledger_v1.json', 'receipt_ledger_settings_v1.json', 'receipt_inbox.txt'
  ])
})

// 只截断账本的前几次写入，备份和配置照常保存。
async function simulate(truncations) {
  const files = new Map()
  const fm = {
    documentsDirectory: () => 'memory', joinPath: (_, name) => name,
    fileExists: key => files.has(key), isFileDownloaded: () => true,
    remove: key => files.delete(key), readString: key => files.get(key),
    writeString(key, text) {
      if (key === BOOK && truncations > 0) {
        truncations--
        text = text.slice(0, -1)
      }
      files.set(key, text)
    }
  }
  const { openStorage, handleAction, BOOK } = load({ string: () => 'demo' }, { iCloud: () => fm })
  const store = openStorage()
  const value = { category: '其他', merchant: '示例店', amount: 1, datetime: '2026-01-01T00:00', type: 'expense' }
  const original = JSON.stringify([{ ...value, id: 'earlier' }])
  files.set(BOOK, original)
  const { data } = await store.load(true)
  const session = { data, pending: { txId: 'WX123456789012' } }
  const save = () => handleAction(store, session, { op: 'entry', ocr: true, value })
  return { save, files, BOOK, original }
}

test('账本写入截断后还原原文并清理临时文件', async () => {
  const { save, files, BOOK, original } = await simulate(1)
  await assert.rejects(save, /文件写入校验失败/)
  assert.equal(files.get(BOOK), original)
  assert.equal([...files.keys()].some(name => name.endsWith('.tmp')), false)
})

test('还原也失败时保留完整备份，并在错误中提示备份文件名', async () => {
  const { save, files, original } = await simulate(2)
  await assert.rejects(save, error => {
    const backup = [...files.keys()].find(name => name.endsWith('.tmp'))
    assert.equal(files.get(backup), original)
    assert.ok(error.message.includes(backup), error.message)
    return true
  })
})
