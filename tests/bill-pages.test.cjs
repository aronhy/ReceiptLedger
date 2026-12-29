const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const source = readFileSync(join(__dirname, '..', 'taptap.js'), 'utf8')
const body = source.split(/\ntry\s*\{\s*await runLedger\(\)/)[0]
const parse = new Function(body + '\nreturn parseBillPages')()
const now = new Date(2027, 0, 3, 18, 10)
const read = (...pages) => parse(pages, now)

test('微信账单识别多行与同一行金额，忽略月结和余额', () => {
  const { rows, missed } = read(`微信支付
全部账单
12月
支出 ￥122.20 收入 +￥55.00
小月咖啡 −16.50
12月28日 09:38
青桐便利店
12月27日 09:25 －￥１２．３０
交易单号：WX123456789012
余额：￥186.50`)
  assert.equal(missed, 0)
  assert.deepEqual(rows[0], {
    txId: '', type: 'expense', amount: 16.5, merchant: '小月咖啡', category: '餐饮',
    datetime: '2026-12-28T09:38:00', note: '', page: 1, warning: ''
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].txId, 'WX123456789012')
  assert.equal(rows[1].amount, 12.3)
  assert.equal(rows[1].merchant, '青桐便利店')
})

test('支付宝金额跨行，跨年和屏间重叠不丢行', () => {
  const overlap = '风湾地铁\n-3.00\n12-31 23:45'
  const { rows, missed } = read('支付宝\n2027年1月\n松林商行\n01-01 09:10\n+1,250.00\n' + overlap,
    overlap + '\n海风影院 12-30 17:20:22 -34.00')
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.page, r.merchant, r.datetime, r.category, r.amount]), [
    [1, '松林商行', '2027-01-01T09:10:00', '收入', 1250],
    [1, '风湾地铁', '2026-12-31T23:45:00', '交通', 3],
    [2, '风湾地铁', '2026-12-31T23:45:00', '交通', 3],
    [2, '海风影院', '2026-12-30T17:20:22', '娱乐', 34]
  ])
})

test('分栏文字按顺序配对并提示复核，保留标题中的年份', () => {
  const { rows, missed } = read('2024年11月\n林间药房\n11-20 15:05\n纸船花店\n11-19 10:05\n−15.90\n+10.00')
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant,r.type,r.amount]), [
    ['林间药房','expense',15.9], ['纸船花店','income',10]
  ])
  assert.ok(rows.every(r => r.warning && r.datetime.startsWith('2024-11-')))
})

test('过滤关闭、失败、退款和统计，保留正常付款', () => {
  const { rows, missed } = read('全部账单\n月总支出 -200.00\n风灯商行 -22.00\n昨天 15:05\n交易关闭\n蓝莓果店 01-01 14:00 -13.00 已全额退款\n晴天餐厅 -9.00\n01-01 13:00\n支付成功')
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => r.merchant), ['晴天餐厅'])
})

test('缺失时间、商户、符号及无效日期不补成当前时间或金额', () => {
  const { rows, missed } = read('石头商店 -9.00', '11-20 15:05\n-16.50', '花店\n11-20 10:15\n28.00', '纸飞机书店 02-30 09:39 -80.00')
  assert.equal(rows.length, 0)
  assert.equal(missed, 4)
  assert.deepEqual(read('', '账单\n全部类型\n统计'), { rows: [], missed: 0 })
})

test('金额列在左列文字之前，也要求逐行复核', () => {
  const { rows, missed } = read('－18.50\n＋30.00\n日光超市\n11-20 11:20\n树屋花店\n11-20 11:11')
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant, r.amount]), [['日光超市', 18.5], ['树屋花店', 30]])
  assert.ok(rows.every(r => r.warning))
})

test('按日分组、时间旁分类标签和分行的正负号', () => {
  const { rows, missed } = read('支出\n收入\n-100.00\n+88.00\n12月28日\n石头咖啡\n餐饮美食 | 09:38\n-\n16.50\n林间商行\n09:37 +30.00')
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant, r.datetime, r.type]), [
    ['石头咖啡', '2026-12-28T09:38:00', 'expense'],
    ['林间商行', '2026-12-28T09:37:00', 'income']
  ])
})

test('金额在商户上方可识别，不足两位小数提醒复核', () => {
  const { rows, missed } = read('-16.50\n豆豆咖啡\n昨天 13:04\n+10\n青石商场\n前天 20:40')
  assert.equal(missed, 0)
  assert.equal(rows[0].warning, '')
  assert.equal(rows[0].datetime, '2027-01-02T13:04:00')
  assert.equal(rows[1].amount, 10)
  assert.ok(rows[1].warning)
})

