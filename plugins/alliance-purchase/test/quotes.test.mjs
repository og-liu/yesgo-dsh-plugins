import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addPlan,
  quoteAmount,
  cartIssue,
  allowedPay,
  fen,
  markAmbiguous,
  planRow,
  subtotal,
  snapshot,
  totals,
  validateLines,
  unavailable,
} from '../shared/domain.js'
import { columns, csv, toLines } from '../shared/sheet.js'
import { quote, endpoint, remote, cartGroups } from '../host/transfer.js'
import { simulate, fixture, inputs } from './fixtures.mjs'
import { createModel } from '../src/model.js'

const first = inputs[0]
const offers = simulate(fixture(), 'GET', 'alliance-goods', {
  params: { 'standard_names[]': [first.standard_name] },
}).list
const p = offers[0]

test('未匹配明细按原表顺序显示，删除行再刷新时与商品对应，换清单后重置', async () => {
  const m = createModel(async (_, { lines }) => lines.map((line, i) => planRow(line, [], i)))
  const lines = [{ product_name: '甲', quantity: 2 }, { product_name: '乙', quantity: 1 }]
  const sheet = { columns: ['采购数量', '商品名'], rows: [['2', '甲'], ['', '乙']] }
  await m.query(lines, '采购清单.xlsx', false, undefined, sheet)
  m.patch({ rows: m.get().rows.slice(1) })
  await m.query(lines.slice(1), '采购清单.xlsx', true)
  assert.deepEqual(m.get().sourceSheet, { columns: sheet.columns, rows: [['', '乙']] })
  await m.query(lines, '手写采购清单', true, [{ index: 0 }, {}])
  assert.equal(m.get().sourceSheet, null)
  await m.query(lines, '采购清单.xlsx', false, undefined, sheet)
  await m.query(lines.slice(1), '另一个文件')
  assert.equal(m.get().sourceSheet, null)
})

test('刷新保留已选货源，价格变化要求重新核对，新导入恢复默认', async () => {
  let changed = false
  const m = createModel(async (_action, { lines }) => [
    planRow(lines[0], changed ? offers.map((o) => ({ ...o, price: 88 })) : offers, 0),
  ])
  await m.query([first], '样例')
  m.revise(0, { choice: 1 })
  await m.query([first], '样例', true)
  assert.equal(m.get().rows[0].choice, 1)
  changed = true
  await m.query([first], '样例', true)
  assert.equal(m.get().rows[0].choice, -1)
  await m.query([first], '另一个文件')
  assert.equal(m.get().rows[0].choice, 0)
})
test('变价后反复刷新、暂时没货或恢复原价，都要等用户重新选择', async () => {
  let current = offers
  const m = createModel(async (_action, { lines }) => [planRow(lines[0], current, 0)])
  await m.query([first], '清单')
  m.revise(0, { choice: 1 })
  const row = () => m.get().rows[0]
  const original = row().offers[1]
  for (const list of [offers.map((o) => ({ ...o, price: 88 })), offers.slice(0, 1), [], offers]) {
    current = list
    await m.query([first], '清单', true)
    assert.equal(row().choice, -1)
    assert.equal(row().previousOffer.supplier_id, original.supplier_id)
    assert.throws(() => addPlan([row()]), /确认货源/)
  }
  m.revise(0, { choice: 0 })
  await m.query([first], '清单', true)
  assert.equal(row().choice, 0)
  assert.equal(row().previousOffer, undefined)
})
test('编辑清单删行后沿用对应货源，改数量不解除核对，改商品时重新匹配', async () => {
  let batchChange = false
  const m = createModel(async (_, { lines }) =>
    lines.map((line, i) =>
      planRow(line, batchChange ? offers.map((p) => ({ ...p, batch_code: 'NEW' })) : offers, i),
    ),
  )
  await m.query([first, first], '清单')
  m.revise(1, { choice: 1 })
  await m.query([{ ...first, quantity: 8 }], '清单', true, [{ index: 1 }])
  assert.equal(m.get().rows[0].choice, 1)
  batchChange = true
  await m.query([first], '清单', true)
  assert.equal(m.get().rows[0].choice, -1)
  await m.query([{ ...first, quantity: 9 }], '清单', true, [{ index: 0 }])
  assert.equal(m.get().rows[0].choice, -1)
  await m.query([{ ...first, norms: '10g × 6袋' }], '清单', true, [{ index: 0 }])
  assert.equal(m.get().rows[0].choice, 0)
  assert.equal(m.get().rows[0].previousOffer, undefined)
})
test('预计货款按实际加购数量计算。购物车中库存不足、过期或供应商不符均阻止结算', () => {
  const offer = { ...p, price: '8.50', stock: 6, quantity: 10 }
  const row = planRow({ ...first, quantity: 10 }, [offer], 0)
  assert.equal(quoteAmount(row).amount, 5100)
  assert.equal(quoteAmount(row).quantity, addPlan([row])[0].quantity)
  const group = { supplier_id: p.supplier_id, shipping_plan: { freight: 0 } }
  for (const [goods, reason] of [
    [offer, /仅剩 6/],
    [{ ...offer, expiry_date: '2000-01-01' }, /已过期/],
    [{ ...offer, supplier_id: 999 }, /供应商/],
  ]) {
    assert.match(cartIssue(goods, group.supplier_id), reason)
    assert.throws(() => snapshot({ ...group, goods: [goods] }, [p.cloud_product_id]), reason)
  }
  assert.equal(cartIssue({ ...offer, stock: undefined }, group.supplier_id), '')
})
test('购物车出现同一商品编号的多种来源时禁止含糊操作', () => {
  assert.throws(
    () =>
      cartGroups({
        list: [
          { supplier_id: 1, goods: [p] },
          { supplier_id: 2, goods: [p] },
        ],
      }),
    /重复/,
  )
})

