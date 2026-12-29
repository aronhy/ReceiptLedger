// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-green; icon-glyph: wallet;

/*
 * taptap.js  ·  2.0  ·  iPhone / Scriptable
 * 1. 在 Scriptable 新建名为 taptap 的脚本，粘贴本文件，运行一次。
 * 2. 添加快捷指令「taptap」。打开「设置」→「辅助功能」→「触控」，
 *    选「轻点背面」→「轻点两下」→「taptap」。
 * 3. 打开单笔账单详情，轻点两下背面，选「记当前账单」，核对后点「确认入账」。
 *    在账单列表选「连续记账」，等 2 秒，每次震动后向上滑一屏，共滑三次。
 *    想跳过菜单，可改绑「taptap 直记」，轻点两下直接截屏，仍需确认入账。
 * 4. 要记旧截图或小票，添加「taptap 相册」，在账本点「＋」→「扫当前账单」。
 * 5. 添加 Scriptable 桌面小组件，选择 taptap 并允许脚本设置点击动作。
 *
 * 也可通过快捷指令直接传入识别文字，或将文字 URL 编码后传给
 * scriptable:///run/taptap?ocr=...，或覆盖写入 Scriptable/receipt_inbox.txt 后运行。
 *
 * 金额以元存储、以分统计。固定支出仅跟踪计划，不自动生成交易。
 * OCR 原文仅用于核对，不写入账本。使用 iCloud 时文件可随系统同步。
 */

const BOOK = 'receipt_ledger_v1.json'
const PREFS = 'receipt_ledger_settings_v1.json'
const INBOX = 'receipt_inbox.txt'
const CATEGORIES = ['餐饮','购物','交通','居家','娱乐','医疗','收入','其他']
const DUPLICATE = '该账单已记过，自动跳过防重'
const SCAN_URL = 'shortcuts://run-shortcut?name=' + encodeURIComponent('taptap 相册')
const DEFAULTS = { monthlyBudget: 5000, categories: CATEGORIES, plans: [] }

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function openStorage() {
  let fm, root, cloud = true
  try {
    fm = FileManager.iCloud()
    root = fm.documentsDirectory()
    check(root, 'iCloud 未启用')
  } catch (_) {
    cloud = false
    fm = FileManager.local()
    root = fm.documentsDirectory()
  }
  const path = name => fm.joinPath(root, name)
  async function read(name, initial) {
    const file = path(name)
    if (!fm.fileExists(file)) {
      check(initial !== undefined, name + ' 已被移走，请重新打开账本')
      fm.writeString(file, initial)
    } else if (cloud && !fm.isFileDownloaded(file)) {
      await fm.downloadFileFromiCloud(file)
    }
    const raw = fm.readString(file)
    check(typeof raw === 'string', '无法读取 ' + name + '，请检查存储空间和同步状态')
    return raw
  }
  function replace(name, raw, original) {
    const file = path(name)
    const tmp = path('.' + name + '.' + UUID.string() + '.tmp')
    let keepBackup = false
    try {
      // 部分 iOS 版本不允许 move 覆盖云盘同名文件。先验证备份，再原位写入。
      fm.writeString(tmp, original)
      check(fm.readString(tmp) === original, '备份写入不完整，未替换原文件')
      check(fm.fileExists(file) && fm.readString(file) === original, '内容已变动，请刷新后重试')
      try {
        fm.writeString(file, raw)
        check(fm.readString(file) === raw, '文件写入校验失败')
      } catch (error) {
        try {
          const current = fm.fileExists(file) ? fm.readString(file) : null
          if (current === raw) return
          if (current !== original) {
            check(current === null || raw.startsWith(current), '文件已被其他设备更新')
            fm.writeString(file, original)
            check(fm.readString(file) === original, '无法还原')
          }
        } catch (_) {
          keepBackup = true
          throw new Error('写入失败。已保留备份 ' + tmp.slice(tmp.lastIndexOf('/') + 1))
        }
        throw error
      }
    } finally {
      try { if (!keepBackup && fm.fileExists(tmp)) fm.remove(tmp) } catch (_) {}
    }
  }
  async function load(create = false) {
    const book = await read(BOOK, create ? '[]' : undefined)
    const prefs = await read(PREFS, create ? JSON.stringify(DEFAULTS) : undefined)
    function parse(raw, file) {
      try { return JSON.parse(raw.replace(/^\uFEFF/, '')) }
      catch (_) { throw new Error(file + ' 格式错误。已保留原文件，请检查 JSON。') }
    }
    const entries = parse(book, BOOK)
    const configData = parse(prefs, PREFS)
    check(Array.isArray(entries) && entries.every(x => x && typeof x.id === 'string' &&
      typeof x.datetime === 'string' && /^(expense|income)$/.test(x.type) &&
      Number.isFinite(x.amount) && x.amount > 0) &&
      new Set(entries.map(x => x.id)).size === entries.length, '账本格式异常，原文件已保留')
    check(configData && typeof configData === 'object' && !Array.isArray(configData), '设置文件格式错误')
    const settings = Object.assign({}, DEFAULTS, { plans: [] }, configData)
    check(Number.isFinite(settings.monthlyBudget) && settings.monthlyBudget >= 0 &&
      Array.isArray(settings.categories) && settings.categories.length > 0 &&
      settings.categories.every(s => typeof s === 'string' && s.length) &&
      Array.isArray(settings.plans) && settings.plans.every(p => p && p.id && p.name &&
        Number.isFinite(p.amount) && p.amount > 0 && (p.kind === 'monthly' ||
        (p.kind === 'installment' && Number.isInteger(p.total) && Number.isInteger(p.paid) &&
        p.total > 0 && p.paid >= 0 && p.paid <= p.total))), '设置文件数据异常，原文件已保留')
    return {
      data: { entries, settings, cloud },
      saveBook() { replace(BOOK, JSON.stringify(entries), book) },
      savePrefs() { replace(PREFS, JSON.stringify(settings), prefs) }
    }
  }
  async function clearInbox(original) {
    if (original && (await read(INBOX)) === original) replace(INBOX, '', original)
  }
  return { read, load, clearInbox }
}

function inputText(value) {
  if (Array.isArray(value)) return value.map(inputText).filter(Boolean).join('\n')
  if (value && typeof value === 'object') return inputText(value.ocr || value.text || value.Text)
  return typeof value === 'string' ? value.trim() : ''
}

function moneyValue(value, allowZero = false) {
  const s = String(value).trim().replace(/，/g, ',')
  check(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s), '请填写正确的金额，最多两位小数')
  const cents = Math.round(Number(s.replace(/,/g, '')) * 100)
  check(Number.isSafeInteger(cents) && cents <= 999999999999 && (allowZero || cents > 0),
    '金额超出范围或为零')
  return cents / 100
}

function cleanDate(value) {
  const match = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?$/.exec(String(value))
  check(match, '请选择交易时间')
  const [y,m,d,h,i,s] = match.slice(1).map(v => Number(v || 0))
  check(y >= 1000 && m >= 1 && m <= 12 && d > 0 && d <= new Date(y,m,0).getDate() &&
    h < 24 && i < 60 && s < 60, '日期或时间无效')
  return value.replace(' ', 'T') + (match[6] ? '' : ':00')
}

function duplicateOf(entries, txId, exceptId) {
  const key = String(txId || '').trim().toUpperCase()
  return key && entries.find(e => e.id !== exceptId && String(e.txId || '').trim().toUpperCase() === key)
}

// iPhone 镜像有时把锁屏和当前窗口一起交给取字动作。锁屏通知不参与解析，也不显示在核对页。
function billScreen(raw) {
  const lines = raw.trim().split('\n')
  const lock = lines.findIndex(line =>
    /iPhone\s*(?:使用中|正在使用|in use)|正在从.*使用此\s*iPhone|iPhone\s*镜像中/i.test(line))
  if (lock < 0) return raw.trim()
  // 镜像状态栏可能把信号图标读成紧邻时间的数字。优先定位账单列表的导航栏。
  const heading = lines.findIndex((line,i)=> i > lock && /^(?:[^\u4e00-\u9fff]{0,3}搜索|全部)$/.test(line.trim()) &&
    lines.slice(i+1,i+6).some(v=>/^(?:服务中|待评价|筛选)/.test(v.trim())))
  if (heading >= 0) return lines.slice(heading).join('\n').trim()
  const start = lines.findIndex((line, i) => i > lock &&
    /^\s*\d{1,2}[:：]\d{2}[^\d\u4e00-\u9fff]{0,8}$/.test(line))
  // 无法分离出前台内容时，舍弃这一屏，避免通知金额混入账单。
  return start < 0 ? '' : lines.slice(start+1).join('\n').trim()
}

// 连续截屏只在本轮核对期间使用。首尾和页数均完整，才交给列表解析器。
function decodeBillPages(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim()
  check(text.startsWith('TAP2_BEGIN\n') && text.endsWith('\nTAP2_END'),
    '没收到完整的 4 屏账单，请返回列表重新运行「连续记账」')
  const pages = text.slice('TAP2_BEGIN\n'.length, -'\nTAP2_END'.length).split('\n--TAP2--\n')
  check(pages.length === 4 && text.length <= 32000, '这次截屏内容不完整或过长，请重新试一次')
  return pages.map(billScreen)
}

function batchPayload(query) {
  if (query.batch64 == null) return query.batch
  let encoded = String(query.batch64)
  // 部分系统版本的 URL 参数会保留一层百分号转义。
  if (encoded.includes('%')) {
    try { encoded = decodeURIComponent(encoded) }
    catch (_) { throw new Error('收到的文字不完整，请重新扫描') }
  }
  encoded = encoded.replace(/ /g,'+').replace(/[\r\n]/g,'')
  check(encoded.length <= 160000 && /^[a-zA-Z0-9+/]+={0,2}$/.test(encoded), '收到的文字不完整，请重新扫描')
  // URL 解析可能吃掉查询值末尾的等号。只补编码填充，正文仍须通过四屏首尾校验。
  const bare = encoded.replace(/=+$/,'')
  check(bare.length%4 !== 1, '收到的文字不完整，请重新扫描')
  const bytes = Data.fromBase64String(bare + '='.repeat((4-bare.length%4)%4))
  check(bytes, '账单文字解码失败，请重新扫描')
  return bytes.toRawString()
}

function billMinute(item) {
  // 详情页常显示商户名，列表可能在同一名字后多出“订单”二字。仅用于提示，不改原文。
  const merchant = String(item.merchant || '').normalize('NFKC')
    .replace(/\s/g,'').toLowerCase().replace(/^(.{2,})订单$/, '$1')
  return [String(item.datetime).slice(0,16).replace(' ','T'), item.type, merchant].join('|')
}

function billKey(item) {
  return billMinute(item) + '|' + Math.round(item.amount * 100)
}

function billId(item) {
  return String(item.txId || '').trim().toUpperCase()
}

// 有不同单号的两笔即使同店同价也能区分。缺少单号时只提示，用户仍可手动勾选。
function billIndex(entries) {
  const ids = new Set(), seen = new Set(), uncertain = new Set()
  function add(item) {
    const id = billId(item), key = billKey(item)
    if (id) ids.add(id)
    else uncertain.add(key)
    seen.add(key)
  }
  entries.forEach(add)
  return { add, exact: row => !!billId(row) && ids.has(billId(row)),
    possible: row => (billId(row) ? uncertain : seen).has(billKey(row)) }
}

function prepareBatch(pages, data, now = new Date()) {
  const { rows, missed } = parseBillPages(pages, now)
  const book = billIndex(data.entries), previous = billIndex([])
  const sameMinute = new Map()
  for (const row of rows) {
    const key = billMinute(row)
    const neighbor = sameMinute.get(key)
    const conflict = neighbor && neighbor.page !== row.page && neighbor.amount !== row.amount &&
      (!billId(row) || !billId(neighbor))
    row.locked = book.exact(row) || previous.exact(row)
    row.duplicate = book.exact(row) ? '这个单号已入账' :
      previous.exact(row) ? '与前面的单号相同' :
      book.possible(row) ? '账本里可能已有这笔' :
      previous.possible(row) ? '与前面的记录相似' :
      conflict ? '同一时间的两屏金额不同，请单独核对' : ''
    if (conflict && !neighbor.locked) {
      neighbor.selected = false
      neighbor.duplicate = neighbor.duplicate || '另一屏的金额不同，请单独核对'
    }
    if (!neighbor) sameMinute.set(key,row)
    if (!data.settings.categories.includes(row.category)) {
      row.category = data.settings.categories[0]
      row.warning = '请核对分类'
    }
    row.selected = !row.duplicate && !row.warning
    previous.add(row)
  }
  return { pages, rows, missed }
}

function validatedEntry(v, txId, settings, id) {
  check(['income','expense'].includes(v.type), '请选择收支类型')
  check(settings.categories.includes(v.category), '请选择分类')
  const merchant = String(v.merchant || '').trim()
  check(merchant, '请填写商户或对方名称')
  return { id: id || UUID.string(), txId, type: v.type, amount: moneyValue(v.amount),
    category: v.category, merchant, datetime: cleanDate(v.datetime), note: String(v.note || '').trim() }
}