test('截图窗口标题和右侧金额列缺尾行，保留完整的时间锚点并提示核对', () => {
  const { rows, missed } = read(`13:19=
Window91 Page
<
X
示例工具
练习数据
2026年12月
账单列表
支出¥688.80 收入 ¥ 128.50
小月咖啡
12-2618:10
南山超市
12-2617:11
城西地铁
12-2516:12
云朵书店
12-2515:13
小熊外卖
12-2414:14
河边便利店
12-2413:15
青山影院
12-2312:16
药房
12-2311:17
-10.50
-11.50
-12.50
-13.50
-14.50
-15.50
-16.50
Q`)
  assert.equal(missed, 1)
  assert.equal(rows.length, 7)
  assert.ok(rows.every(r => r.warning))
  assert.equal(rows[0].datetime, '2026-12-26T18:10:00')
  assert.deepEqual(rows.map(r => r.merchant), ['小月咖啡', '南山超市', '城西地铁', '云朵书店', '小熊外卖', '河边便利店', '青山影院'])
  assert.deepEqual(rows.map(r => r.amount), [10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16.5])
})

test('顶部残缺日期和底部残缺金额不引起整列错配，跨页保留重叠明细', () => {
  const { rows, missed } = read(`13:19-
LedgerView 8
星星奶茶
目 1/12
西岸停车场
12-21 17:21
小桥水果店
12-2016:22
七里烘焙
12-2015:23
向阳商场
12-1914:24
湖畔茶餐厅
12-1913:25
小兔花店
12-1812:26
东街公交
12-1811:27
山海图书
12月17日 10:28
小吃
12月17日 09:29
-20.50
-21.50
-22.50
-23.50
-24.50
-25.50
-26.50
-27.50
-28.50
Q`, `13:19 -
Window Page Y
X
小兔花店
12-1812:26
东街公交
-26.50
-27.50
12-1811:27
山海图书
-28.50
12月17日 10:28
月亮小吃
12月17日 09:29
-29.50
青浦超市
12月16日 18:30
-30.50
青木药店
12月16日 17:31
-31.50`)
  const first = rows.filter(r => r.page === 1)
  const second = rows.filter(r => r.page === 2)
  assert.equal(missed, 2)
  assert.ok(first.every(r => r.warning))
  assert.deepEqual(first.map(r => r.amount), [21.5, 22.5, 23.5, 24.5, 25.5, 26.5, 27.5, 28.5])
  assert.equal(first[0].merchant, '西岸停车场')
  assert.deepEqual(second.map(r => r.amount), [26.5, 27.5, 28.5, 29.5, 30.5, 31.5])
  assert.ok(second.slice(0, 2).every(r => r.warning))
  assert.ok(second.slice(2).every(r => !r.warning))
  const details = r => [r.datetime, r.merchant, r.amount]
  assert.deepEqual(first.slice(-3).map(details), second.slice(0, 3).map(details))
})

test('镜像时移除锁屏通知，首行只有日期时不能错用下一条金额', () => {
  const {decodeBillPages, prepareBatch, DEFAULTS} = new Function(body +
    '\nreturn {decodeBillPages, prepareBatch, DEFAULTS}')()
  const lock = '12月29日 星期二\n13:23\niPhone 使用中\n正在从电脑使用此 iPhone。\n通知内容\n3个通知\n个人'
  const screen = '13:23：\n56\n12-21 17:21\n窗口标题\n<\nX\n小桥水果店\n12-2016:22\n-22.50\n七里烘焙\n12-2015:23\n-23.50'
  const payload = 'TAP2_BEGIN\n'+[lock+'\n'+screen,lock,screen,''].join('\n--TAP2--\n')+'\nTAP2_END'
  const pages = decodeBillPages(payload)
  assert.ok(!pages.join('').includes('通知内容'))
  assert.equal(pages[1], '')
  const result = prepareBatch(pages,{entries:[], settings:DEFAULTS},now)
  assert.deepEqual(result.rows.map(x=>[x.merchant,x.amount]),[
    ['小桥水果店',22.5],['七里烘焙',23.5],['小桥水果店',22.5],['七里烘焙',23.5]])
  assert.ok(result.rows.slice(2).every(x=>x.duplicate && !x.selected))
})

test('同一商户同一分钟跨屏金额冲突，两条均留给用户核实', () => {
  const {prepareBatch, DEFAULTS} = new Function(body + '\nreturn {prepareBatch, DEFAULTS}')()
  const batch = prepareBatch(['花店 -9.00\n12-20 14:52', '花店 -8.00\n12-20 14:52'],
    {entries:[], settings:DEFAULTS},now)
  assert.equal(batch.rows.length,2)
  assert.ok(batch.rows.every(x=>x.duplicate && !x.selected && !x.locked))
})

