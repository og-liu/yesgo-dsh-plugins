import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bulkTargets, createOperations } from '../src/operations.js'
import { snapshot } from '../src/market.js'
import { fixtureCatalog } from './fixture.mjs'

const [base] = fixtureCatalog().items
const item = (title, kind = 'plugin') => ({ ...base, title, name: '@yesgo-dsh/' + title, kind })
const ok = (value) => ({ ok: true, value })
const installed = ({ name, version }, extra) => ({
  name, version, installed: true, enabled: true, removable: true, availability: 'profile',
  source: name + '@' + version, update: 'registry', ...extra,
})
const older = (row) => installed({ ...row, version: '0.1.5' })
const applied = { application: 'applied' }

function manager(bundles) {
  return {
    listBundles: () => ok(bundles),
    listVersions: () => ok({ status: 'listed', installed: '0.1.5', versions: [{ version: base.version, bundle: true }] }),
    inspect: (spec) => ok({ name: spec.split('@0.')[0], version: base.version, kind: 'registry', status: 'accepted', bundle: true }),
  }
}

test('bulk actions use a whole tab once per package, not just the first 12 cards', async () => {
  const items = Array.from({ length: 15 }, (_, i) => item('p' + i))
  items.push(item('staff1', 'staff'), item('data1', 'data'))
  const api = manager([older(items[13]), installed(items[14], { enabled: false }), older(items[15])])
  const { rows } = await snapshot(api, items)
  const group = bulkTargets('plugin', [...rows, rows[13]])
  assert.deepEqual(group.安装, rows.slice(0, 13))
  assert.deepEqual(group.更新, [rows[13]])
  assert.deepEqual(group.卸载, [rows[13], rows[14]])
  assert.deepEqual(bulkTargets('staff', rows), { 更新: [rows[15]], 安装: [], 卸载: [rows[15]] })
  assert.equal(bulkTargets('mine', rows), null)
  assert.equal(bulkTargets('data', rows), null)
  assert.deepEqual(bulkTargets('staff', []), { 更新: [], 安装: [], 卸载: [] })
})

test('local, untrusted, read-only and conflicting packages are excluded, stale badges cannot update', async () => {
  const items = ['local', 'foreign', 'protected', 'conflict', 'stale'].map((name) => item(name))
  items[3].conflicts = ['old-package']
  const api = manager([
    installed(items[0], { source: 'link:./dev' }),
    installed(items[1], { source: 'git:other' }),
    { ...older(items[2]), readOnlyReason: 'management-required' },
    { name: 'old-package', installed: true },
    { ...older(items[4]), removable: false },
  ])
  api.listVersions = () => ({ ok: false })
  const { rows } = await snapshot(api, items)
  rows[4].lastUpdate = true
  assert.deepEqual(bulkTargets('plugin', rows), { 更新: [], 安装: [], 卸载: [] })
})

async function batch(api, items, action) {
  const { rows } = await snapshot(api, items)
  const state = { items, rows, verified: true }
  const store = {
    read: () => state,
    async refresh() { state.rows = (await snapshot(api, items)).rows },
  }
  const operations = createOperations(api, store)
  const notices = []
  operations.subscribe(() => notices.push(operations.read()))
  const requests = bulkTargets('plugin', rows)[action].map((row) => ({ row, action }))
  await operations.run(requests)
  return { notices, result: operations.read(), rows: state.rows }
}

for (const action of ['安装', '更新', '卸载']) {
  test(action + ' runs sequentially, reports its own result and refreshes inventory', async () => {
    const items = [item('one'), item('two')]
    const bundles = action === '安装' ? [] : items.map(older)
    const api = manager(bundles)
    const calls = []
    let active = false
    const write = async (name) => {
      assert.equal(active, false)
      active = true
      await Promise.resolve()
      calls.push(name)
      const i = bundles.findIndex((b) => b.name === name)
      if (i >= 0) bundles.splice(i, 1)
      if (action !== '卸载') bundles.push(installed(items.find((x) => x.name === name)))
      active = false
      return ok(action === '更新' ? { result: applied } : applied)
    }
    api.installBundle = (_, { expected }) => write(expected.name)
    api.updateBundle = api.removeBundle = write
    const { notices, result, rows } = await batch(api, items, action)
    assert.deepEqual(calls, items.map((r) => r.name))
    assert.match(notices[0].text, /1\/2/)
    assert.match(notices[1].text, /2\/2/)
    assert.deepEqual(result, { kind: 'success', text: '2 个插件已全部' + action })
    assert.deepEqual(bulkTargets('plugin', rows)[action], [])
  })
}

test('a changed package is skipped, failures keep recovery and restart guidance, later removals proceed', async () => {
  const items = [item('first'), item('changed'), item('failed'), item('last')]
  const bundles = items.map((row) => installed(row))
  const api = manager(bundles)
  const calls = []
  api.removeBundle = (name) => {
    calls.push(name)
    if (name === items[0].name) {
      bundles[1].source = 'link:./dev'
      return ok({ application: 'restart-required' })
    }
    if (name === items[2].name) {
      bundles[2].enabled = false
      throw Error('移除失败')
    }
    return ok(applied)
  }
  const { result } = await batch(api, items, '卸载')
  assert.deepEqual(calls, [items[0].name, items[2].name, items[3].name])
  assert.equal(result.kind, 'error')
  assert.match(result.text, /卸载成功 2 个，失败 2 个.*重启 DSH/)
  assert.match(result.text, /changed · 卸载失败，插件状态已变化/)
  assert.match(result.text, /failed · 卸载失败，移除失败\n插件仍已安装.*启用/)
})
