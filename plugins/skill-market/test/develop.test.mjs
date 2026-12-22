import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtureCatalog } from './fixture.mjs'
import { draft, exportDirectory, exportSuffix, fromRelease, hash, safePath, sourceFiles, starter, validDirectory } from '../src/drafts.js'
import { catalog, fetchCatalog } from '../src/market.js'

const fixture = fixtureCatalog()
const brand = catalog(fixture)[0]
test('ZIP uses the repository directory and actual manifest version', () => {
  const pkg = { name: '@yesgo-dsh/alias', version: '0.2.0', repository: { directory: 'plugins/customer-followup' } }
  assert.equal(exportDirectory(pkg, { directory: 'brand' }) + exportSuffix(pkg.version), 'brand-v0.2.0.zip')
  assert.equal(exportDirectory(pkg), 'customer-followup')
  assert.equal(exportDirectory({ name: pkg.name }), 'alias')
  assert.equal(exportDirectory({ name: '@yesgo-dsh/plugin-123-456', repository: { directory: 'plugins/plugin-123-456' } }), '')
  assert.equal(exportSuffix('0.1.0-rc.1'), '-v0.1.0-rc.1.zip')
  assert.throws(() => exportSuffix('1.2.3/../other'), /版本号/)
  for (const value of ['../brand', '客户', 'A', '123', 'com1', 'plugin-23-45', 'x'.repeat(65)])
    assert.equal(validDirectory(value), false)
})

// Keep historical test inputs independent of later edits in plugins/brand.
const cached = {}
function manifest(version) {
  return JSON.stringify({ name: brand.name, version, dsh: { bundle: { patch: './cordis.patch.yml' } } })
}
for (const version of ['0.1.3', brand.version]) {
  const files = {}
  for (const [path, text] of Object.entries({
    'package.json': manifest(version),
    'README.md': 'Read me',
    'index.js': 'export function apply() {}',
  })) {
    const data = Buffer.from(text)
    files[path] = await hash(data)
    if (version === brand.version) cached[files[path]] = data.toString('base64')
  }
  brand.sources[version].files = files
}
const toFiles = (map) =>
  Object.entries(map).map(([path, data]) => ({
    webkitRelativePath: 'copy/' + path,
    size: data.length,
    arrayBuffer: async () => data,
  }))
