import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  mkdirSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanLegacyData } from '../index.js'
import { createService } from '../host/service.js'
import { createModel } from '../src/model.js'

const origin = 'https://example.invalid'
const denied = { status: 401, json: { code: 40100 } }
const ok = { status: 200, json: { code: 0, data: { list: [], total: 0 } } }
function client(transport) {
  const service = createService({ load: () => null, save: () => assert.fail('unexpected write'), transport })
  return { service, m: createModel(service) }
}

test('首次进入可自由切换三个页签，未配置时不请求平台，旧会话和重置动作不可用', async () => {
  const { m, service } = client(() => assert.fail('unexpected request'))
  assert.equal(m.get().connection.session, null)
  assert.equal(m.get().connection.write, false)
  assert.deepEqual(m.get().rows, [])
  assert.deepEqual(m.get().cart, [])
  assert.equal(m.get().history, null)
  for (const tab of ['cart', 'history', 'quote']) {
    await m.go(tab)
    assert.equal(m.get().tab, tab)
    assert.equal(m.get().modal, null)
    assert.equal(m.get().error, '')
  }
  for (const action of ['info', 'reset', 'cart', 'orders', 'submit'])
    await assert.rejects(service(action, { session: 'demo' }), /过期/)
  await assert.rejects(m.connect(origin, ''), /Token/)
})
test('填写清单后再配置，取消、连接失败和首次成功都保留草稿，不自动询价', async () => {
  const calls = []
  const { m } = client((url) => {
    calls.push(url.pathname.split('/').at(-1))
    return url.searchParams.get('token') === 'invalid' ? denied : ok
  })
  const manual = { type: 'manual', draft: [{ standard_name: '甲', quantity: '5' }] }
  assert.equal(m.requireConnection(manual), false)
  assert.equal(m.get().modal.type, 'config')
  m.open(null)
  assert.deepEqual(m.get().modal, manual)
  assert.equal(calls.length, 0)
  m.requireConnection(manual)
  await assert.rejects(m.connect(origin, 'invalid'), /鉴权/)
  assert.deepEqual(m.get().modal.resumeModal, manual)
  await m.connect(origin, 'valid')
  assert.deepEqual(m.get().modal, manual)
  assert.equal(m.requireConnection(), true)
  assert.deepEqual(calls, ['cart', 'cart', 'purchase-orders'])
  await m.connect(origin, 'other')
  assert.equal(m.get().modal, null)
})
test('从购物车或采购历史配置成功后留在原页，取消时不会误开手写', async () => {
  for (const tab of ['cart', 'history']) {
    const { m } = client(() => ok)
    m.go(tab)
    assert.equal(m.requireConnection(), false)
    m.open(null)
    assert.equal(m.get().modal, null)
    m.requireConnection()
    await m.connect(origin, 'valid')
    assert.equal(m.get().tab, tab)
    assert.equal(m.get().modal, null)
  }
})
test('鉴权失败、响应异常或网络超时均保持未连接', async () => {
  for (const [response, pattern] of [
    [denied, /鉴权/],
    [{ status: 200, json: { code: 0 } }, /列表/],
    [null, /超时/],
  ]) {
    const { m } = client(() => {
      if (!response) throw Error('private')
      return response
    })
    await assert.rejects(m.connect(origin, 'secret'), pattern)
    assert.deepEqual(m.get(), createModel().get())
  }
})
test('切换前先验证购物车，成功后释放旧会话并清空报价，令牌过期后清屏', async () => {
  const log = []
  let expired = false
  const { m, service } = client((url, method) => {
    log.push([method, url.pathname.split('/').at(-1)])
    return expired || url.searchParams.get('token') === 'invalid' ? denied : ok
  })
  await m.connect(origin, 'first')
  assert.deepEqual(log, [
    ['GET', 'cart'],
    ['GET', 'purchase-orders'],
  ])
  const session = m.get().connection.session
  m.patch({ rows: [{ index: 1 }], cartPick: ['1:2'] })
  await assert.rejects(m.connect(origin, 'invalid'), /鉴权/)
  assert.equal(m.get().connection.session, session)
  assert.equal(m.get().rows.length, 1)
  await m.connect(origin, 'second')
  assert.equal(m.get().rows.length, 0)
  assert.deepEqual(m.get().cartPick, [])
  assert.equal(m.get().connection.mode, 'live')
  await assert.rejects(service('info', { session }), /过期/)
  expired = true
  await assert.rejects(m.reloadCart(), /鉴权/)
  assert.deepEqual(m.get(), createModel().get())
})
test('同一标签页仅凭会话编号恢复，重新读取权限和数据。断开、过期或取消记住后清除编号', async () => {
  const saved = new Map()
  const storage = {
    getItem: (k) => saved.get(k),
    setItem: (k, v) => saved.set(k, v),
    removeItem: (k) => saved.delete(k),
  }
  const calls = []
  const { service } = client((url, method) => {
    assert.equal(method, 'GET')
    calls.push(url.pathname.split('/').at(-1))
    return ok
  })
  const first = createModel(service, storage)
  await first.restore()
  assert.equal(calls.length, 0)
  await first.connect(origin, 'secret', true)
  assert.deepEqual([...saved.values()], [first.get().connection.session])
  const next = createModel(service, storage)
  await next.restore()
  assert.equal(next.get().connection.write, false)
  assert.equal(next.get().connection.url, first.get().connection.url)
  assert.deepEqual(calls, ['cart', 'purchase-orders', 'cart', 'purchase-orders'])
  next.setRetention(false)
  assert.equal(saved.size, 0)
  assert.equal(next.get().connection.mode, 'live')
  next.setRetention(true)
  assert.equal(saved.size, 1)
  await next.disconnect()
  assert.equal(saved.size, 0)
  await next.connect(origin, 'secret', true)
  await next.connect(origin, 'second')
  assert.equal(saved.size, 0)
  await next.connect(origin, 'secret', true)
  const restarted = createModel(client(() => assert.fail('expired session')).service, storage)
  await restarted.restore()
  assert.equal(saved.size, 0)
  assert.match(restarted.get().error, /过期/)
  assert.equal(restarted.get().connection.mode, 'disconnected')
})
test('拒绝浏览器存储时可以手动连接和断开', async () => {
  const denied = () => {
    throw new Error('storage unavailable')
  }
  const m = createModel(client(() => ok).service, { getItem: denied, setItem: denied, removeItem: denied })
  await m.restore()
  await m.connect(origin, 'test', true)
  assert.equal(m.get().connection.mode, 'live')
  assert.equal(m.get().connection.retained, false)
  assert.match(m.get().notice, /刷新后需重新配置/)
  await m.disconnect()
  assert.equal(m.get().connection.mode, 'disconnected')
})
test('升级只清理旧版本的本机测试文件，保留正式订单日志、其他文件和符号链接', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'purchase-upgrade-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'purchase')
  cleanLegacyData(dir)
  mkdirSync(dir)
  const keep = [
    'order-' + 'f'.repeat(64) + '.json',
    'demo.json.backup',
    'other.json',
    'order-demo.json.tmp-a',
  ]
  for (const file of [...keep, 'demo.json', 'order-demo.json', 'demo.json.tmp-22', 'order-demo.json.tmp-2'])
    writeFileSync(join(dir, file), 'unchanged')
  symlinkSync(dir, join(root, 'alias'))
  cleanLegacyData(join(root, 'alias'))
  assert.equal(readdirSync(dir).length, keep.length + 4)
  symlinkSync(join(dir, keep[0]), join(dir, 'demo.json.tmp-9'))
  cleanLegacyData(dir)
  cleanLegacyData(dir)
  assert.deepEqual(readdirSync(dir).sort(), [...keep, 'demo.json.tmp-9'].sort())
  for (const file of keep) assert.equal(readFileSync(join(dir, file), 'utf8'), 'unchanged')
})