function saveBatch(db, session, selection) {
  const { entries, settings } = db.data
  const batch = session.batch
  check(batch && Array.isArray(selection) && selection.length && selection.length <= batch.rows.length,
    '请先勾选要记的账单，已结束的核对不能重复提交')
  const before = new Map(session.data.entries.map(e => [e.id,e]))
  const changed = billIndex(entries.filter(e => {
    const prev = before.get(e.id)
    return !prev || billKey(prev) !== billKey(e) || billId(prev) !== billId(e)
  }))
  const current = billIndex(entries)
  const picked = new Set()
  const additions = selection.map(v => {
    const i = v && v.index
    check(Number.isInteger(i) && i >= 0 && i < batch.rows.length && !picked.has(i), '账单选择有误，请重新勾选')
    picked.add(i)
    const row = batch.rows[i]
    check(!row.locked, '已记过的交易单号不能重复入账')
    const entry = validatedEntry(v, row.txId || '', settings)
    check(!current.exact(entry) && !changed.possible(entry),
      '第 ' + (i+1) + ' 笔可能刚在其他窗口入账，请取消勾选或重新扫描')
    current.add(entry)
    return entry
  })
  entries.unshift(...additions)
  try { db.saveBook() }
  catch (error) { entries.splice(0, additions.length); throw error }
  return additions.length
}

function unchanged(current, previous, id) {
  const item = current.find(x => x.id === id)
  const before = previous.find(x => x.id === id)
  check(item && before && JSON.stringify(item) === JSON.stringify(before),
    '这条记录已变动，请关闭弹窗并刷新后重试')
  return item
}

// 只接收明确的操作。每次写入都重新读盘，避免旧看板整份覆盖另一窗口的新账。
async function handleAction(store, session, msg) {
  const op = msg.op
  if (op === 'scan') {
    Safari.open(SCAN_URL)
    return {}
  }
  const db = await store.load()
  const { entries, settings } = db.data
  const plans = settings.plans
  const old = session.data
  const result = { data: db.data }
  const v = msg.value || {}
  let done = false
  switch (op) {
    case 'refresh': break
    case 'cancelOCR':
      done = true
      result.toast = '已取消，未入账'
      break
    case 'importBatch':
      result.toast = '已入账 ' + saveBatch(db, session, v) + ' 笔'
      done = true
      break
    case 'entry': {
      const edit = v.id ? unchanged(entries, old.entries, v.id) : null
      check(!msg.ocr || (session.pending && !edit), '本次核对已结束')
      const txId = edit ? (edit.txId || '') : (msg.ocr ? session.pending.txId : '')
      if (duplicateOf(entries, txId, v.id)) {
        result.duplicate = DUPLICATE
        done = !!msg.ocr
        break
      }
      const entry = validatedEntry(v, txId, settings, edit && edit.id)
      if (edit) Object.assign(edit, entry)
      else entries.unshift(entry)
      try { db.saveBook() }
      catch (error) {
        if (!msg.ocr || !txId) throw error
        // 查重时若连账本也无法重读，保留原始写入错误和备份文件名。
        let latest
        try { latest = (await store.load()).data } catch (_) { throw error }
        if (!duplicateOf(latest.entries, txId)) throw error
        result.data = latest
        result.duplicate = DUPLICATE
        done = true
        break
      }
      done = !!msg.ocr
      result.toast = edit ? '已保存修改' :
        '已入账 · ' + (entry.type === 'income' ? '收入' : '支出') + ' ¥' + entry.amount.toFixed(2)
      break
    }
    case 'delete': {
      const ids = new Set(msg.ids)
      check(ids.size > 0, '请先选择账单')
      const before = new Map(old.entries.map(x => [x.id, x]))
      const remaining = entries.filter(x => !ids.has(x.id))
      check(entries.length - remaining.length === ids.size &&
        entries.every(x => !ids.has(x.id) || JSON.stringify(before.get(x.id)) === JSON.stringify(x)),
        '选中的账单已变动，请重新刷新')
      for (let i = entries.length - 1; i >= 0; i--) if (ids.has(entries[i].id)) entries.splice(i, 1)
      db.saveBook()
      result.toast = '已删除 ' + ids.size + ' 笔账单'
      break
    }
    case 'budget':
      check(old.settings.monthlyBudget === settings.monthlyBudget, '预算已变动，请刷新')
      settings.monthlyBudget = moneyValue(msg.value, true)
      db.savePrefs()
      result.toast = '月预算已更新'
      break
    case 'plan':
    case 'removePlan': {
      const edit = v.id ? unchanged(plans, old.settings.plans, v.id) : null
      if (op === 'removePlan') {
        check(edit, '找不到计划')
        plans.splice(plans.indexOf(edit), 1)
        result.toast = '已移除计划'
      } else {
        const name = String(v.name || '').trim()
        check(name && ['monthly','installment'].includes(v.kind), '请填写计划名称并选择类型')
        const item = { id: edit ? edit.id : UUID.string(), name, kind: v.kind, amount: moneyValue(v.amount) }
        if (v.kind === 'installment') {
          item.total = Number(v.total)
          item.paid = Number(v.paid)
          check(Number.isInteger(item.total) && item.total >= 1 && item.total <= 1200 &&
            Number.isInteger(item.paid) && item.paid >= 0 && item.paid <= item.total,
            '总期数应为 1 至 1200，已还期数不能超过总期数')
        }
        if (edit) plans[plans.indexOf(edit)] = item
        else plans.push(item)
        result.toast = '已保存固定支出计划'
      }
      db.savePrefs()
      break
    }
    default: throw new Error('无法识别的操作')
  }
  if (done) {
    session.pending = null
    session.batch = null
    try { await store.clearInbox(session.inbox) }
    catch (_) { result.toast = (result.toast ? result.toast + '，' : '') + '收件箱未能清空，请检查文件' }
    session.inbox = ''
  }
  session.data = result.data
  return result
}

// 内联脚本中的账单文字不能闭合 script 标签。
function safeJSON(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')
}

async function showDashboard(store, data) {
  const query = Object.assign({}, typeof URLScheme !== 'undefined' ? URLScheme.allParameters() : {}, args.queryParameters || {})
  const payload = batchPayload(query)
  const batch = payload == null ? null : prepareBatch(decodeBillPages(payload), data)
  const direct = batch ? '' : inputText(args.shortcutParameter) || inputText(query.ocr)
  // 同一段文字有时会被快捷指令同时写入文件和参数。只清理本次实际处理的文本。
  let inbox = ''
  try {
    const saved = batch ? '' : await store.read(INBOX, '')
    if (!direct || saved.trim() === direct) inbox = saved
  } catch (error) {
    if (!direct) throw error
  }
  const text = direct || inbox.trim()
  const pending = text ? parseOCR(text) : null
  const duplicate = pending && duplicateOf(data.entries, pending.txId) ? DUPLICATE : ''
  const session = { data, batch, pending: duplicate ? null : pending, inbox }
  const view = new WebView()
  const initial = { data, batch, draft: session.pending, raw: session.pending ? text : '', duplicate }
  if (duplicate) {
    try { await store.clearInbox(inbox) }
    catch (_) { initial.warning = '收件箱未能清空，请检查文件' }
    session.inbox = ''
  }
  await view.loadHTML(dashboardHTML(initial))
  // 先让 iOS 展示看板，再开始等待桥接事件。动画期间的操作由网页暂存。
  let dismissed = false
  const closed = view.present(false).then(() => { dismissed = true; return null })
  const delay = ms => new Promise(resolve => Timer.schedule(ms, false, resolve))
  await delay(900)
  if (dismissed) return
  const startupError = await view.evaluateJavaScript(
    "document.querySelector('#main h1') && typeof window.ledgerTake==='function' ? '' : (window.ledgerError || '请关闭后重新打开账本')"
  )
  if (startupError) {
    await view.evaluateJavaScript("document.getElementById('main').textContent='看板未能启动，请关闭页面查看详情。';void 0")
    await closed
    throw new Error('看板未能启动 · ' + startupError)
  }
  while (!dismissed) {
    const packet = await Promise.race([closed,
      view.evaluateJavaScript('window.ledgerTake(completion)', true)])
    if (packet == null || dismissed) break
    let response
    try { response = await handleAction(store, session, JSON.parse(packet)) }
    catch (error) { response = { error: String(error.message || error) } }
    if (!dismissed) await view.evaluateJavaScript('window.ledgerReply(' + safeJSON(response) + ');void 0')
  }
}

async function runLedger() {
  const store = openStorage()
  const { data } = await store.load(true)
  if (config.runsInWidget) {
    Script.setWidget(await makeLedgerWidget(data.entries, data.settings))
    return
  }
  await showDashboard(store, data)
}