test('模板别名、前导空行、带引号的逗号和默认采购数量', () => {
  const lines = toLines(csv('\ufeff# 说明\r\n\r\n通用名称,规格包装,厂家,数量\r\n样品,"A,B","测试""厂",\r\n'))
  assert.deepEqual(lines, [
    { product_name: '', standard_name: '样品', norms: 'A,B', unit: '', factory_name: '测试"厂', quantity: 1 },
  ])
  assert.equal(toLines(csv(columns.join('\t') + '\n测试\t\t\t盒\t\t8'))[0].quantity, 8)
  assert.throws(() => toLines(csv('通用名,数量,采购数量\n样品,2,3')), /重复/)
  assert.throws(() => csv('"错误'), /未闭合/)
  for (const quantity of [0, '-3', '0.8', '1e2', '100001'])
    assert.throws(() => validateLines([{ ...first, quantity }]), /整数/)
  assert.throws(() => validateLines(Array(1001).fill(first)), /1000/)
})
test('同名不同规格分别分配 3 和 8，再导入 17 不复用旧数量', async () => {
  const m = createModel((_action, { lines }) => quote(async () => ({ list: offers }), lines))
  await m.query(
    [
      { ...first, quantity: 3 },
      { ...first, norms: '10g × 6袋', quantity: 8 },
    ],
    '清单',
  )
  assert.deepEqual(
    addPlan(m.get().rows).map((x) => [x.offer.norms, x.quantity]),
    [
      ['10g × 9袋', 3],
      ['10g × 6袋', 8],
    ],
  )
  await m.query([{ ...first, quantity: 17 }], '新清单')
  assert.equal(m.get().rows[0].quantity, 17)
})
test('同名多规格、模糊匹配、无匹配不能自动选中或批量加入', () => {
  for (const standard_name of [first.standard_name, 'Item', '不存在']) {
    const row = planRow(validateLines([{ standard_name }])[0], offers, 0)
    assert.equal(row.choice, -1)
    assert.throws(() => addPlan([row]), /确认货源/)
    assert.equal(row.offers.length > 0, standard_name !== '不存在')
  }
})
test('重复 ID 的不同批次、供应商和报价须核对，完全相同的报价去重', () => {
  for (const patch of [{ batch_code: 'other' }, { supplier_id: 9 }, { price: 1 }]) {
    const row = planRow(first, markAmbiguous([p, p, { ...p, ...patch }]), 0)
    assert.equal(row.offers.length, 2)
    assert.equal(row.choice, -1)
    assert.match(unavailable(row.offers[0]), /核实/)
  }
  const row = planRow(first, [p], 0)
  assert.throws(() => addPlan([row, row]), /重复/)
})
test('跳过零库存、失效、无价格，缺库存保留需求，正库存不足给出截量方案', () => {
  const row = planRow(
    first,
    [
      { ...p, price: '1', stock: 0 },
      { ...p, price: '2', expiry_date: '2000-01-01' },
      { ...p, price: null },
      p,
    ],
    0,
  )
  assert.equal(row.offers[row.choice].price, p.price)
  for (const [stock, want] of [
    [null, 6],
    [1, 1],
    [7, 6],
  ]) {
    const [item] = addPlan([planRow(first, [{ ...p, stock }], 0)])
    assert.deepEqual([item.requested, item.quantity], [6, want])
  }
})
test('201 条名称分批查询，最后一条也能匹配，分页不静默截断', async () => {
  const lines = Array.from({ length: 201 }, (_, i) => ({
    standard_name: '测试' + String(i).padStart(3, '0'),
  }))
  const seen = []
  const rows = await quote(async (method, path, { params }) => {
    const names = params['standard_names[]']
    assert.ok(names.length <= 50)
    if (params.page === 1) seen.push(...names)
    const list = names
      .map((standard_name, i) => ({
        ...p,
        standard_name,
        cloud_product_id: 1 + Number(standard_name.slice(-3)),
      }))
      .filter((_, i) => (params.page === 1 ? i === 0 : i !== 0))
    return { list, total: names.length, has_more: params.page === 1 && names.length > 1 }
  }, lines)
  assert.equal(seen.length, 201)
  assert.ok(rows.every((row) => row.choice === 0))
  assert.equal(rows[200].offers[0].standard_name, lines[200].standard_name)
  await assert.rejects(
    quote(async () => ({ list: [], has_more: true }), lines),
    /未返回完整/,
  )
})
test('成对查询无结果才降级，替代货品不自动采购', async () => {
  const queries = []
  const [row] = await quote(
    async (method, path, { params }) => {
      queries.push(params)
      return { list: params['product_names[]'] ? [] : [p] }
    },
    [{ ...first, product_name: '另一个名称' }],
  )
  assert.equal(queries.length, 2)
  assert.equal(row.offers.length, 1)
  assert.equal(row.choice, -1)
})
test('单价按分计算，缺小计可回退，未达到起配和运费不明不能下单', () => {
  assert.equal(fen('1,200.305'), 120031)
  assert.equal(fen(''), null)
  assert.equal(subtotal({ price: 0.1, quantity: 3 }), 30)
  const plan = {
    freight: '10',
    min_purchase: 30,
    free_shipping_purchase: 100,
    allow_below_min_purchase: false,
  }
  const a = { ...p, quantity: 1, price: '50' }
  assert.equal(totals([], plan).total, 0)
  assert.equal(totals([a], plan).total, 6000)
  assert.equal(totals([a, { subtotal: '80' }], plan).total, 13000)
  assert.ok(totals([{ subtotal: 20 }], plan).blocked)
  const cart = { supplier_id: p.supplier_id, goods: [a] }
  assert.throws(() => snapshot(cart, [p.cloud_product_id]), /运费/)
  assert.throws(
    () => snapshot({ ...cart, goods: [a, a], shipping_plan: plan }, [p.cloud_product_id, 999]),
    /购物车/,
  )
  assert.ok(allowedPay({ pay_method_name: '货到付款', pay_method_id: 10 }))
  assert.ok(!allowedPay({ pay_method_name: '其他', pay_method_id: 10 }))
})
test('仅 HTTPS，保留部署前缀，按旧协议发送名称数组，绝不回显上游错误', async () => {
  const base = 'https://example.invalid/tenant'
  for (const path of ['', '/api', '/api/core/', '/api/core/agent-transfer/alliance-goods'])
    assert.equal(endpoint(base + path).href, base + '/api/core/agent-transfer/')
  for (const url of ['http://example.invalid', base + '?a=x', 'https://a:b@example.invalid'])
    assert.throws(() => endpoint(url))
  let sent
  const api = remote(base, 'dummy', async (url) => {
    sent = url
    return { status: 200, json: { code: 0, data: { list: [] } } }
  })
  await quote(api, [{ standard_name: '甲' }, { standard_name: '乙' }])
  assert.deepEqual(sent.searchParams.getAll('standard_names[]'), ['甲', '乙'])
  assert.equal(sent.searchParams.get('token'), 'dummy')
  for (const response of [
    { status: 401 },
    { status: 302 },
    { status: 200, json: { code: 5, message: 'dummy' } },
    null,
  ]) {
    const api = remote(base, 'dummy', async () => {
      if (!response) throw Error('dummy')
      return response
    })
    await assert.rejects(api('GET', 'cart'), (e) => !e.message.includes('dummy'))
  }
})
