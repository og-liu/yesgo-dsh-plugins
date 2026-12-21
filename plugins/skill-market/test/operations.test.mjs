import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOperations } from '../src/operations.js'
import { fixtureCatalog } from './fixture.mjs'
import { classify } from '../src/market.js'

const ok = (value) => ({ ok: true, value })
function setup(removeBundle) {
  const [item] = fixtureCatalog().items
  const b = {
    name: item.name, version: item.version, installed: true, enabled: true,
    removable: true, source: item.name + '@' + item.version, availability: 'profile', update: 'registry',
  }
  const row = classify(item, [b])
  const actions = [{ row, action: '卸载' }]
  const store = { read: () => ({ verified: true, items: [item] }), refresh: async () => {} }
  const api = { listBundles: () => ok([b]), removeBundle }
  return { operations: createOperations(api, store), actions, store }
}

test('copy feedback uses the shared notice without clearing later errors or covering progress', async () => {
  const { operations, actions } = setup(() => ok({ application: 'applied' }))
  operations.notify('已复制')
  const success = operations.read()
  assert.deepEqual(success, { kind: 'success', text: '已复制' })
  operations.notify('删除失败', 'error')
  operations.dismiss(success)
  assert.equal(operations.read().kind, 'error')
  const running = operations.run(actions)
  operations.notify('已生成压缩包')
  assert.equal(operations.read().busy, true)
  await running
})

test('active operation survives navigation, blocks double submission and ignores stale dismissal', async () => {
  let calls = 0
  const { operations, actions } = setup(() => {
    calls++
    return ok({ application: 'applied' })
  })
  const notices = []
  const off = operations.subscribe(() => notices.push(operations.read()))
  const first = operations.run(actions)
  assert.equal(operations.read().action, '卸载')
  operations.dismiss(operations.read())
  assert.equal(operations.read().busy, true)
  const duplicate = operations.run(actions)
  off()
  await Promise.all([first, duplicate])
  assert.equal(calls, 1)
  assert.equal(notices.length, 1)
  const result = operations.read()
  assert.equal(result.kind, 'success')
  assert.match(result.text, /品牌配置 · 卸载完成/)
  await operations.run(actions)
  operations.dismiss(result)
  assert.equal(operations.read().kind, 'success')
  operations.dismiss(operations.read())
  assert.equal(operations.read(), null)
})
test('restart guidance and failed items cannot be mistaken for a transient success', async () => {
  const { operations, actions } = setup(() => ok({ application: 'restart-required' }))
  await operations.run(actions)
  assert.equal(operations.read().kind, 'warning')
  assert.match(operations.read().text, /重启 DSH/)
  const failed = setup(() => { throw Error('网络异常') })
  await failed.operations.run(failed.actions)
  assert.equal(failed.operations.read().kind, 'error')
  assert.match(failed.operations.read().text, /品牌配置 · 卸载失败，网络异常/)
})

test('a partial uninstall offers recovery only after DSH confirms the plugin is disabled', async () => {
  const { operations, actions, store } = setup(() => { throw Error('移除失败') })
  const current = { ...actions[0].row, enabled: false, canEnable: true }
  const state = store.read()
  store.read = () => state
  store.refresh = async () => { state.rows = [current] }
  await operations.run(actions)
  assert.match(operations.read().text, /仍已安装.*「启用」/)
  store.refresh = async () => { state.verified = false }
  await operations.run(actions)
  assert.doesNotMatch(operations.read().text, /「启用」/)
})