test('download, edit and reimport track modified, deleted and added files without uploading', async () => {
  const copy = await fromRelease(brand, cached)
  const files = sourceFiles(copy)
  assert.deepEqual((await draft(toFiles(files), [brand])).changes, [])
  files['index.js'] = Buffer.from('updated')
  files['extra.js'] = Buffer.from('added')
  delete files['README.md']
  const updated = await draft(toFiles(files), [brand])
  assert.deepEqual(updated.changes.sort(), ['修改 index.js', '新增 extra.js', '删除 README.md'].sort())
  assert.equal(updated.base.commit, brand.commit)
  assert.equal(updated.contents['yesgo-base.json'], undefined)
  await assert.rejects(draft(toFiles(files), []), /不匹配/)
})
test('edit copies only the latest market version, using its pinned source and file hashes', async () => {
  let count = 0
  const partial = { ...cached }
  delete partial[brand.sources[brand.version].files['package.json']]
  const copy = await fromRelease({ ...brand, current: brand.version }, partial, async (url, opts) => {
    assert.equal(opts.credentials, 'omit')
    assert.equal(
      url,
      'https://raw.githubusercontent.com/og-liu/yesgo-dsh-plugins/' +
        brand.commit +
        '/plugins/brand/package.json',
    )
    count++
    return new Response(manifest(brand.version))
  })
  assert.equal(count, 1)
  assert.equal(copy.version, brand.version)
  assert.equal(copy.base.commit, brand.commit)
  await assert.rejects(
    fromRelease(brand, {}, async () => new Response('corrupt')),
    /校验失败/,
  )
  await assert.rejects(fromRelease({ ...brand, withdrawn: true }, cached), /无法复制/)
})
test('an update discovered on refresh blocks copying before any download or cache read', async () => {
  const old = { ...brand, installed: true, current: '0.1.3' }
  const request = async () => assert.fail('should not download')
  await assert.rejects(fromRelease({ ...old, action: '更新' }, {}, request), /请先更新/)
  await assert.rejects(fromRelease({ ...old, status: '检查失败' }, cached, request), /不一致/)
  assert.equal((await fromRelease({ ...brand, installed: false }, cached, request)).version, brand.version)
})
test('no fallback to historical sources, but earlier downloaded work can still be imported', async () => {
  const previous = '0.1.3'
  const item = { ...brand, current: previous, sources: { [previous]: brand.sources[previous] } }
  await assert.rejects(fromRelease(item, cached, async () => assert.fail('unexpected request')), /最新版暂时无法复制/)
  const base = { name: brand.name, version: previous, commit: item.sources[previous].commit }
  const imported = await draft(toFiles({
    'package.json': Buffer.from(manifest(previous)),
    'yesgo-base.json': Buffer.from(JSON.stringify(base)),
  }), [brand])
  assert.deepEqual(imported.base, base)
})
test('starter is private with the exact icon, clean package ID and install patch', async () => {
  const logo = readFileSync(new URL('../assets/default-logo.png', import.meta.url))
  const copy = starter('sample', '样例', logo)
  const pkg = JSON.parse(new TextDecoder().decode(copy.contents['package.json']))
  assert.equal(pkg.private, true)
  assert.equal(pkg.icon, pkg.exports['./icon'])
  assert.equal(copy.contents[pkg.exports['./icon'].slice(2)], logo)
  assert.equal((await draft(toFiles(copy.contents))).name, '@yesgo-dsh/sample')
  for (const slug of ['../xx', 'hello/world', 'Upper', 'a\nb', '-'])
    assert.throws(() => starter(slug, 'title', logo))
})
test('unsafe paths, credentials and misleading base records are rejected', async () => {
  for (const path of [
    '../a.js',
    'a/./b.js',
    'a//b.js',
    'constructor/a.js',
    'credentials.json',
    '/a.js',
    'dir\\a.js',
    'yesgo-delivery.json',
    'a/.env',
  ])
    assert.equal(safePath(path), false)
  const copy = await fromRelease(brand, cached)
  copy.base.commit = '0'.repeat(40)
  await assert.rejects(draft(toFiles(sourceFiles(copy)), [brand]), /不匹配/)
})
test('catalog refresh is read-only and cannot silently lose entries or rewrite source history', async () => {
  const fetchData = (data) =>
    fetchCatalog('https://example.invalid/', [brand], async (_, opts) => {
      assert.equal(opts.credentials, 'omit')
      return Response.json(data)
    })
  const next = structuredClone(fixture)
  next.items[0].withdrawn = true
  assert.equal((await fetchData(next))[0].withdrawn, true)
  await assert.rejects(fetchData({ schema: 1, items: [] }), /历史/)
  next.items[0].sources['0.1.3'].files['index.js'] = '0'.repeat(64)
  await assert.rejects(fetchData(next), /替换/)
  next.items[0].sources['0.1.3'].files['../a.js'] = '0'.repeat(64)
  await assert.rejects(fetchData(next), /无效/)
})

test('new plugin web entry registers a sidebar item and a page without running user input', () => {
  const title = '客户 "助手" ${x} `'
  const newPlugin = starter('followup', title, new Uint8Array(), '只在开场出现')
  const read = path => new TextDecoder().decode(newPlugin.contents[path])
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.version, '0.1.0')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(JSON.parse(read('locale/zh.json')).meta.title, title)
  assert.ok(newPlugin.contents['docs/DETAIL.md'])
  for (const path in newPlugin.contents) assert.doesNotMatch(read(path), /只在开场出现/)
  const slots = {}
  const loader = { load({ id, factory }) {
    assert.equal(id, pkg.name)
    const plugin = factory(() => ({ createElement: (tag, props, ...children) => ({ tag, children }) }))
    plugin.apply({ slots: {
      inject: (_, register) => register(),
      register: (info, render) => { slots[info.name] = { ...info, render } },
    } })
  } }
  new Function('window', read('client.js'))({ __ModuleLoader__: loader })
  assert.equal(slots['sidebar.panellist'].id, pkg.name)
  assert.equal(slots['sidebar.panellist'].label(), title)
  assert.equal(slots.main.key, pkg.name)
  assert.equal(slots.main.render().children[0].children[0], title)
})
