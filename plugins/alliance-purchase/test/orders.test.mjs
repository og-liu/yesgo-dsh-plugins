import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { route } from '../index.js'
import { createService } from '../host/service.js'
import { startDemo, simulate } from '../host/demo.js'
import { addPlan, snapshot } from '../shared/domain.js'
import { cartKey, createModel, demo, blankFilter } from '../src/model.js'

const origin = 'https://example.invalid'
function memory() {
  const files = new Map()
  return {
    files,
    load: (k) => structuredClone(files.get(k)),
    save: (k, v) => files.set(k, structuredClone(v)),
  }
}
function live(extra = {}) {
  const store = memory()
  const state = startDemo()
  state.cart[1000] = 6
  const sent = []
  const transport = async (url, method, body) => {
    const path = url.pathname.split('/').at(-1)
    sent.push({ method, path, body })
    if (method === 'POST' && path === 'purchase-orders' && extra.submit) return extra.submit(body)
    const data = simulate(state, method, path, { params: Object.fromEntries(url.searchParams), body })
    return { status: 200, json: { code: 0, data } }
  }
  const connect = async () => {
    const service = createService({ ...store, transport, writeOrigin: origin, ...extra })
    const connection = await service('connect', { url: origin, token: 'dummy-secret' })
    const call = (action, params) =>
      service(action, { session: connection.session, confirmLive: true, ...params })
    return { connection, call, service }
  }
  return { connect, state, sent, store }
}
async function order(call) {
  const [group] = await call('cart')
  const ids = group.goods.map((p) => p.cloud_product_id)
  const supplier = group.supplier_id
  const { addresses, payments } = await call('checkout', { supplier })
  return {
    supplier,
    ids,
    address: addresses[0],
    payment: payments[0],
    requestId: randomUUID(),
    snapshot: snapshot(group, ids),
  }
}