// 本地解析只生成待核对草稿。缺少金额时保留 0，缺少商户时保留空白。
function parseOCR(text, now = new Date()) {
  const lines = String(text || "").normalize("NFKC")
    .replace(/[−﹣–—]/g, "-").replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/([+-]\s*¥?|¥\s*[+-]?)\s*\r?\n\s*(?=\d)/g, "$1")
    .split(/[\r\n]+/).map(s => s.trim().replace(/\s+/g, " ")
      .replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, "$1")).filter(Boolean);
  // 有些截图先读出左列全部标签，再读右列。只有每个值都能匹配时才重新配对。
  const idLabels = ["交易单号", "微信支付单号", "支付宝交易号", "交易号", "商户单号", "商户订单号", "订单号", "流水号"];
  function fieldKind(line) {
    const label = line.replace(/\s*[:#]$/, "");
    if (idLabels.includes(label)) return "id";
    if (/^(支付|收款|交易|付款|退款)时间$/.test(label)) return "time";
    if (/^(商户全称|收款方|收款方名称|收款方全称|商家名称|商户名称|商家全称)$/.test(label)) return "store";
    if (/^(实付|实付金额|交易金额|支付金额|合计|金额)$/.test(label)) return "sum";
    return "";
  }
  const valueRules = {
    id: /^[A-Za-z0-9]{14,36}(?:\s*复制)?$/,
    time: /^20\d\d\s*[年.\/-]\s*\d{1,2}\s*[月.\/-]\s*\d{1,2}\s*日?(?:[T\s]*\d{1,2}:\d\d(?::\d\d)?)?$/,
    store: /^(?![A-Za-z0-9]{14,36}$)(?=.*[a-zA-Z\u4e00-\u9fff]).{1,100}$/,
    sum: /^[¥+-]{0,2}\s*[\d,]+\.\d\d\s*元?$/
  };
  for (let i = 0; i < lines.length;) {
    let j = i;
    while (j < lines.length && fieldKind(lines[j])) j++;
    const count = j - i;
    if (count >= 2 && count <= 8 && j + count <= lines.length) {
      const keys = lines.slice(i, j);
      const values = lines.slice(j, j + count);
      const kinds = keys.map(fieldKind);
      if (kinds.some(k => k !== "store") && kinds.every((k, n) =>
        !fieldKind(values[n]) && valueRules[k].test(values[n]))) {
        lines.splice(i, count * 2, ...keys.map((k, n) => k + " " + values[n]));
      }
    }
    i = Math.max(i + 1, j);
  }
  const raw = lines.join("\n");
  let txId = "";
  for (const label of idLabels) {
    const match = raw.match(new RegExp(label + "\\s*[:#]?\\s*([A-Za-z0-9]+)(?:\\s+([A-Za-z0-9]{4,})(?=\\s|复制|$))?"));
    if (!match) continue;
    const joined = match[1] + (match[2] || "");
    const candidate = match[2] && /\d/.test(match[2]) && joined.length <= 36 ? joined : match[1];
    if (/^[A-Za-z0-9]{14,36}$/.test(candidate)) { txId = candidate; break; }
  }

  const pad = n => String(n).padStart(2, "0");
  let date = now;
  const stamp = /(20\d\d)\s*[年.\/-]\s*(\d{1,2})\s*[月.\/-]\s*(\d{1,2})(?!\d)\s*日?(?:[T\s]*(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*(\d{2}))?(?!\d))?/;
  const dt = raw.match(new RegExp("(?:支付|收款|交易|付款|退款)时间\\s*:?\\s*" + stamp.source)) || raw.match(stamp);
  if (dt) {
    const [y, m, d, h, min, sec] = dt.slice(1).map(n => Number(n || 0));
    const value = new Date(y, m - 1, d, h, min, sec);
    if (value.getFullYear() === y && value.getMonth() === m - 1 && value.getDate() === d) date = value;
  }
  const datetime = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-")
    + "T" + [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(":");

  // 同一小票可能同时有商品价、折扣和实付。只让最终选中的金额决定正负号。
  const paid = /实付(?:金额)?|实收(?:金额)?|实际(?:支付|付款|收款)(?:金额)?/;
  const total = /合计|总计|总额|金额|应付|应收|收款|付款|支付|退款/;
  const fee = /优惠|抵扣|折扣|满减|立减|减免|红包抵|手续费|余额|找零|原价|节省/;
  let best = { score: 0, amount: 0, sign: "", i: lines.length, prefix: "" };
  const signed = new Map();
  lines.forEach((s, i) => {
    s = s.replace(/^([+-]\s*¥?|¥\s*[+-])\s*(\d{1,12})(\s*元?)$/, "$1$2.00$3");
    const money = /([+-]?\s*¥\s*[+-]?|[+-])?\s*((?:\d{1,3}(?:,\d{3}){1,3}|\d{1,12})\s*\.\s*\d{2})(?![.\d])/g;
    let match, end = 0;
    while ((match = money.exec(s))) {
      const token = match[1] || "";
      const sign = token.includes("-") ? "-" : token.includes("+") ? "+" : "";
      const amount = Number(match[2].replace(/[,\s]/g, ""));
      const prefix = s.slice(end, match.index).trim();
      end = money.lastIndex;
      if (/\d[.\/-]$/.test(prefix) || /[.\d]$/.test(prefix) && !token && !/^\s/.test(match[0])) continue;
      const before = !prefix && i ? lines[i - 1] : "";
      const hint = prefix || (/^(?:实付|实收|实际|合计|总计|总额|应付|应收|金额|收款|付款|支付|退款|交易金额|订单金额|优惠|找零|余额|折扣)/.test(before) ? before : "");
      const standalone = !prefix && /^(?:元|CNY|人民币)?$/.test(s.slice(end).trim());
      let score = paid.test(hint) ? 100 : sign ? 80 : /合计|总计/.test(hint) ? 65 :
        total.test(hint) ? 55 : token.includes("¥") ? 35 : standalone ? 20 : 0;
      if (fee.test(hint) && !paid.test(hint)) score -= 100;
      if (score > 0 && standalone) score += 5;
      if (score > 0 && sign && !signed.has(amount)) signed.set(amount, sign);
      if (score > best.score && amount > 0 && Number.isFinite(amount)) best = { score, amount, sign, i, prefix };
    }
  });
  const direction = best.sign || signed.get(best.amount);
  const type = direction === "+" || (!direction && /已收钱|收款成功|退款成功/.test(raw)) ? "income" : "expense";

  function merchantText(s) {
    if (/^(?:费用|消费|付款|收款|交易|订单|支付|退款|总|商品|实际支付)?金额\s*:?$/.test(s)) return "";
    s = (s || "").split(/(?:商户单号|交易单号|订单号|流水号|支付时间|收款时间|交易时间|付款方式|实付|合计|(?:交易|支付|订单|退款|付款|收款)?金额|转账给你|转账成功|已存入零钱|当前状态|支付成功|收款成功|退款成功|已收钱)\s*:?/)[0].trim();
    if (!s || /^(?:账单详情|全部账单|交易详情|订单详情|支付详情|支付成功|付款成功|收款成功|退款成功|交易成功|交易完成|已收钱|已支付|支付方式|收款方式|付款时间|退款时间|当前状态|商户全称|收款方|商家名称|微信支付|支付宝|云闪付|商品名称|单价|数量|金额|总计|应付|实收|小计|优惠|折扣|余额)/.test(s)) return "";
    if (!/[a-z\u4e00-\u9fff]/i.test(s) || /(?:金额\s*:?$|\d\s*\.\s*\d{2}|20\d\d[年.\/-]|\d{1,2}:\d{2}|^[A-Za-z\d]{14,36}$)/.test(s)) return "";
    return s;
  }
  let merchant = "";
  for (const label of ["商户全称", "收款方(?:名称|全称)?", "商家名称", "商户名称", "商家全称"]) {
    const found = raw.match(new RegExp(label + "\\s*:?\\s*([^\\n]+)"));
    if (found && (merchant = merchantText(found[1].replace(/\s*(?:[+-]\s*¥?|¥\s*[+-]?)\s*[\d,]+\.\d{2}.*$/, "")))) break;
  }
  if (!merchant && !total.test(best.prefix) && !paid.test(best.prefix)) merchant = merchantText(best.prefix);
  for (let i = best.i - 1; i >= 0 && !merchant; i--) merchant = merchantText(lines[i]);
  const rules = [
    ["医疗", /医院|门诊|药房|药店|医疗|诊所/],
    ["交通", /滴滴|打车|地铁|公交|铁路|12306|加油|停车|出行|出租车|高铁|航空/],
    ["餐饮", /餐|饭|食堂|外卖|咖啡|奶茶|火锅|面馆|酒楼|肯德基|麦当劳|瑞幸|星巴克|饿了么|小吃|烘焙|蜜雪冰城|喜茶/],
    ["居家", /水费|电费|燃气|物业|房租|宽带|家居|家具/],
    ["娱乐", /影院|电影|游戏|音乐|KTV|乐园|剧院/i],
    ["购物", /超市|便利店|商场|商城|商店|淘宝|天猫|京东|拼多多|百货|购物/]
  ];
  const rule = rules.find(item => item[1].test(merchant));
  const category = type === "income" ? "收入" : rule ? rule[0] : "其他";
  return { txId, type, amount: best.amount, category, merchant, datetime, note: "" };
}

// 连续记账按屏解析，每屏保留原顺序和重叠行。列表不能套用单笔识别的当前时间兜底。
function parseBillPages(pages, now = new Date()) {
  const rows = []
  let missed = 0, header = null
  const pad = n => String(n).padStart(2, '0')
  const month = now.getMonth() + 1
  function yearFor(m, d) {
    if (header) return header.year - (m - header.month > 6 ? 1 : 0)
    return now.getFullYear() - (m > month || (m === month && d > now.getDate()) ? 1 : 0)
  }
  function timestamp(y, m, d, h, min, sec) {
    const date = new Date(y, m - 1, d)
    if (date.getFullYear() !== y || date.getMonth() !== m-1 || date.getDate() !== d ||
        h > 23 || min > 59 || sec > 59) return ''
    return [y, pad(m), pad(d)].join('-') + 'T' + [h, min, sec].map(pad).join(':')
  }
  const stamp = /(?:(今天|昨天|前天)|(?:(20\d\d)\s*[年./-]\s*)?(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?)\s*[T ]?(\d{1,2})\s*:\s*(\d\d)(?:\s*:\s*(\d\d))?(?!\d)/g
  const money = /([+-]\s*¥?|¥\s*[+-])\s*((?:\d{1,3}(?:,\d{3}){1,3}|\d{1,10})(?:\s*\.\s*\d{1,2})?)(?![\d.,:])\s*元?/g
  const closed = /交易关闭|订单关闭|退款关闭|已(?:全额|部分)?退款|退款成功|付款失败|支付失败|交易失败|已撤销|已取消|等待付款|退款中|待支付/
  const noise = /^(?:我的账单|微信支付|支付宝|云闪付|账单|账单详情|全部账单|全部类型|全部交易|交易记录|筛选|统计|搜索|收支分析|月账单|支付成功|收款成功|交易成功|付款成功|已支付|已收钱|支付时间|交易时间|付款时间|收款时间|收支明细|没有更多了|零钱|银行卡|金额|复制|今天|昨天|前天)$/
  pages.forEach((raw, index) => {
    const names = [], dates = [], amounts = [], blocked = [], ids = [], transit = []
    let dayTitle = '', totals = 0
    const lines = String(raw || '').normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g,'')
      .replace(/[−﹣–—‐‑]/g,'-').replace(/([+-]\s*¥?|¥\s*[+-]?)\s*\r?\n\s*(?=\d+[.,])/g,'$1')
      .replace(/((?:交易单号|商户单号|订单号|流水号|交易号)\s*[:#]?)\s*\r?\n\s*(?=[A-Za-z0-9]{14,36})/g,'$1')
      .replace(/(\d{1,2}\s*[月./-]\s*\d{1,2}日?|今天|昨天|前天)\s*\r?\n\s*(?=\d{1,2}\s*:)/g,'$1 ')
      .split(/[\r\n]+/)
      .flatMap(line => {
        // 部分识别器把整列金额拼成一行。只在整行均为金额时拆分，保留无符号的位置。
        const compact = line.replace(/\s+/g,'')
        const prices = compact.match(/(?:[+-]¥?|¥[+-]?)?(?:\d{1,3}(?:,\d{3}){1,3}|\d{1,10})\.\d{2}元?/g)
        return prices && prices.length > 1 && prices.join('') === compact ? prices : [line]
      })
    lines.forEach((line, i) => {
      let s = line.trim().replace(/\s+/g,' ').replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g,'$1')
      // 支付宝有时会把顶部导航和截屏反馈按钮读到商户与金额之间。
      if (/^(?:[^\u4e00-\u9fff]{0,3}搜索|全部|服务中|待评价|筛选|反馈与投诉|退|退款)[、,.。·:▼▾~]*$/.test(s) ||
          /^(?:仅展示近|更多记录可通过)/.test(s)) return
      const heading = s.match(/^(?:(20\d\d)\s*年\s*)?(\d{1,2})\s*月(?!\s*\d)/)
      if (heading && +heading[2] >= 1 && +heading[2] <= 12) {
        header = { year: +heading[1] || yearFor(+heading[2], 1), month: +heading[2] }
        dayTitle = ''
        s = s.slice(heading[0].length).trim()
      }
      if (!s) return
      if (/^(?:[本当]月|本年|月总|总|累计|月度|全部|共计|合计|当日)?(?:支出|收入|结余|收支|余额|总额|合计|总计|账单统计|可用余额|零钱余额|剩余预算)/.test(s)) {
        if (!/\d/.test(s)) totals += (s.match(/支出|收入|余额|合计|总计/g) || []).length
        return
      }
      if (totals && /^[¥+\d.,\s元-]+$/.test(s)) { totals--; return }
      totals = 0
      // 截断的日期仍占一个行位，不能把它的金额顺移到下一笔。保留空时间供后续剔除。
      if (names.length && (!dates.length || names[names.length-1].i > dates[dates.length-1].i) &&
          /^(?:[^\d\s]{1,2}\s+\d{1,2}\s*[./-]\s*\d{1,2}|\d{1,2}[-月/.]\d{1,2}日?(?:\s+\d{1,2}:?|\d{1,2}:))$/.test(s)) {
        dates.push({i, value: ''})
        return
      }
      if (/^(?:今天|昨天|前天|20\d\d[年./-]\d{1,2}[月./-]\d{1,2}日?|\d{1,2}[月/-]\d{1,2}日?)$/.test(s)) {
        dayTitle = s
        return
      }
      if (dayTitle && !/\d[月./-]\d|今天|昨天|前天/.test(s.replace(money,''))) {
        s = s.replace(/(\d{1,2}:\d{2})/,dayTitle+' $1')
      }
      const status = s.match(closed)
      if (status) {
        blocked.push({ i, status: status[0] })
        s = s.replace(closed,' ')
      }
      s = s.replace(/(?:自动|免密|代)?扣款成功|自动支付成功/g,' ').trim()
      const refund = /^退款\s*[-:]\s*(?=\S)/.test(s)
      if (refund) s = s.replace(/^退款\s*[-:]\s*/, '')
      s = s.replace(/(?:交易单号|商户单号|订单号|流水号|交易号)\s*[:#]?\s*([A-Za-z0-9]{14,36})(?![A-Za-z0-9])/g,
        (_, id) => { ids.push({ i, id }); return ' ' })
      s = s.replace(stamp, (_, relative, y, m, d, h, min, sec) => {
        if (relative) {
          const day = new Date(now.getFullYear(), month-1, now.getDate()-['今天','昨天','前天'].indexOf(relative))
          y = day.getFullYear(); m = day.getMonth()+1; d = day.getDate()
        }
        dates.push({ i, value: timestamp(+y || yearFor(+m,+d), +m, +d, +h, +min, +(sec || 0)) })
        return ' '
      })
      const before = amounts.length
      s = s.replace(money, (full, sign, number, offset) => {
        if (!number.includes('.') && offset && /\d/.test(s[offset-1])) return full
        const amount = Number(number.replace(/[,\s]/g,''))
        amounts.push({ i, amount, type: sign.includes('+') ? 'income' : 'expense', short: !/\.\s*\d\d$/.test(number) })
        return ' '
      })
      // 支付宝退款可能不显示正号。保留无符号金额的列位置，不用它猜普通交易的收支。
      if (amounts.length === before) {
        s = s.replace(/¥?\s*((?:\d{1,3}(?:,\d{3}){1,3}|\d{1,10})\s*\.\s*\d{2})\s*元?\s*$/,
          (full, number, offset) => {
            if (offset && /[\d.,:]/.test(s[offset-1])) return full
            amounts.push({ i, amount: Number(number.replace(/[,\s]/g,'')), type: '' })
            return ' '
          })
      }
      s = s.replace(/(?:^|[\s|·•])交通出行(?=$|[\s|·•])/g, () => { transit.push(i); return ' ' })
      s = s.replace(/^(?:商户全称|收款方|商家名称|商户:)[: ]*/, '')
        .replace(/(?:支付成功|交易成功|已支付|收款成功|付款成功|已收钱|¥?\s*\d[\d,]*\.\d\d\s*元?)$/,'')
        .replace(/^[\s<>|·•:]+|[\s<>|·•:]+$/g,'')
      if (!s || noise.test(s) || /^(?:账单列表|餐饮美食|日用百货|交通出行|服饰装扮|生活服务|休闲娱乐|医疗健康|文化休闲|家居家装|充值缴费|运动户外|数码电器|酒店旅游|美容美发|商业服务|转账红包|其他消费|其他)$/.test(s) ||
          !/[a-z\u4e00-\u9fff]/i.test(s) ||
          /^(?:\d{1,2}:\d{2}|20\d\d年|[A-Za-z0-9]{14,36}$|(?:日期|交易单号|订单号|流水号)$)/.test(s)) return
      names.push({ i, merchant: s, refund, warning: '' })
    })

    // 商户通常在时间的同一行或上一行。用时间定位左列，窗口标题和底栏文字不能占金额行位。
    const owner = i => {
      let lo = 0, hi = names.length
      while (lo < hi) {
        const j = (lo + hi) >> 1
        if (names[j].i <= i) lo = j+1
        else hi = j
      }
      return names[lo-1]
    }
    for (const i of transit) { const row = owner(i); if (row) row.transit = true }
    for (const {i, status} of blocked) {
      let row = owner(i)
      // 整列金额排在文字之后时，金额旁的「已全额退款」属于该金额，不能错删末行。
      if (dates.length && amounts.length && amounts[0].i > dates[dates.length-1].i && i >= amounts[0].i) {
        for (let j = amounts.length-1; j >= 0; j--) {
          if (amounts[j].i > i) continue
          if (amounts[j].i < i && amounts.length < dates.length) {
            // 若该列少一笔且状态独占一行，留空位让后面的金额仍能对齐。
            amounts.splice(j+1, 0, { i, closed: true })
            row = null
          } else row = amounts[j]
          break
        }
      }
      if (row && !(row.refund && status === '退款成功')) row.closed = true
    }
    for (const item of ids) { const row = owner(item.i); if (row && !row.txId) row.txId = item.id }
    function pair(items, key) {
      let targets = items.length === names.length ? names : names.filter(n => !n.closed)
      if (key === 'sum') {
        const dated = names.filter(n => n.date)
        const column = amounts.length >= 2 && dated.length >= 2 &&
          (amounts[0].i > dates[dates.length-1].i || amounts[amounts.length-1].i < dated[0].i)
        if (column) {
          // 右侧金额可能被整体读到最后。列长不一致时仅提供候选，缺失的字段不能补造。
          const visible = dated.filter(n => !n.closed)
          const slots = amounts.length === visible.length ? visible : dated
          slots.forEach((name, j) => {
            name.sum = amounts[j]
            name.warning = slots.length === amounts.length ? '分栏识别，请核对商户、金额和时间' :
              '金额列不完整，请对照原文逐笔核对'
          })
          return Math.max(0, amounts.length-slots.length)
        }
        if (items.length === dated.length && amounts.every(a => {
          const row = owner(a.i)
          return !row || row.date
        })) {
          targets = dated
        }
      }
      if (items.length === targets.length) {
        targets.forEach((name, j) => { name[key] = items[j] })
        return 0
      }
      let unused = 0
      for (const item of items) {
        const row = owner(item.i)
        if (!row || row[key]) {
          if (row && row[key].i !== row.i) row[key] = { i: item.i }
          unused++
        } else {
          row[key] = item
          if (item.i !== row.i && key === 'sum') row.warning = '这一屏的行数不齐，请核对'
        }
      }
      return unused
    }
    const unused = Math.max(pair(dates,'date'), pair(amounts,'sum'))
    const ranges = names.map(n => {
      const points = [n.i, n.date && n.date.i, n.sum && n.sum.i].filter(Number.isInteger)
      return [Math.min(...points),Math.max(...points)]
    })
    let incomplete = 0
    for (let j = 0; j < names.length; j++) {
      const item = names[j]
      if (item.closed || (item.sum && item.sum.closed)) continue
      if (!item.sum || !item.sum.amount || (!item.sum.type && !item.refund) || !item.date || !item.date.value) {
        if (item.sum || item.date) incomplete++
        continue
      }
      const { merchant, sum, date } = item
      const type = sum.type || 'income'
      if (!sum.type) item.warning = '退款金额没有正负号，请核对收支'
      if (item.refund && type === 'expense') item.warning = '退款显示为支出，请核对收支'
      if (sum.short) item.warning = '金额小数位不齐，请核对'
      if (!item.warning && ((j && ranges[j-1][1] >= ranges[j][0]) || (ranges[j+1] && ranges[j+1][0] <= ranges[j][1]))) {
        item.warning = '分栏识别，请核对商户、金额和时间'
      }
      const category = type === 'income' ? '收入' : item.transit ? '交通' :
        parseOCR(merchant + '\n-' + sum.amount.toFixed(2), now).category
      rows.push({ txId: item.txId || '', type, amount: sum.amount, merchant, category,
        datetime: date.value, note: '', page: index+1, warning: item.warning })
    }
    missed += Math.max(unused,incomplete)
  })
  return { rows, missed }
}

// 桌面组件只读取账本。月度合计按本地日历计算，最近消费可跨月。
async function makeLedgerWidget(entries, settings) {
  const now = new Date()
  const month = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0")
  const medium = config.widgetFamily === "medium"
  const large = config.widgetFamily === "large"
  const small = !medium && !large
  const latest = []
  let income = 0, expense = 0
  for (const e of entries) {
    const cents = Math.round(e.amount * 100)
    if (e.datetime.slice(0, 7) === month) {
      if (e.type === "income") income += cents
      else expense += cents
    }
    if (e.type === "expense") {
      if (!latest[0] || e.datetime > latest[0].datetime) {
        latest.unshift(e)
        if (latest.length > 2) latest.pop()
      } else if (!latest[1] || e.datetime > latest[1].datetime) {
        latest[1] = e
      }
    }
  }
  const budget = Math.round(settings.monthlyBudget * 100)
  const left = budget - expense
  const ratio = budget > 0 ? Math.max(0, Math.min(1, left / budget)) : 0
  const dynamic = (a, b) => Color.dynamic(new Color(a), new Color(b))
  const ink = new Color("#1B3B24")
  const textColor = dynamic("#1B3024", "#F0F8ED")
  const muted = dynamic("#57695D", "#A7BDAD")
  const warning = new Color("#8D3021")
  const widget = new ListWidget()
  widget.backgroundColor = dynamic("#F6F7F4", "#0C110E")
  widget.url = "scriptable:///run/taptap"
  widget.refreshAfterDate = new Date(now.getTime() + 15 * 60 * 1000)
  const pad = small ? 6 : medium ? 9 : 11
  widget.setPadding(pad, pad, pad, pad)

  function money(cents) {
    const x = Math.abs(cents) / 100
    const amount = x >= 1e8 ? (x / 1e8).toFixed(2) + "亿"
      : x >= (large ? 1e7 : 1e5) ? (x / 1e4).toFixed(2) + "万"
      : x.toFixed(2)
    return (cents < 0 ? "−¥" : "¥") + amount
  }
  function row(parent) {
    const s = parent.addStack()
    s.centerAlignContent()
    return s
  }
  function label(s, value, size, color, bold = false) {
    const t = s.addText(value)
    t.font = bold ? Font.boldRoundedSystemFont(size) : Font.mediumSystemFont(size)
    t.textColor = color
    t.lineLimit = 1
    t.minimumScaleFactor = 0.66
  }
  function pair(parent, name, value, size, color = ink) {
    const r = row(parent)
    label(r, name, size, color)
    r.addSpacer()
    label(r, value, size + 0.5, color, true)
  }

  const body = medium ? row(widget) : widget
  const card = body.addStack()
  card.layoutVertically()
  card.cornerRadius = large ? 20 : 15
  card.backgroundColor = new Color("#C6EA9F")
  if (medium) card.size = new Size(140, 0)
  const inset = small ? 6 : medium ? 10 : 12
  card.setPadding(inset, inset + 2, inset, inset + 2)
  pair(card, "本月结余", (now.getMonth() + 1) + " 月", small ? 10 : large ? 14 : 11)
  card.addSpacer(small ? 1 : 4)
  label(card, money(income - expense), small ? 20 : large ? 30 : 23, ink, true)
  if (medium) card.addSpacer()
  else card.addSpacer(large ? 6 : 2)
  if (large) {
    const totals = row(card)
    label(totals, "收入  " + money(income), 13, ink, true)
    totals.addSpacer()
    label(totals, "支出  " + money(expense), 13, ink, true)
  } else {
    pair(card, "本月支出", money(expense), small ? 10 : 11)
  }
  card.addSpacer(small ? 1 : large ? 8 : 6)
  pair(card, left < 0 ? "预算超出" : "预算剩余", money(Math.abs(left)),
    small ? 10 : large ? 13 : 11, left < 0 ? warning : ink)
  card.addSpacer(small ? 3 : 5)
  // 用相邻色标画出分界，条宽随组件自动伸缩。
  const track = card.addStack()
  track.size = new Size(0, large ? 8 : 5)
  track.cornerRadius = 4
  track.addSpacer()
  const rail = new Color("#A5CD82")
  if (ratio === 0 || ratio === 1) {
    track.backgroundColor = ratio ? ink : rail
  } else {
    const g = new LinearGradient()
    g.startPoint = new Point(0, 0.5)
    g.endPoint = new Point(1, 0.5)
    g.colors = [ink, ink, rail, rail]
    const delta = Math.min(0.001, ratio / 2, (1 - ratio) / 2)
    g.locations = [0, ratio - delta, ratio + delta, 1]
    track.backgroundGradient = g
  }

  if (!medium) body.addSpacer()
  if (!small) body.addSpacer(large ? 8 : 9)
  const list = body.addStack()
  list.layoutVertically()
  list.setPadding(small ? 2 : 0, small ? 6 : 0, small ? 2 : 0, small ? 6 : 0)
  if (!small) {
    label(list, "最近消费", large ? 15 : 12, textColor, true)
    list.addSpacer(large ? 6 : 5)
  }
  if (latest.length === 0) {
    label(list, "暂无消费", small ? 11 : 13, muted)
    if (!small) {
      list.addSpacer(4)
      label(list, "轻点打开账本", 11, muted)
    }
  }
  latest.forEach((e, i) => {
    if (i) list.addSpacer(small ? 2 : 6)
    const tile = list.addStack()
    tile.layoutVertically()
    if (!small) {
      tile.cornerRadius = large ? 15 : 11
      tile.backgroundColor = i ? dynamic("#FAD6BB", "#3D2A20") : dynamic("#D8EBFF", "#192D40")
      const v = large ? 7 : 5
      tile.setPadding(v, v + 3, v, v + 3)
    }
    const name = Array.from(String(e.merchant || e.category || "其他").replace(/\s+/g, " "))
    const max = large ? 12 : 5
    const title = name.length > max ? name.slice(0, max - 1).join("") + "…" : name.join("")
    pair(tile, title, money(-Math.round(e.amount * 100)), small ? 10.5 : large ? 15 : 11.5, textColor)
    if (!small) {
      tile.addSpacer(2)
      const date = e.datetime.slice(5, large ? 16 : 10).replace("T", " ").replace("-", "/")
      label(tile, (e.category || "其他") + "  ·  " + date, large ? 11 : 10, muted)
    }
  })
  if (!medium) widget.addSpacer()
  return widget
}

function dashboardHTML(initial) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>taptap</title>
<style>
:root{color-scheme:light dark;--paper:#F6F7F4;--surface:#fff;--ink:#17281D;--muted:#69736B;--line:#17281D15;--green:#1B3B24;--mint:#C6EA9F;--sky:#D8EBFF;--blue:#1F405D;--peach:#FAD6BB;--rust:#5C341E;--red:#B83332;--pos:#16704D;--nav:#ffffffef;--pad:17px}
@media(prefers-color-scheme:dark){
:root{--paper:#0C110E;--surface:#19231C;--ink:#F1F6EF;--muted:#A6B4AA;--line:#edf8ea20;--pos:#A6DF97;--red:#FF9E91;--nav:#1d2a21f5}
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
[hidden]{display:none!important}
html{background:var(--paper);-webkit-text-size-adjust:100%}
body{margin:0;font:15px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Display","PingFang SC",sans-serif;color:var(--ink);font-variant-numeric:tabular-nums}
button,input,select,textarea{font:inherit;font-variant-numeric:tabular-nums;color:inherit;border:0;min-width:0;outline-offset:2px}
button{background:none;padding:0;cursor:pointer;touch-action:manipulation;-webkit-user-select:none}
button:active{opacity:.64;transform:scale(.985)}
button:disabled{opacity:.4}
svg{display:block;flex:none}
main{max-width:620px;margin:auto;padding:calc(16px + env(safe-area-inset-top)) var(--pad) calc(114px + env(safe-area-inset-bottom))}
h1,h2,h3,p,small{margin:0}
h1{font-size:24px;letter-spacing:-.6px;line-height:1.25}
h2{font-size:18px;letter-spacing:-.3px}
h3{font-size:15px}
small,.hint{font-size:12px;color:var(--muted)}
b,strong{font-weight:650}
header,.row,.between,.group,.icon,.navItem,.total,.switcher,.pill,.primary,.border,.danger,.choice{display:flex;align-items:center}
header,.between{justify-content:space-between;gap:8px}
.row,.group{gap:8px}.group{gap:5px}.fill{flex:1;min-width:0}
header{margin-bottom:17px}
.icon,.pill,.primary,.border,.danger,.navItem,.total{justify-content:center}
.icon{width:36px;height:36px;border-radius:50%;flex:none;background:var(--surface)}
.brand{border-radius:12px;background:var(--green);color:var(--mint);transform:rotate(-6deg)}
.pill{gap:5px;border-radius:40px;background:var(--surface);min-height:36px;padding:6px 12px;font-size:13px;font-weight:600}
.short{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.amount{font-weight:670;letter-spacing:-.35px;overflow-wrap:anywhere}
.card,.box{border-radius:25px;padding:var(--pad);overflow:hidden;min-width:0}
.card{background:var(--surface)}
.hero{position:relative;background:var(--mint);color:var(--green);padding:20px}
.hero .label{font-size:14px;font-weight:600}
.art{width:105px;position:absolute;right:12px;top:9px;pointer-events:none}
.balance{font-size:clamp(32px,9.5vw,45px);font-weight:700;letter-spacing:-1.7px;line-height:1.25;margin:6px 0 14px;position:relative;overflow-wrap:anywhere}
.balance i{font:inherit;font-size:.66em;margin-right:3px}
.totals{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.total{justify-content:flex-start;gap:5px;font-size:12px;font-weight:500}
.total i{display:grid;place-items:center;width:18px;height:18px;border-radius:9px;background:#ffffff66}
.totals .amount{font-size:clamp(16px,4.6vw,21px);margin-top:3px;display:block}
.budget{margin-top:15px;border-top:1px solid #1B3B2422;padding-top:10px;font-size:12px}
.budget button{font-weight:620;min-height:27px}
input[type=range]{-webkit-appearance:none;appearance:none;margin:0;width:100%;height:22px;background:transparent;display:block}
input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:8px;background:linear-gradient(90deg,#265231 var(--pct),#aad38a var(--pct))}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:17px;height:17px;border-radius:50%;background:#fff;border:2px solid #25482c;margin-top:-5.5px;box-shadow:0 2px 5px #36603232}
.duo{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;margin-top:12px}
.box{padding:15px;border-radius:23px;display:flex;flex-direction:column;gap:9px}
.sky{background:var(--sky);color:var(--blue)}
.peach{background:var(--peach);color:var(--rust)}
.box .hint,.box small,.hero small{color:inherit;opacity:.78}
.box .icon{width:29px;height:29px;background:#ffffff69}
.box .between{gap:4px}
.switcher{padding:3px;background:var(--line);border-radius:12px;gap:2px}
.switcher button{flex:1;padding:7px;border-radius:10px;font-size:13px}
.switcher .on{background:var(--surface);font-weight:650;box-shadow:0 1px 5px #101b1610}
.sky .switcher{background:#30679818}
.sky .switcher button{font-size:12px;padding:5px 8px}
.sky .switcher .on{background:#fff;color:var(--blue)}
.barset{display:flex;align-items:stretch;gap:2px;height:84px}
.bar{display:flex;flex:1;align-items:center;flex-direction:column;gap:5px;justify-content:flex-end;font-size:10px}
.bar i{width:70%;max-width:28px;min-height:3px;border-radius:7px;background:#88B9EC}
.bar.on i{background:#2866AD}
.bar.on{font-weight:700}
.plotInfo{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px}
.plotInfo b{font-size:16px}
.box .foot{margin-top:auto;border-top:1px solid #15242f22;padding-top:10px;text-align:left}
.track{background:#203f5420;border-radius:7px;display:flex;gap:2px;height:7px;margin:8px 0;overflow:hidden}
.track i{background:currentColor;border-radius:6px}
.peach .track{background:#74432220}
.peach .track i{background:#B15B31}
.peach .big{font-size:clamp(18px,5.4vw,26px);margin:3px 0 8px}
.peach .planName{display:block;font-weight:600;font-size:13px}
.peach .foot{font-weight:600;font-size:13px}
.sectionTitle{margin:21px 2px 11px}
.sectionTitle button{color:var(--muted);font-size:13px;min-height:30px}
.list{background:var(--surface);border-radius:21px;padding:0 14px}
.entry{display:flex;align-items:center;gap:10px;text-align:left;padding:13px 0;width:100%}
.entry+.entry,.split+.split{border-top:1px solid var(--line)}
.entry .icon{width:38px;height:38px;border-radius:14px}
.entry small{display:block;margin-top:3px}
.entry .amount{max-width:48%;font-size:16px;text-align:right}
.positive{color:var(--pos)}
.empty{text-align:center;padding:22px 10px;color:var(--muted);font-size:14px}
.empty button{color:var(--pos);font-weight:600;padding:12px 8px 2px}
nav{position:fixed;z-index:4;bottom:calc(10px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);background:var(--nav);width:calc(100% - 32px);max-width:480px;box-shadow:0 8px 30px #12291e20,0 0 0 1px #66807010;border-radius:32px;display:grid;grid-template-columns:repeat(5,1fr);padding:7px;align-items:center;-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px)}
.navItem{flex-direction:column;color:var(--muted);font-size:10px;gap:3px;height:48px}
.navItem.on{color:var(--pos);font-weight:650}
.fab{margin:auto;width:51px;height:51px;background:var(--green);color:var(--mint);box-shadow:0 3px 9px #1B3B2421}
@media(prefers-color-scheme:dark){.fab,.brand{background:var(--mint);color:var(--green)}}
input:not([type=range]),select,textarea{border-radius:13px;padding:12px;background:var(--paper);width:100%;font-size:16px;min-height:45px;max-width:100%;display:block}
input[type=datetime-local]{-webkit-appearance:none;text-align:left}
input::-webkit-date-and-time-value{text-align:left;min-height:21px}
textarea{resize:vertical}
.search{background:var(--surface);border-radius:15px;padding:0 13px;margin-bottom:12px}
.search input[type=search]{background:transparent;padding-left:0}
.link{color:var(--pos);font-size:14px;font-weight:600;min-height:36px}
.batch{margin:10px 0}
details,summary{min-width:0}
summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:7px;font-weight:650;padding:12px 0}
summary::-webkit-details-marker{display:none}
details[open]>summary>svg{transform:rotate(90deg)}
.year>summary{font-size:18px}
.month{border-radius:19px;background:var(--surface);padding:0 13px;margin-bottom:8px}
.month>summary{font-size:14px}
.month>summary small{font-size:11px;text-align:right;overflow-wrap:anywhere}
.mark{width:21px;height:21px;border:1px solid var(--muted);flex:none;border-radius:50%;display:grid;place-items:center}
.mark.checked{background:var(--green);border:0;color:var(--mint)}
.trend{padding:20px;gap:16px}
.trend .barset{height:175px;gap:6px}
.trend .bar{font-size:12px}
.trend .plotInfo b{font-size:26px}
.split{padding:12px 0}
.split:first-child{padding-top:0}
.split:last-child{padding-bottom:0}
.dot{border-radius:6px;width:11px;height:11px;flex:none}
.plan{margin-top:12px}
.plan .between{flex-wrap:wrap}
.plan h2{overflow-wrap:anywhere;max-width:100%}
.plan .track{background:var(--line)}
.plan .track i{background:var(--pos)}
.border,.primary,.danger,.choice{gap:8px;width:100%;min-height:47px;border-radius:15px;font-weight:620;padding:11px 14px}
.primary{background:var(--green);color:var(--mint)}
@media(prefers-color-scheme:dark){.primary{background:var(--mint);color:var(--green)}}
.border{border:1px solid var(--line)}
.danger{background:#dd574515;color:var(--red)}
.delete{color:var(--red);font-weight:600}
.scrim{position:fixed;inset:0;z-index:10;background:#07191165;display:flex;justify-content:center;align-items:flex-end}
.sheet{width:100%;max-width:560px;background:var(--surface);border-radius:28px 28px 0 0;max-height:92%;overflow:auto;overscroll-behavior:contain;padding:0 19px calc(19px + env(safe-area-inset-bottom));box-shadow:0 -10px 60px #0001}
.sheetHead{position:sticky;top:0;background:var(--surface);padding:16px 0 13px;z-index:1}
.sheetHead .icon,.choice{background:var(--paper)}
.choice{padding:16px;gap:13px;margin:9px 0}
.choice .icon{background:var(--mint);color:var(--green)}
.choice+.choice .icon{background:var(--sky);color:var(--blue)}
.form{display:grid;gap:14px;overflow-wrap:anywhere}
.form label{display:block;font-size:13px;min-width:0}
.form label>span{display:block;margin:0 0 6px 2px;color:var(--muted)}
.form .half{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.form .sum input{font-size:26px;font-weight:620}
.form pre{font:13px/1.6 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word;background:var(--paper);padding:12px;margin:0;border-radius:12px}
.form details summary{font-size:13px;padding:4px 0;color:var(--muted)}
.sheet.review{display:flex;flex-direction:column;overflow:hidden;padding-bottom:calc(12px + env(safe-area-inset-bottom));max-height:95%}
.review .sheetHead{flex:none;padding:10px 0}
.review .sheetHead .link{min-width:44px;min-height:44px}
.reviewBody{overflow-y:auto;overscroll-behavior:contain;min-height:0;padding-bottom:12px;scroll-padding:10px 0}
.reviewIntro{border-radius:18px;padding:14px;background:var(--mint);color:var(--green)}
.reviewIntro p,.reviewHint,.reviewRaw pre{margin-top:5px;font-size:13px;line-height:1.55}
.reviewHint{color:var(--muted);padding:5px 0}
.reviewRaw{margin-top:10px}
.reviewRaw summary{padding:11px 0}
.reviewRaw summary span{font-size:13px;color:var(--pos)}
.reviewRaw pre{background:var(--paper);border-radius:14px;padding:12px;margin:0 0 8px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:38vh;overflow:auto}
.samePage>summary{font-size:14px;color:var(--muted);background:var(--paper);border-radius:13px;padding:12px}
.reviewBar{background:var(--paper);border-radius:13px;padding:0 12px;margin-bottom:8px}
.reviewBar .link{min-height:44px;flex:none}
.reviewRow{display:flex;align-items:flex-start;border-top:1px solid var(--line)}
.reviewPick{display:grid;place-items:center;width:44px;height:65px;margin-left:-7px;flex:none}
.reviewPick[aria-checked=true] .mark{background:var(--mint);border-color:transparent;color:var(--green)}
.reviewRow summary{font-weight:500;min-height:65px;gap:5px}
.reviewRow summary small,.reviewRow summary b{display:block}
.reviewRow summary small{margin-top:3px;overflow-wrap:anywhere}
.reviewRow .amount{max-width:45%;text-align:right}
.reviewRow .form{gap:10px;padding:0 0 16px;grid-template-columns:minmax(0,1fr)}
.reviewRow .flag{overflow-wrap:anywhere;background:var(--peach);color:var(--rust);font-size:12px;border-radius:10px;line-height:1.45;margin:0 0 12px;padding:6px 9px}
.reviewRow.locked .flag{background:var(--paper);color:var(--muted)}
.reviewRow.locked summary{color:var(--muted)}
.reviewFoot{flex:none;border-top:1px solid var(--line);padding-top:10px}
.reviewFoot .totals{grid-template-columns:repeat(2,minmax(0,1fr));margin:0 0 9px;font-size:13px}
.reviewFoot b{margin-left:4px;overflow-wrap:anywhere}
.reviewFoot .totals span:last-child{text-align:right}
@media(max-height:500px){.review .sheetHead{padding:0}.sheet.review{max-height:100%}.reviewFoot{padding-top:5px}.reviewFoot .totals{margin-bottom:4px}}
#toast{position:fixed;z-index:30;left:50%;top:calc(12px + env(safe-area-inset-top));transform:translateX(-50%);padding:12px 18px;box-shadow:0 6px 30px #09170d30;background:#1B3B24;color:#fff;border-radius:20px;max-width:92%;width:max-content;font-size:14px;text-align:center;pointer-events:none}
body.blocked{overflow:hidden}
body.busy button,body.busy input[type=range]{pointer-events:none}
@media(max-width:370px){:root{--pad:12px}.box{padding:12px}.duo{gap:8px}.hero{padding:16px}.art{width:87px}.box h3{font-size:14px}.sky .switcher button{padding:5px 6px}.sheet{padding-left:14px;padding-right:14px}.navItem{font-size:10px}.art{right:6px}}
@media(max-width:335px){.box{padding:10px}.box h3{font-size:13px}.sky .switcher button{padding:5px}.brand{display:none}}
</style></head>
<body><main id="main"><p>正在打开账本</p></main><nav id="nav" aria-label="主导航"></nav>
<div id="modal" class="scrim" hidden><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" id="sheet"></section></div>
<div id="toast" role="status" aria-live="polite" hidden></div>
<script>
window.addEventListener('error',function(e){
  window.ledgerError = e.message + ' (' + e.lineno + ',' + e.colno + ')'
})
</script>
<script>(${ledgerApp.toString()})(${safeJSON(initial)})</script>
</body></html>`
}

// 以下函数整体注入本地 WebView，不依赖外部页面、字体或图表库。
function ledgerApp(initial) {
  'use strict'
  const $ = id => document.getElementById(id)
  const main = $('main'), nav = $('nav'), modal = $('modal'), sheet = $('sheet')
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g,
    c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
  const pad = n => String(n).padStart(2, '0')
  const dayOf = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`
  const timeOf = d => `${dayOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  const cents = n => Math.round(n * 100)
  const fmt = n => (Math.abs(n) / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')
  const cash = n => (n < 0 ? '−¥' : '¥') + fmt(n)
  const paths = {
    wallet:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-4a2 2 0 0 0 0 4h4',
    home:'M3 10 12 3l9 7v10H15v-6H9v6H3Z',
    list:'M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6m-6 5h5',
    plus:'M5 12h14M12 5v14',
    trend:'M4 19v-5m5 5V9m5 10V5m5 14V8',
    fixed:'M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2',
    x:'m6 6 12 12M6 18 18 6',right:'m9 5 7 7-7 7',next:'M5 12h14m-6-6 6 6-6 6',
    refresh:'M20 11a8 8 0 1 0-2 7M20 5v6h-6',
    check:'m5 12 4 4L19 6',up:'M5 19 19 5M7 5h12v12',down:'M19 5 5 19m12 0H5V7',
    lock:'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
    scan:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5m2-3h14',
    edit:'M4 20l1-5L17 3l4 4L9 19Zm10-14 4 4',
    food:'M4 3v5q0 4 4 4t4-4V3M8 3v18m11 0V3q-4 2-4 10h4',
    bag:'M4 8h16l1 13H3Zm4 2V7a4 4 0 0 1 8 0v3',
    car:'m4 10 3-6h10l3 6 1 2v6H3v-6Zm0 0h16M6 18v2m12-2v2M7 14h1m8 0h1',
    play:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM10 8l6 4-6 4Z',
    health:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
    other:'M4 4h6v6H4Zm10 0h6v6h-6ZM4 14h6v6H4Zm10 0h6v6h-6Z'
  }
  function icon(name, size=20) {
    return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
  }
  const glyphs = ['food','bag','car','home','play','health','down','other']
  const tones = ['#FAD6BB','#E6DEFF','#D8EBFF','#F3E3B2','#F8D4E2','#BEE8DA','#C6EA9F','#E0E9E1']
  const chartColors = ['#3375B9','#6B9BD4','#297960','#C37E41','#996BB7','#B45065','#488F9E','#7B858D']
  const titles = {home:'taptap',list:'账单明细',trend:'收支趋势',fixed:'固定支出'}
  let data = initial.data, page = 'home', range = 'day', focus = '', metric = 'expense'
  let search = '', filter = 'all', batch = false, sheetMode = '', toastTimer
  const selected = new Set(), folds = new Map()
  let rows, month, monthly, now
  function totals(items) {
    let income = 0, expense = 0
    for (const x of items) {
      if (x.type === 'income') income += cents(x.amount)
      else expense += cents(x.amount)
    }
    return { income, expense, net: income - expense }
  }
  function toast(text, delay=2200) {
    clearTimeout(toastTimer)
    $('toast').textContent = text
    $('toast').hidden = false
    toastTimer = setTimeout(() => { $('toast').hidden = true }, delay)
  }
  // 网页只发送结构化命令。脚本端写入完成后才替换页面数据。
  let receiver = null, queued = null, waiting = null
  window.ledgerTake = callback => {
    if (queued != null) {
      const value = queued
      queued = null
      callback(value)
    } else receiver = callback
  }
  window.ledgerReply = response => {
    const finish = waiting
    waiting = null
    document.body.classList.remove('busy')
    if (finish) finish(response)
  }
  async function request(msg) {
    if (waiting) return
    const reviewing = sheetMode==='review'
    if (reviewing) {
      sheet.inert = true
      if (msg.op==='importBatch') $('reviewSave').textContent='正在入账…'
    }
    const r = await new Promise(resolve => {
      waiting = resolve
      document.body.classList.add('busy')
      const packet = JSON.stringify(msg)
      if (receiver) {
        const send = receiver
        receiver = null
        send(packet)
      } else queued = packet
    })
    if (reviewing) sheet.inert = false
    if (r.error) {
      if (reviewing) reviewTotals()
      if (msg.op === 'budget' && modal.hidden) render()
      toast(r.error, 4200)
      return
    }
    if (msg.op==='importBatch') {
      page='list'
      for (const item of msg.value) {
        folds.set(item.datetime.slice(0,4),true)
        folds.set(item.datetime.slice(0,7),true)
      }
    }
    if (msg.op==='importBatch' || msg.op==='cancelOCR') initial.batch = null
    if (msg.op !== 'refresh') closeSheet()
    if (msg.ocr || msg.op === 'cancelOCR') { initial.raw = ''; initial.draft = null }
    if (r.data) {
      data = r.data
      if (msg.op === 'delete') { batch = false; selected.clear() }
      render()
    }
    if (r.toast) toast(r.toast)
    if (r.duplicate) duplicateSheet(r.duplicate)
  }
  function switcher(action, current, items) {
    return `<div class="switcher">${items.map(([id,title]) =>
      `<button type="button" data-act="${action}" data-id="${id}" aria-pressed="${current===id}" class="${current===id?'on':''}">${title}</button>`).join('')}</div>`
  }
  function render() {
    now = new Date()
    month = dayOf(now).slice(0,7)
    rows = data.entries.slice().sort((a,b) => b.datetime.localeCompare(a.datetime))
    monthly = rows.filter(e => e.datetime.startsWith(month))
    const tabs = [['home','首页'],['list','账单明细'],['+','记一笔'],['trend','趋势'],['fixed','固定支出']]
    nav.innerHTML = tabs.map(([p,name]) => p==='+' ?
      `<button class="icon fab" aria-label="记一笔" data-act="add">${icon('plus',30)}</button>` :
      `<button class="navItem ${page===p?'on':''}" data-act="go" data-id="${p}">${icon(p,22)}${name}</button>`).join('')
    main.innerHTML = `<header><div class="row">${page==='home'?`<span class="icon brand">${icon('wallet',23)}</span>`:''}
      <h1>${titles[page]}</h1></div><div class="row">
      ${page==='home'?`<span class="hint">${now.getFullYear()} 年 ${now.getMonth()+1} 月</span>`:''}
      ${page==='fixed'?'<button class="link" data-act="newPlan">新增计划</button>':''}
      <button class="icon" data-act="refresh" aria-label="刷新账本">${icon('refresh',18)}</button></div></header>` +
      ({home, list:billList, trend:trends, fixed:fixedPage})[page]()
    if (page === 'list') renderBills()
  }
  function budgetText(budget, expense) {
    return `${budget >= expense ? '剩余' : '已超出'} ${cash(Math.abs(budget-expense))}`
  }
  function home() {
    const {net, income, expense} = totals(monthly)
    const limit = data.settings.monthlyBudget
    const max = Math.max(10000, Math.ceil(limit / 5000) * 5000)
    const hero = `<section class="card hero">
      ${cash(net).length <= (window.innerWidth < 370 ? 9 : 11) ? walletArt() : ''}
      <div class="label">本月净结余</div>
      <div class="balance" ${Math.abs(net)>=100000000?'style="font-size:28px"':''}>${net<0?'−':''}<i>¥</i>${fmt(net)}</div>
      <div class="totals">${[['down','总收入',income],['up','总支出',expense]].map(([i,t,n])=>`<div>
        <span class="total"><i>${icon(i,12)}</i>${t}</span><b class="amount">${cash(n)}</b></div>`).join('')}</div>
      <div class="budget">
        <div class="between"><button class="group" data-act="budget"><span id="limit">月预算 ${cash(cents(limit))}</span>${icon('edit',13)}</button>
        <span id="left">${budgetText(cents(limit),expense)}</span></div>
        <input aria-label="月度预算（元）" type="range" id="slider" min="0" max="${max}" step="0.01" value="${limit}" style="--pct:${100*limit/max}%">
      </div></section>`
    const top = breakdown(monthly.filter(x => x.type==='expense'))
    const summary = top.length ? `${esc(top[0].name)} · ${portion(top[0].amount,expense)}` : '暂无消费'
    return `${hero}<div class="duo">
      <section class="box sky">${chart(true)}
        <button class="foot" data-act="go" data-id="trend">
        <span class="between"><b>分类占比</b>${icon('right',14)}</span>${segments(top,expense)}
        <small>${summary}</small></button>
      </section>${planBrief()}</div>
      <div class="between sectionTitle"><h2>最近账单</h2><button class="row" data-act="go" data-id="list">查看全部 ${icon('right',14)}</button></div>
      <div class="list">${rows.length ? rows.slice(0,4).map(x => billRow(x,false)).join('') :
        '<div class="empty">还没有账单<br><button data-act="add">记下第一笔</button></div>'}</div>`
  }
  function walletArt() {
    return `<svg class="art" viewBox="0 0 112 93" fill="none" aria-hidden="true">
      <g stroke="#295531" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M18 41Q15 34 23 30L76 16Q82 15 84 21L91 55 28 74Z" fill="#6CA25D"/>
      <g transform="rotate(13 60 40)"><path d="M39 12l6 4 6-4 6 4 6-4 6 4 6-4 6 4v42H39Z" fill="#F6FFEB"/>
      <path d="M48 24h23M48 30h15M48 36h19"/></g>
      <path d="M18 38Q20 43 28 42L87 33Q93 32 94 40L98 67Q99 74 91 75L31 83Q24 84 23 77Z" fill="#8CC76F"/>
      <path d="M96 48l-15 2q-9 1-8 9t10 7l15-2Z" fill="#E9FBD6"/><circle cx="82" cy="58" r="3" fill="#295531"/>
      <circle cx="31" cy="66" r="15" fill="#F7D982"/><path d="m24 61 6 6 5-8m-10 9 11-2m-10 6 10-2m-6-3 2 9M20 12v10m-5-5h10m68 4v8m-4-4h8"/>
      </g></svg>`
  }


  function breakdown(items) {
    const byName = new Map()
    for (const x of items) {
      const name = x.category || '其他'
      byName.set(name,(byName.get(name)||0)+cents(x.amount))
    }
    return Array.from(byName, ([name,amount]) => ({name,amount})).sort((a,b)=>b.amount-a.amount)
  }
  function portion(amount, sum) {
    const v = sum ? 100 * amount / sum : 0
    return v > 0 && v < 0.1 ? '<0.1%' : Number(v.toFixed(1)) + '%'
  }
  function segments(items, sum) {
    return `<div class="track">${items.map((x,i) =>
      `<i style="width:${x.amount/sum*100}%;background:${chartColors[i%8]}"></i>`).join('')}</div>`
  }
  function chart(compact) {
    const daily = range === 'day', count = daily ? 7 : 6
    const type = compact ? 'expense' : metric
    const periods = []
    for (let i=count-1; i>=0; i--) {
      const d = daily ? new Date(now.getFullYear(),now.getMonth(),now.getDate()-i) :
        new Date(now.getFullYear(),now.getMonth()-i,1)
      const key = dayOf(d).slice(0,daily?10:7)
      const amount = totals(rows.filter(x => x.datetime.startsWith(key)))[type]
      const label = daily ? d.getDate() : (d.getMonth()+1)+'月'
      const title = daily ? `${d.getMonth()+1}/${d.getDate()}` : `${d.getFullYear()}年${label}`
      periods.push({key,amount,label,title})
    }
    const chosen = periods.find(d => d.key===focus) || periods[count-1]
    const max = Math.max(...periods.map(d => d.amount),1)
    const title = type==='income' ? '收入' : '支出'
    return `<div class="between"><h3>${compact?'支出趋势':(daily?'近 7 天':'近 6 个月')+title}</h3>
      ${switcher('range',range,[['day','日'],['month','月']])}</div>
      <div class="plotInfo"><small>${chosen.title}</small><b class="amount">${cash(chosen.amount)}</b></div>
      <div class="barset">${periods.map(d=>`<button data-act="bar" class="bar ${chosen===d?'on':''}" data-id="${d.key}"
        aria-label="${d.title}${title}${cash(d.amount)}"><i style="height:${74*d.amount/max}%"></i>${d.label}</button>`).join('')}</div>`
  }
  function trends() {
    const type = metric==='expense'?'支出':'收入'
    const items = monthly.filter(x=>x.type===metric)
    const sum = totals(items)[metric], byCategory = breakdown(items)
    return `${switcher('metric',metric,[['expense','支出'],['income','收入']])}
      <section class="box sky trend" style="margin-top:14px">${chart(false)}</section>
      <div class="between sectionTitle"><h2>本月${type}占比</h2><b>${cash(sum)}</b></div>
      <section class="card">${byCategory.length ? segments(byCategory,sum)+byCategory.map((x,i)=>
        `<div class="between split"><span class="row"><i class="dot" style="background:${chartColors[i%8]}"></i>${esc(x.name)}
        <small>${portion(x.amount,sum)}</small></span><b>${cash(x.amount)}</b></div>`).join('') :
        `<div class="empty">本月暂无${type}</div>`}</section>`
  }
  function planStats() {
    const plans = data.settings.plans
    const fees = plans.filter(p=>p.kind==='monthly')
    const parts = plans.filter(p=>p.kind==='installment')
    const rent = fees.reduce((s,p)=>s+cents(p.amount),0)
    const due = p => cents(p.amount)-Math.round(cents(p.amount)*p.paid/p.total)
    const left = parts.reduce((s,p)=>s+due(p),0)
    return {fees, parts, rent, due, left}
  }
  function planBrief() {
    const {fees,parts,rent,left} = planStats()
    const first = parts.find(p=>p.paid<p.total) || parts[0]
    return `<section class="box peach">
      <div class="between"><h3>固定支出</h3><button class="icon" data-act="newPlan" aria-label="新增计划">${icon('plus',18)}</button></div>
      <div><small>固定月费 · ${fees.length} 项</small><div class="big amount">${cash(rent)}</div>
      <small>分期待还 · ${parts.length} 项</small><div class="big amount">${cash(left)}</div>
      ${first ? `<span class="planName short">${esc(first.name)}</span>
      <div class="track"><i style="width:${100*first.paid/first.total}%"></i></div>
      <small>已还 ${first.paid} / ${first.total} 期</small>` : `<small>暂无分期计划</small>`}</div>
      <button class="foot between" data-act="go" data-id="fixed">管理计划 ${icon('next',17)}</button></section>`
  }
  function fixedPage() {
    const {fees,parts,rent,due,left} = planStats()
    function card(p) {
      const part = p.kind==='installment'
      return `<article class="card plan">
        <div class="between"><h2>${esc(p.name)}</h2>
        <button class="pill" data-act="plan" data-id="${esc(p.id)}">${icon('edit',15)}编辑</button></div>
        <div class="between"><span>${part?'总金额':'每月费用'}</span><b class="amount">${cash(cents(p.amount))}</b></div>
        ${part ? `<div class="track"><i style="width:${100*p.paid/p.total}%"></i></div>
        <div class="between"><small>已还 ${p.paid} / ${p.total} 期 · ${p.paid===p.total?'已结清':'待还 '+cash(due(p))}</small>
        ${p.paid<p.total?`<button class="link" data-act="advance" data-id="${esc(p.id)}">标记已还一期</button>`:''}</div>`:''}
      </article>`
    }
    const section = (title,items,kind) => `<div class="between sectionTitle"><h2>${title} · ${items.length}</h2>
      <button class="row" data-act="newPlan" data-id="${kind}">${icon('plus',15)}添加</button></div>
      ${items.length?items.map(card).join(''):`<div class="card empty">还没有${title}</div>`}`
    return `<div class="box peach"><div class="totals">
      <div><small>固定月费</small><div class="big amount">${cash(rent)}</div></div>
      <div><small>分期待还</small><div class="big amount">${cash(left)}</div></div></div>
      <small>分期按等额估算。计划只跟踪进度，实际付款时请单独记账。</small></div>
      ${section('固定月费',fees,'monthly')}${section('分期付款',parts,'installment')}`
  }
  function billRow(x,selecting) {
    const k = data.settings.categories.indexOf(x.category)
    const i = k>=0 && k<8 ? k : 7
    const income = x.type==='income'
    const label = x.datetime.slice(5,16).replace('T',' ').replace('-','/')
    const picked = selected.has(x.id)
    return `<button class="entry" data-act="entry" data-id="${esc(x.id)}">
      ${selecting?`<span class="mark ${picked?'checked':''}">${picked?icon('check',14):''}</span>`:''}
      <span class="icon" style="background:${tones[i]};color:#24362A">${icon(glyphs[i],20)}</span>
      <span class="fill"><b class="short" style="display:block">${esc(x.merchant||x.category)}</b>
      <small class="short">${esc(x.category)} · ${esc(label)}${x.note?' · '+esc(x.note):''}</small></span>
      <span class="amount ${income?'positive':''}">${income?'+':'−'}${cash(cents(x.amount))}</span></button>`
  }
  function matches() {
    const q = search.trim().toLowerCase()
    return rows.filter(x => (filter==='all' || x.type===filter) && (!q ||
      [x.merchant,x.category,x.note,x.txId,x.datetime,x.amount.toFixed(2)].join(' ').toLowerCase().includes(q)))
  }
  function billList() {
    return `<div class="row search">${icon('search',19)}<input id="search" aria-label="搜索账单" value="${esc(search)}" type="search" placeholder="商户、分类、备注、金额或单号"></div>
      ${switcher('filter',filter,[['all','全部'],['expense','支出'],['income','收入']])}
      <div id="bills"></div>`
  }
  function renderBills() {
    const items = matches(), years = new Map()
    const valid = new Set(items.map(x=>x.id))
    for (const id of selected) if (!valid.has(id)) selected.delete(id)
    for (const x of items) {
      const y = x.datetime.slice(0,4), m = x.datetime.slice(0,7)
      if (!years.has(y)) years.set(y,new Map())
      const months = years.get(y)
      if (!months.has(m)) months.set(m,[])
      months.get(m).push(x)
    }
    const open = (key,first) => (folds.has(key) ? folds.get(key) : first || !!search.trim()) ? 'open' : ''
    $('bills').innerHTML = `<div class="between batch">
      ${batch?`<button class="link" data-act="selectAll">${selected.size===items.length?'取消全选':'全选筛选结果'}</button>
        <button class="delete" data-act="batchDelete" ${selected.size?'':'disabled'}>删除 (${selected.size})</button>`:
        `<span class="hint">共 ${items.length} 笔</span>`}
      <button class="link" data-act="batch">${batch?'完成':'批量管理'}</button></div>
      ${items.length ? Array.from(years, ([y,months],yi) =>
        `<details class="year" data-key="${esc(y)}" ${open(y,yi===0)}><summary>${icon('right',16)}${esc(y)} 年</summary>
        ${Array.from(months,([m,group],mi)=>{
          const s = totals(group)
          return `<details class="month" data-key="${esc(m)}" ${open(m,mi===0)}><summary>${icon('right',15)}
            <span class="fill">${Number(m.slice(-2))} 月</span>
            <small>收 ${cash(s.income)} · 支 ${cash(s.expense)}</small></summary>
            ${group.map(x=>billRow(x,batch)).join('')}</details>`
        }).join('')}</details>`).join('') : '<div class="card empty">暂无匹配账单</div>'}`
  }


  function openSheet(mode, title, body) {
    sheetMode = mode
    sheet.classList.toggle('review',mode==='review')
    sheet.innerHTML = `<div class="between sheetHead"><h2 id="sheetTitle">${title}</h2>
      ${mode==='review'?'<button class="link" data-act="close">取消</button>':
        `<button class="icon" aria-label="关闭" data-act="close">${icon('x')}</button>`}</div>${body}`
    modal.hidden = false
    document.body.classList.add('blocked')
    main.inert = nav.inert = true
    sheet.scrollTop = 0
  }
  function closeSheet() {
    sheetMode = ''
    sheet.classList.remove('review')
    modal.hidden = true
    sheet.innerHTML = ''
    document.body.classList.remove('blocked')
    main.inert = nav.inert = false
  }
  function cancel() {
    if (sheetMode==='ocr' || sheetMode==='review') request({op:'cancelOCR'})
    else closeSheet()
  }
  function duplicateSheet(text) {
    openSheet('duplicate','重复账单',`<div class="form"><p>${esc(text)}</p>
      <button class="primary" data-act="close">知道了</button></div>`)
  }
  function addSheet() {
    openSheet('add','记一笔',[['scan','扫当前账单','scan'],['manual','手动记一笔','edit']].map(([a,t,i])=>
      `<button class="choice" data-act="${a}"><span class="icon">${icon(i,20)}</span>
        <b class="fill" style="text-align:left">${t}</b>${icon('right',17)}</button>`).join(''))
  }
  function field(title,name,value,attrs='',cls='') {
    return `<label class="${cls}"><span>${title}</span>
      <input name="${name}" value="${esc(value)}" ${attrs}></label>`
  }
  function selectField(title,name,items,current) {
    return `<label><span>${title}</span><select name="${name}">
      ${items.map(([k,label]) => `<option value="${esc(k)}" ${k===current?'selected':''}>${esc(label)}</option>`).join('')}
      </select></label>`
  }
  const amountAttrs = 'inputmode="decimal" placeholder="0.00" required'
  function entrySheet(entry,ocr=false) {
    const v = entry || { type:'expense',category:'其他',datetime:timeOf(new Date()) }
    const categories = data.settings.categories
    const key = v.id ? esc(v.id) : ''
    const title = ocr ? '核对识别结果' : v.id ? '编辑账单' : '手动记一笔'
    openSheet(ocr?'ocr':'entry', title,
      `<form id="entryForm" class="form" data-id="${key}">
      ${field('金额（元）','amount',v.amount?v.amount.toFixed(2):'',amountAttrs,'sum')}
      ${field('商户 / 对方','merchant',v.merchant,'placeholder="填写商户或对方名称" required')}
      <div class="half">${selectField('收支','type',[['expense','支出'],['income','收入']],v.type)}
        ${selectField('分类','category',categories.map(c=>[c,c]),v.category)}</div>
      ${field('交易时间','datetime',v.datetime.replace(' ','T'),'type="datetime-local" step="1" required')}
      <label><span>备注</span><textarea rows="2" name="note" placeholder="选填">${esc(v.note)}</textarea></label>
      ${v.txId?`<small>交易单号　${esc(v.txId)}</small>`:ocr?'<small>未识别到单号，请确认这笔账没有重复记录。</small>':''}
      ${ocr?`<details><summary>${icon('right',14)}查看识别原文</summary><pre>${esc(initial.raw)}</pre></details>`:''}
      <button type="submit" class="primary">${v.id?'保存修改':'确认入账'}</button>
      ${v.id?`<button type="button" class="danger" data-act="deleteOne" data-id="${key}">删除这笔账单</button>`:
        '<button type="button" class="border" data-act="close">取消</button>'}
      </form>`)
  }
  // 连续记账只在快捷指令传来多屏草稿时显示。编辑始终保留原始下标。
  function reviewAmount(value) {
    const s=String(value).trim().replace(/，/g,',')
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) return 0
    const n=cents(Number(s.replace(/,/g,'')))
    return n>0 && n<=999999999999 ? n : 0
  }
  // 整屏勾选只改齐全且没有重复提示的行。其他行（含手工勾选的疑似重复行）保持原样。
  function reviewPageIndices(screen) {
    const indices=[]
    initial.batch.rows.forEach((x,index)=>{
      if (x.page===screen && !x.locked && !x.duplicate && x.merchant.trim() &&
          reviewAmount(x.amount) && x.datetime && ['expense','income'].includes(x.type) &&
          data.settings.categories.includes(x.category)) indices.push(index)
    })
    return indices
  }
  function setReviewPick(index,pick) {
    const x=initial.batch.rows[index]
    if (x.locked) return
    x.selected=pick
    const button=$('pick-'+index)
    button.setAttribute('aria-checked',String(pick))
    button.querySelector('.mark').innerHTML=pick?icon('check',15):''
  }
  function reviewTotals() {
    const save=$('reviewSave')
    if (!save) return
    for (const button of sheet.querySelectorAll('[data-act="reviewPage"]')) {
      const screen=Number(button.dataset.id)
      const indices=reviewPageIndices(screen)
      const all=indices.length>0 && indices.every(i=>initial.batch.rows[i].selected)
      button.disabled=!indices.length
      button.textContent=all?'取消本屏':'勾选本屏'
      button.previousElementSibling.textContent=!indices.length?'请先补全账单信息':
        all?'本屏已选 '+initial.batch.rows.filter(x=>x.page===screen && x.selected).length+' 笔':'请先核对本屏，再勾选'
    }
    const picked=initial.batch.rows.filter(x=>x.selected && !x.locked)
    const amounts={expense:0,income:0}
    for (const x of picked) {
      const n=reviewAmount(x.amount)
      amounts[x.type]=n ? amounts[x.type]+n : NaN
    }
    for (const type of ['expense','income']) {
      $('review-'+type).textContent=Number.isFinite(amounts[type]) ? cash(amounts[type]) : '待补金额'
    }
    save.disabled=!picked.length
    save.textContent=picked.length ? '已选 '+picked.length+' 笔 · 确认入账' : '请先勾选账单'
  }
  function reviewCaption(x) {
    const amount=reviewAmount(x.amount), income=x.type==='income'
    const date=x.datetime ? x.datetime.slice(0,16).replace('T',' ') : '待补时间'
    return `<span class="fill"><b class="short">${esc(x.merchant.trim()||'待补商户')}</b>
      <small>${esc(date)} · ${esc(x.category)}</small></span>
      <span class="amount ${income?'positive':''}">${amount?(income?'+':'−')+cash(amount):'待补金额'}</span>
      ${icon('right',15)}`
  }
  function reviewRow(x,index) {
    const reason=x.locked ? (x.duplicate || '交易单号重复')+'，已跳过' :
      [x.duplicate,x.warning].filter(Boolean).join(' · ')
    return `<div class="reviewRow ${x.locked?'locked':''}">
      <button id="pick-${index}" class="reviewPick" role="checkbox" aria-checked="${x.selected}" aria-label="第 ${index+1} 笔"
        data-act="reviewPick" data-id="${index}" ${x.locked?'disabled':''}>
        ${x.locked?icon('lock',18):`<span class="mark">${x.selected?icon('check',15):''}</span>`}
      </button>
      <div class="fill">
        <details id="review-${index}" data-review="${index}">
          <summary>${reviewCaption(x)}</summary>
          ${x.locked?`<p class="reviewHint">交易单号　${esc(x.txId)}</p>`:''}
        </details>
        ${reason?`<p class="flag">${esc(reason)}</p>`:''}
      </div></div>`
  }
  function reviewSheet() {
    const {rows:items,pages,missed}=initial.batch
    const groups=pages.map(()=>[])
    let locked=0, similar=0, flagged=0
    items.forEach((x,index)=>{
      if (x.locked) locked++
      else if (x.duplicate) similar++
      else if (x.warning) flagged++
      x.selected=!!(x.selected && !x.locked && !x.warning && !x.duplicate)
      groups[x.page-1].push(index)
    })
    const blank=pages.filter(p=>!p.trim()).length
    const stats=[pages.length+' 屏', '共 '+items.length+' 条']
    if (blank) stats.push(blank+' 屏没读到文字')
    if (similar) stats.push(similar+' 条疑似重复')
    if (flagged) stats.push(flagged+' 笔待核对')
    if (locked) stats.push(locked+' 条单号重复')
    const tip=!items.length ? '没识别到账单。请让商户、时间和金额完整显示，再试一次。'
      : locked===items.length ? '这些交易已记过，取消即可返回。'
      : '点账单可以修改。整屏勾选会跳过疑似重复项，请单独核对。'
    function reviewGroup(group) {
      if (!group.length) return '<p class="reviewHint">可打开单笔账单详情，单独补记。</p>'
      const html=group.map(j=>reviewRow(items[j],j)).join('')
      if (group.some(j=>!items[j].duplicate)) return html
      return `<details class="samePage"><summary><span class="fill">这一屏都可能记过了</span>展开核对 ${icon('right',15)}</summary>${html}</details>`
    }
    const sections=groups.map((group,i)=>`<details class="reviewRaw">
      <summary><b class="fill">第 ${i+1} 屏 · ${group.length} 笔</b><span>查看原文</span>${icon('right',15)}</summary>
      <pre>${esc(pages[i]||'这一屏没有识别到文字。')}</pre></details>
      ${group.some(j=>!items[j].locked && !items[j].duplicate)?
        `<div class="between reviewBar"><small class="fill"></small>
          <button class="link" data-act="reviewPage" data-id="${i+1}"></button></div>`:''}
      ${reviewGroup(group)}`).join('')
    openSheet('review','连续记账',`<div class="reviewBody">
      <div class="reviewIntro"><b>${stats.join(' · ')}</b><p>${tip}</p></div>
      ${missed?`<p class="reviewHint">另有 ${esc(missed)} 处未识别，请核对原文，有遗漏可单独补记。</p>`:''}
      ${sections}</div>
      ${items.length>locked?`<div class="reviewFoot" aria-live="polite">
        <div class="totals"><span>支出<b id="review-expense"></b></span>
        <span>收入<b class="positive" id="review-income"></b></span></div>
        <button class="primary" id="reviewSave" data-act="reviewSave"></button></div>`:
        '<div class="reviewFoot"><button class="primary" data-act="close">返回账本</button></div>'}`)
    if (items.length>locked) reviewTotals()
  }
  // 只给展开的行创建编辑器，避免多屏账单同时加载大量日期控件。
  function reviewEditor(details) {
    const index=Number(details.dataset.review)
    const x=initial.batch.rows[index]
    if (x.locked || details.querySelector('form')) return
    const categories=data.settings.categories.map(c=>[c,c])
    details.insertAdjacentHTML('beforeend',`<form class="form" data-review="${index}">
      ${field('商户 / 对方','merchant',x.merchant,'placeholder="填写商户或对方名称" required')}
      ${field('金额（元）','amount',x.amount?Number(x.amount).toFixed(2):'',amountAttrs)}
      <div class="half">${selectField('收支','type',[['expense','支出'],['income','收入']],x.type)}
        ${selectField('分类','category',categories,x.category)}</div>
      ${field('交易时间','datetime',x.datetime,'type="datetime-local" step="1" required')}
      ${field('备注','note',x.note,'placeholder="选填"')}
      ${x.txId?`<small>交易单号　${esc(x.txId)}</small>`:''}</form>`)
  }
  function reviewChange(el) {
    const form=el.form
    if (!form || form.dataset.review==null || waiting) return
    const x=initial.batch.rows[Number(form.dataset.review)]
    if (x[el.name]===el.value && el.name!=='type') return
    x[el.name]=el.value
    if (el.name==='type') x.category=form.elements.namedItem('category').value
    form.parentElement.querySelector('summary').innerHTML=reviewCaption(x)
    reviewTotals()
  }
  function importReview() {
    const value=[]
    for (const [index,x] of initial.batch.rows.entries()) {
      if (!x.selected || x.locked) continue
      const merchant=x.merchant.trim(), amount=reviewAmount(x.amount)
      if (!merchant || !amount || !x.datetime) {
        const details=$('review-'+index)
        const group=details.closest('.samePage')
        if (group) group.open=true
        details.open=true
        reviewEditor(details)
        const name=!merchant?'merchant':!amount?'amount':'datetime'
        const el=details.querySelector('form').elements.namedItem(name)
        el.focus()
        el.scrollIntoView({block:'center'})
        toast(!merchant?'请补全商户名称':!amount?'金额须大于零，最多两位小数':'请补全交易时间')
        return
      }
      value.push({index,merchant,type:x.type,amount:amount/100,category:x.category,
        datetime:x.datetime.length===16?x.datetime+':00':x.datetime,note:x.note||''})
    }
    if (value.length) request({op:'importBatch',value})
  }
  function planSheet(plan,kind) {
    const p = plan || {kind:kind||'monthly',total:12,paid:0}
    const split = p.kind==='installment'
    openSheet('plan',p.id?'编辑计划':'新增计划',
      `<form id="planForm" class="form" data-id="${esc(p.id)}">
      ${selectField('类型','kind',[['monthly','固定月费'],['installment','分期付款']],p.kind)}
      ${field('计划名称','name',p.name,'placeholder="例如 宽带、手机" required')}
      ${field(split?'总金额（元）':'每月金额（元）','amount',p.amount?p.amount.toFixed(2):'',amountAttrs,'planAmount')}
      <div class="half" id="periods" ${split?'':'hidden'}>
        ${field('总期数','total',p.total||12,'inputmode="numeric" pattern="[0-9]+"')}
        ${field('已还期数','paid',p.paid||0,'inputmode="numeric" pattern="[0-9]+"')}</div>
      <button type="submit" class="primary">保存计划</button>
      ${p.id?`<button type="button" class="danger" data-act="removePlan" data-id="${esc(p.id)}">移除计划</button>`:''}
      </form>`)
  }
  function confirmSheet(title,description,button,msg,danger=true) {
    openSheet('confirm', title, `<div class="form"><p>${esc(description)}</p>
      <div class="half"><button class="border" data-act="close">取消</button>
      <button id="confirm" class="${danger?'danger':'primary'}">${button}</button></div></div>`)
    $('confirm').onclick = () => request(msg)
  }
  function deleteSheet(ids) {
    confirmSheet('删除账单',`确定永久删除选中的 ${ids.length} 笔账单？此操作无法撤销。`,
      '确认删除',{op:'delete',ids})
  }
  function handleClick(event) {
    if (waiting) return
    const b = event.target.closest('button[data-act]')
    if (!b) return
    const {act,id} = b.dataset
    const plan = () => data.settings.plans.find(x=>x.id===id)
    switch (act) {
      case 'go':
        if (page!==id) {
          batch=false
          selected.clear()
          if (page==='home' && id==='trend') metric='expense'
          page=id
          render()
        }
        window.scrollTo(0,0)
        break
      case 'refresh': request({op:'refresh'}); break
      case 'range': range=id; focus=''; render(); break
      case 'bar': focus=id; render(); break
      case 'metric': metric=id; render(); break
      case 'filter': filter=id; folds.clear(); selected.clear(); render(); break
      case 'add': addSheet(); break
      case 'manual': entrySheet(); break
      case 'scan': request({op:'scan'}); break
      case 'close': cancel(); break
      case 'reviewPick': {
        const index=Number(id)
        setReviewPick(index,!initial.batch.rows[index].selected)
        reviewTotals()
        break
      }
      case 'reviewPage': {
        const indices=reviewPageIndices(Number(id))
        const pick=indices.some(i=>!initial.batch.rows[i].selected)
        indices.forEach(i=>setReviewPick(i,pick))
        reviewTotals()
        break
      }
      case 'reviewSave': importReview(); break
      case 'entry':
        if (!batch) entrySheet(rows.find(x=>x.id===id))
        else {
          if (selected.has(id)) selected.delete(id)
          else selected.add(id)
          renderBills()
        }
        break
      case 'batch': batch=!batch; selected.clear(); renderBills(); break
      case 'selectAll': {
        const list = matches()
        if (selected.size===list.length) selected.clear()
        else list.forEach(x=>selected.add(x.id))
        renderBills()
        break
      }
      case 'batchDelete': deleteSheet([...selected]); break
      case 'deleteOne': deleteSheet([id]); break
      case 'budget':
        openSheet('budget','设置月预算',`<form class="form" id="budgetForm">
          ${field('月预算（元）','budget',data.settings.monthlyBudget,amountAttrs,'sum')}
          <button class="primary" type="submit">保存预算</button></form>`)
        break
      case 'newPlan': planSheet(null,id); break
      case 'plan': planSheet(plan()); break
      case 'advance': {
        const p = plan()
        confirmSheet('更新还款进度',`将「${p.name}」的已还期数更新为 ${p.paid+1} / ${p.total}，本次不会生成账单。`,
          '确认更新',{op:'plan',value:{...p,paid:p.paid+1}},false)
        break
      }
      case 'removePlan':
        confirmSheet('移除计划',`确定移除「${plan().name}」？已有账单会保留。`,
          '确认移除',{op:'removePlan',value:{id}})
        break
    }
  }
  document.addEventListener('click',handleClick)
  document.addEventListener('input',event=>{
    const el=event.target
    if (sheetMode==='review') return reviewChange(el)
    if (el.id==='search') {
      search=el.value
      selected.clear()
      folds.clear()
      renderBills()
    }
    if (el.id==='slider') {
      const limit = Math.round(Number(el.value)/100)*100
      el.style.setProperty('--pct',100*limit/Number(el.max)+'%')
      $('limit').textContent='月预算 '+cash(cents(limit))
      $('left').textContent=budgetText(cents(limit),totals(monthly).expense)
    }
  })
  document.addEventListener('change',event=>{
    const el=event.target
    if (el.id==='slider') request({op:'budget',value:Math.round(Number(el.value)/100)*100})
    if (el.name==='kind') {
      const part=el.value==='installment'
      $('periods').hidden=!part
      $('periods').querySelectorAll('input').forEach(x=>{x.disabled=!part})
      sheet.querySelector('.planAmount span').textContent=part?'总金额（元）':'每月金额（元）'
    }
    if (el.name==='type') {
      const category=el.form.elements.namedItem('category')
      const next=el.value==='income'?'收入':(category.value==='收入'?'其他':category.value)
      if (data.settings.categories.includes(next)) category.value=next
    }
    if (sheetMode==='review') reviewChange(el)
  })
  document.addEventListener('submit',event=>{
    event.preventDefault()
    const form=event.target
    const value=Object.fromEntries(new FormData(form).entries())
    if (form.dataset.id) value.id=form.dataset.id
    if (form.id==='entryForm') request({op:'entry',value,ocr:sheetMode==='ocr'})
    if (form.id==='planForm') request({op:'plan',value})
    if (form.id==='budgetForm') request({op:'budget',value:value.budget})
  })
  document.addEventListener('toggle',event=>{
    const el=event.target
    if (el.isConnected && el.dataset.key) folds.set(el.dataset.key,el.open)
    if (el.isConnected && el.open && el.dataset.review!=null) reviewEditor(el)
  },true)
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && !modal.hidden && !waiting) cancel()
  })
  modal.addEventListener('click',e=>{
    if (e.target===modal && sheetMode==='add' && !waiting) closeSheet()
  })
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && modal.hidden && !waiting) request({op:'refresh'})
  })
  render()
  if (initial.batch) reviewSheet()
  else if (initial.duplicate) duplicateSheet(initial.duplicate)
  else if (initial.draft) entrySheet(initial.draft,true)
  if (initial.warning) toast(initial.warning,4200)

}

try {
  await runLedger()
} catch (error) {
  if (config.runsInWidget) {
    const w = new ListWidget()
    w.backgroundColor = Color.dynamic(new Color('#F6F7F4'),new Color('#0C110E'))
    w.url = 'scriptable:///run/taptap'
    w.addText('暂时无法读取账本').font = Font.boldSystemFont(14)
    w.addSpacer(6)
    w.addText('轻点查看详情').font = Font.systemFont(12)
    Script.setWidget(w)
  } else {
    const alert = new Alert()
    alert.title = 'taptap'
    alert.message = String(error.message || error)
    alert.addAction('知道了')
    await alert.presentAlert()
  }
} finally {
  Script.complete()
}
