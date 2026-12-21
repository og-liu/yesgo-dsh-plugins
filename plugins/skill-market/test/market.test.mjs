import { fixtureCatalog } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { id, catalog, classify, newer, snapshot, change } from '../src/market.js'
import { draft } from '../src/drafts.js'
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)))
const [item] = catalog(fixtureCatalog())
const old = {
  name: item.name,
  version: '0.1.3',
  source: item.name + '@0.1.3',
  update: 'registry',
  enabled: true,
  installed: true,
  availability: 'profile',
  removable: true,
}
const ok = (value) => ({ ok: true, value })
const version = { version: item.version, bundle: true }
const api = (bundles = [old], v = version) => ({
  listBundles: async () => ok(bundles),
  listVersions: async () => ok({ status: 'listed', installed: old.version, versions: [v] }),
})
const requested = classify(item, [old])
test('package identity and valid published catalog', () => {
  assert.equal(read('../package.json').name, id)
  assert.equal(read('../package.json').publishConfig.access, 'public')
  assert.notEqual(read('../package.json').private, true)
  assert.ok(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8').includes(id))
  assert.ok(catalog(read('../catalog.json')).length)
  assert.deepEqual(catalog({ schema: 1, items: [] }), [])
})
test('bundle and component declare the same packaged icon even with stale exports', () => {
  const pkg = read('../package.json')
  assert.equal(pkg.icon, './assets/default-logo.png')
  assert.equal(pkg.exports['./icon'], pkg.icon)
  assert.ok(pkg.files.includes(pkg.icon.slice(2)))
  const png = readFileSync(new URL('../' + pkg.icon, import.meta.url))
  assert.ok(png.length <= 256 * 1024)
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
})
test('invalid, duplicate, foreign, self and non-exact targets fail closed', () => {
  for (const x of [
    { name: '@other/brand' },
    { name: id },
    { version: 'latest' },
    { history: [] },
    { name: '@yesgo-dsh/../a' },
    { commit: 'main' },
    { directory: '../../' },
  ])
    assert.throws(() => catalog({ schema: 1, items: [{ ...item, ...x }] }))
  assert.throws(() => catalog({ schema: 1, items: [item, item] }))
})
test('discovery comes only from the catalog, not installed names', async () => {
  assert.deepEqual((await snapshot(api(), [])).rows, [])
  const res = await snapshot(api([{ ...old, name: '@other/app' }]), [item])
  assert.equal(res.rows.length, 1)
  assert.equal(res.rows[0].action, '安装')
})
test('newer npm release alone does not authorize an update or downgrade', async () => {
  const x = await snapshot({ listBundles: api().listBundles }, [{ ...item, version: '0.1.3' }])
  assert.equal(x.rows[0].status, '已安装')
  assert.equal(newer('0.1.10', '0.1.9'), true)
  assert.equal(newer('0.1.9', '0.1.10'), false)
  assert.equal(classify({ ...item, version: '0.1.3' }, [{ ...old, version: '0.1.4' }]).action, null)
})
test('refreshing catalog offers an update from brand 0.1.5 and recognizes the target after installation', async () => {
  const installed = (v) => ({ ...old, version: v, source: item.name + '@' + v })
  const previous = installed('0.1.5')
  assert.equal(classify({ ...item, version: previous.version }, [previous]).status, '已安装')
  assert.equal(item.sources[item.version].commit, item.commit)
  const manager = api([previous])
  manager.listVersions = async () =>
    ok({ status: 'listed', installed: previous.version, versions: [version] })
  const [row] = (await snapshot(manager, [item])).rows
  assert.equal(row.status, '可更新')
  assert.equal(row.action, '更新')
  assert.equal(classify(item, [installed(item.version)]).status, '已安装')
})
test('withdrawn entry disappears unless installed, and cannot update', () => {
  const x = { ...item, withdrawn: true }
  assert.equal(classify(x, []), null)
  assert.equal(classify(x, [old]).status, '已下架')
  assert.equal(classify(x, [old]).action, null)
})
test('conflicts, dev links, unknown history and non-registry sources block writes', async () => {
  for (const b of [
    { source: 'file:/manual' },
    { source: 'link:/dev' },
    { source: undefined },
    { version: '1.5.2' },
    { update: 'git' },
    { error: {} },
    { availability: 'missing' },
  ]) {
    const row = classify(item, [{ ...old, ...b }])
    assert.equal(row.action, null)
    assert.equal(row.removable, false)
  }
  assert.equal(classify(item, [{ name: 'yesgo-dsh-brand', enabled: true }]).status, '旧包冲突')
  await assert.rejects(change(api([{ ...old, source: 'link:/dev' }]), item, requested, '更新'), /状态已变化/)
})
test('only a compatible approved target permits update', async () => {
  const row = async (v) => (await snapshot(api([old], v), [item])).rows[0]
  assert.equal((await row(version)).action, '更新')
  for (const x of [
    { deprecated: 'old' },
    { incompatible: {} },
    { bundle: false },
    { prerelease: true },
    { version: '9.9.9' },
  ])
    assert.equal((await row({ ...version, ...x })).action, null)
})
test('read failures never become a fresh or uninstalled status', async () => {
  await assert.rejects(
    snapshot({ listBundles: () => ({ ok: false, error: { message: 'offline' } }) }, [item]),
    /offline/,
  )
  const a = api()
  a.listVersions = async () => {
    throw Error('offline')
  }
  assert.equal((await snapshot(a, [item])).rows[0].status, '检查失败')
})
test('check is read-only, update rechecks live state and uses exact version', async () => {
  let calls = 0
  const a = {
    ...api(),
    updateBundle: (name, v, options) => {
      calls++
      assert.deepEqual([name, v], [item.name, item.version])
      assert.equal(options.approvedBuilds, undefined)
      return ok({ result: { application: 'restart-required' } })
    },
  }
  await snapshot(a, [item])
  assert.equal(calls, 0)
  assert.deepEqual(await change(a, item, requested, '更新'), { restart: true, message: '更新完成，重启 DSH 后生效' })
  assert.equal(calls, 1)
  a.listBundles = () => ok([])
  await assert.rejects(change(a, item, requested, '更新'), /已变化/)
  assert.equal(calls, 1)
})
test('install pins name and version and never grants build approvals', async () => {
  const a = api([])
  a.inspect = async () =>
    ok({ status: 'accepted', kind: 'registry', bundle: true, name: item.name, version: item.version })
  a.installBundle = (spec, options) => {
    assert.equal(spec, item.name + '@' + item.version)
    assert.deepEqual(options.expected, { name: item.name, version: item.version })
    assert.equal(options.saveExact, true)
    assert.equal(options.approvedBuilds, undefined)
    return ok({ pendingBuilds: ['build'] })
  }
  await assert.rejects(change(a, item, classify(item, []), '安装'), /审批/)
})
test('uninstall refusal and restore are reported', async () => {
  const a = api()
  a.removeBundle = () => ok({ application: 'failed', error: { code: 'bundle-in-use' } })
  await assert.rejects(change(a, item, requested, '卸载'), /bundle-in-use/)
  a.updateBundle = () => ok({ restore: { application: 'applied' } })
  await assert.rejects(change(a, item, requested, '更新'), /回退/)
})
test('directory export excludes credentials, dependencies and traversal', async () => {
  const file = (name, data = '') => ({
    webkitRelativePath: 'brand/' + name,
    size: data.length,
    arrayBuffer: async () => Buffer.from(data),
  })
  const pkg = file(
    'package.json',
    JSON.stringify({
      name: item.name,
      version: item.version,
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }),
  )
  const res = await draft([
    pkg,
    ...[
      'index.js',
      '.npmrc',
      '.env',
      'node_modules/a.js',
      '.git/config',
      '../a.js',
      'id_rsa',
      'credentials.json',
      'key.pem',
    ].map((n) => file(n)),
  ])
  assert.deepEqual(Object.keys(res.contents), ['package.json', 'index.js'])
  await assert.rejects(draft([pkg, { ...file('big.png'), size: 99999999 }]), /8 MB/)
})
test('activation uses DSH without reinstalling and rechecks disabled state', async () => {
  const disabled = { ...old, version: item.version, source: item.name + '@' + item.version, enabled: false }
  const row = classify(item, [disabled])
  assert.equal(row.status, '已安装')
  assert.equal(row.canEnable, true)
  assert.equal(row.removable, true)
  let calls = 0
  const manager = {
    ...api([disabled]),
    setBundleEnabled: (name, enabled) => {
      assert.deepEqual([name, enabled], [item.name, true])
      calls++
      return ok({ application: 'applied' })
    },
  }
  assert.equal((await change(manager, item, row, '启用')).message, '启用完成')
  for (const b of [[], [{ ...disabled, enabled: true }], [{ ...disabled, readOnlyReason: 'system' }],
    [{ ...disabled, source: 'link:/dev' }], [{ ...disabled, installed: false }]]) {
    manager.listBundles = () => ok(b)
    await assert.rejects(change(manager, item, row, '启用'), /状态已变化/)
  }
  assert.equal(calls, 1)
})