test('支付宝自动扣款状态与交通分类不占商户位，已全额退款的原支出跳过', () => {
  const { rows, missed } = read(`支付宝
12月
青禾通
交通出行 | 自动扣款成功
12-20 16:08
-3.00
云杉商店 -19.50
12-20 15:30
已全额退款
退款-云杉商店
12-20 15:29
￥19.50
林溪咖啡 -16.50
自动扣款成功
12-20 14:08`)
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant, r.category, r.amount, r.type]), [
    ['青禾通', '交通', 3, 'expense'],
    ['云杉商店', '收入', 19.5, 'income'],
    ['林溪咖啡', '餐饮', 16.5, 'expense']
  ])
  assert.deepEqual(rows.map(r => !!r.warning), [false, true, false])
})

test('支付宝分栏里的无符号退款和普通漏符号金额均保留原行位', () => {
  const { rows, missed } = read(`晴川通
交通出行
自动扣款成功 12-19 18:00
退款 — 纸船书店
12月19日 17:45
泡泡便利店
12-19 16:30
枫叶果铺
12-1915:16 已全额退款
河谷咖啡
12-19 14:09
-2.00
18.30
8.00
-9.70
-16.50`)
  assert.equal(missed, 1)
  assert.deepEqual(rows.map(r => [r.merchant, r.type, r.amount]), [
    ['晴川通', 'expense', 2], ['纸船书店', 'income', 18.3], ['河谷咖啡', 'expense', 16.5]
  ])
  assert.ok(rows.every(r => r.warning))
})

test('分栏右侧的退款状态只关联对应原支出，不屏蔽最后一笔', () => {
  const { rows, missed } = read(`风铃花店
12-19 13:10
云朵花店
12-19 12:40
柠檬花店
12-19 11:20
-28.00
-17.00
已全额退款
-29.00`)
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant, r.amount]), [['风铃花店', 28], ['柠檬花店', 29]])
})

test('同一行混排金额与无符号退款，不把后续支出前移', () => {
  const { rows, missed } = read(`小叶花店
12-18 12:13
退款-青草超市
12-18 12:12
松枝奶茶
12-18 12:11
-15.50  ¥10.20  -8.00`)
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant, r.type, r.amount]), [
    ['小叶花店', 'expense', 15.5], ['青草超市', 'income', 10.2], ['松枝奶茶', 'expense', 8]
  ])
  assert.ok(rows.every(r => r.warning))
})

test('退款状态代替一笔右栏金额时，不丢相邻的普通消费', () => {
  const { rows, missed } = read(`山花便利店
12-18 11:13
杏花便利店
12-18 11:12
梨花便利店
12-18 11:11
-15.50
已全额退款
-8.00`)
  assert.equal(missed, 0)
  assert.deepEqual(rows.map(r => [r.merchant, r.amount]), [['山花便利店', 15.5], ['梨花便利店', 8]])
  assert.ok(rows.every(r => r.warning))
})

test('支付宝导航文字乱序、退款图标和反馈浮窗不能挤掉第一行，整屏重叠时每笔最多预选一次', () => {
  const {decodeBillPages, prepareBatch, DEFAULTS} = new Function(body +
    '\nreturn {decodeBillPages, prepareBatch, DEFAULTS}')()
  const screen = `iPhone 使用中
锁屏通知
<
09:241
○搜索
全部
服务中
12月、
支出 ¥ 52.10 收入 ¥ 0.00
白云巴士订单
交通出行
12-17 18:30
待评价
筛选、
-2.10
自动扣款成功
校园公交订单
交通出行
12-17 18:15
-5.00
退
退款-橡树车行
退款
12-17 16:20
31.00
反馈与投诉
橡树车行
交通出行
12-17 16:18
-31.00
已全额退款
樱桃出租订单
交通出行
12-15 11:20
-45.00
10月~
支出 ¥ 8.00 收入 ¥ 0.00
白云巴士订单
交通出行
10-12 10:15
-8.00
仅展示近1年的记录，更多记录可通过选择时间查找`
  const pages=decodeBillPages('TAP2_BEGIN\n'+[screen,screen.replace('○搜索','Q搜索').replace('待评价','待评价\n48'),screen.replace('○搜索','Ω搜索'),screen.replace('○搜索','O搜索')].join('\n--TAP2--\n')+'\nTAP2_END')
  assert.ok(pages.every(p=>p.length && !p.includes('锁屏通知')))
  const {rows,missed}=prepareBatch(pages,{entries:[],settings:DEFAULTS},now)
  assert.equal(missed,0)
  assert.deepEqual(rows.filter(r=>r.selected).map(r=>[r.merchant,r.amount]), [
    ['白云巴士订单',2.1],['校园公交订单',5],['樱桃出租订单',45],['白云巴士订单',8]
  ])
  assert.equal(rows.filter(r=>r.duplicate).length,15)
  assert.ok(rows.filter(r=>r.type==='income').every(r=>r.warning && !r.selected))
})