test('主界面从模拟报价到分供应商结算、编辑地址、创建、查询、删除', async () => {
  const store = memory()
  const service = createService(store)
  const m = createModel(service),
    s = m.get
  await m.load(demo)
  assert.equal(s().rows.length, 6)
  await m.add(addPlan(s().rows))
  assert.equal(s().cart.length, 3)
  const g = s().cart[0]
  assert.equal(g.goods[1].quantity, 5)
  await m.changeCart(g.goods[0], 7)
  assert.equal(s().cart[0].goods[0].quantity, 7)
  await m.remove([g.goods[1].cloud_product_id])
  m.patch({ cartPick: [cartKey(g, g.goods[0])] })
  await m.checkout(s().cart[0])
  const id = s().checkout.requestId
  const { shipping_address_id, ...a } = s().checkout.address
  await m.saveAddress({ ...a, name: '模拟乙' })
  assert.equal(s().checkout.address.name, '模拟乙')
  await m.saveAddress({ ...s().checkout.address, name: '模拟丙' })
  m.reviseOrder({ payment: s().checkout.payments[1], message: '模拟' })
  assert.notEqual(s().checkout.requestId, id)
  await m.submit()
  assert.equal(s().tab, 'history')
  const [o] = s().history.list
  assert.equal(o.order_total_fee, '97.60')
  assert.equal(o.receiving_info.name, '模拟丙')
  assert.equal(o.pay_method_name, '现金支付')
  assert.equal(s().cart.length, 2)
  const restored = createService(store)
  assert.equal((await restored('orders', { session: 'demo', keyword: o.order_sn })).total, 1)
  await m.orders({ ...blankFilter(), order_status: '1' })
  assert.equal(s().history.total, 0)
  await m.orders(blankFilter())
  await m.removeOrders([o.order_sn])
  assert.equal(s().history.total, 0)
  await m.call('reset')
  assert.deepEqual(await m.call('cart'), [])
})
test('真实连接默认只读，断开后能力失效，切换清空模拟清单和历史', async () => {
  const { connect, sent, store } = live({ writeOrigin: '' })
  const { call, connection, service } = await connect()
  const m = createModel(service)
  await m.load(demo)
  await m.switchConnection(connection)
  assert.equal(m.get().rows.length, 0)
  assert.equal(m.get().cart.length, 1)
  assert.equal(connection.write, false)
  for (const action of ['add', 'quantity', 'remove', 'address', 'submit', 'delete', 'reset', 'resolve'])
    await assert.rejects(call(action), /仅允许查询/)
  assert.ok(sent.every((r) => r.method === 'GET'))
  assert.equal(store.files.size, 0)
  assert.ok(!JSON.stringify(m.get()).includes('dummy-secret'))
  await m.switchConnection(demo)
  await assert.rejects(call('cart'), /过期/)
})
test('真实写入需要确认，删除另行控制，禁止跨页删除', async () => {
  const { connect } = live()
  const { call } = await connect()
  await assert.rejects(call('quantity', { id: 1000, quantity: 2, confirmLive: false }), /确认实际/)
  await assert.rejects(call('delete', { sns: ['P1'], filter: {} }), /未开启/)
  const store = memory()
  store.save('demo', {
    ...startDemo(),
    orders: Array.from({ length: 21 }, (_, i) => ({ order_sn: 'P' + i, created_at: blankFilter().end_time })),
  })
  const m = createModel(createService(store))
  await m.load(demo)
  m.patch({ orderPick: ['P1'] })
  await m.orders({ page: 2 })
  assert.deepEqual(m.get().orderPick, [])
  assert.equal(m.get().history.list[0].order_sn, 'P20')
  await assert.rejects(m.removeOrders(['P1']), /本页/)
  await assert.rejects(m.call('delete', { sns: ['P1'], filter: { page: 2 } }), /本页/)
})
test('订单确认后商品、地址或付款变化均终止，避免过期提交', async () => {
  const { connect, sent, state } = live()
  const { call } = await connect()
  const input = await order(call)
  state.cart[1000] = 7
  await assert.rejects(call('submit', input), /购物车/)
  state.cart[1000] = 6
  await assert.rejects(call('submit', { ...input, address: { ...input.address, name: '变化' } }), /收货信息/)
  await assert.rejects(call('submit', { ...input, payment: { pay_method_id: 77 } }), /付款/)
  assert.ok(sent.every((r) => r.method === 'GET'))
})
test('同时提交相同请求与重启后重试只发送一次，不传客户端金额、数量或批号', async () => {
  const { connect, sent, store } = live()
  const { call } = await connect()
  const input = await order(call)
  const [a, b] = await Promise.all([call('submit', input), call('submit', input)])
  assert.ok(a.orderId)
  assert.deepEqual(a, b)
  const again = await connect()
  assert.deepEqual(await again.call('submit', input), a)
  await assert.rejects(again.call('submit', { ...input, message: 'changed' }), /内容已变化/)
  const posts = sent.filter((r) => r.method === 'POST')
  assert.equal(posts.length, 1)
  assert.deepEqual(posts[0].body, {
    supplier_id: 1,
    cloud_product_ids: [1000],
    address_id: 1,
    pay_method_id: 1,
    message: '',
    platform_type: 1,
    use_stock: 1,
    request_id: input.requestId,
  })
  assert.doesNotMatch(JSON.stringify([...store.files]), /dummy-secret|模拟收货人/)
})
test('缺货、回执不完整、超时均持久化待核实并阻止自动再提交', async () => {
  for (const data of [
    {},
    { main_order_id: 1, not_enough: [1000] },
    { main_order_id: 1, cloud_product_ids: [23] },
    { main_order_id: 1, address_id: 3 },
    null,
  ]) {
    const { connect, sent } = live({
      submit: async () => {
        if (!data) throw Error('dummy-secret')
        return { status: 200, json: { code: 0, data } }
      },
    })
    const { call } = await connect()
    const input = await order(call)
    const result = await call('submit', input)
    assert.equal(result.pending.id, input.requestId)
    assert.ok(!result.orderId)
    const next = await connect()
    assert.equal((await next.call('info')).pending.id, input.requestId)
    await assert.rejects(next.call('submit', { ...input, requestId: randomUUID() }), /待核实/)
    await assert.rejects(next.call('resolve', { requestId: input.requestId }), /核对/)
    await next.call('resolve', { requestId: input.requestId, checked: true })
    assert.equal((await next.call('info')).pending, null)
    await assert.rejects(next.call('submit', input), /人工核实/)
    assert.equal(sent.filter((r) => r.method === 'POST').length, 1)
  }
})
test('RPC 只接受本机同源请求并隐藏非业务异常', async () => {
  async function rpc({ address = '127.0.0.1', site = 'same-origin', method = 'POST', action = 'info' } = {}) {
    const req = Readable.from([Buffer.from(JSON.stringify({ action, params: { session: 'demo' } }))])
    Object.assign(req, {
      socket: { remoteAddress: address },
      headers: { 'content-type': 'application/json', 'x-yesgo-purchase': '1', 'sec-fetch-site': site },
      method,
    })
    const res = {
      writeHead(status, headers) {
        this.status = status
        this.headers = headers
      },
      end(body) {
        this.body = JSON.parse(body)
      },
    }
    await route(async (a) => {
      if (a !== 'info') throw Error('dummy-secret')
      return { mode: 'demo' }
    }).handler(req, res)
    return res
  }
  assert.equal((await rpc()).body.result.mode, 'demo')
  assert.equal((await rpc({ address: '192.0.2.1' })).status, 403)
  assert.equal((await rpc({ site: 'cross-site' })).status, 403)
  assert.equal((await rpc({ method: 'GET' })).status, 405)
  assert.doesNotMatch((await rpc({ action: 'other' })).body.error, /dummy-secret/)
})
