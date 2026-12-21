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

test('初次打开空白，不发出请求，旧会话和重置动作都不可用', async () => {
  const { m, service } = client(() => assert.fail('unexpected request'))
  assert.equal(m.get().connection.session, null)
  assert.equal(m.get().connection.write, false)
  assert.deepEqual(m.get().rows, [])
  assert.deepEqual(m.get().cart, [])
  assert.equal(m.get().history, null)
  m.go('history')
  assert.equal(m.get().tab, 'quote')
  for (const action of ['info', 'reset', 'cart', 'orders', 'submit'])
    await assert.rejects(service(action, { session: 'demo' }), /过期/)
  await assert.rejects(m.connect(origin, ''), /Token/)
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
