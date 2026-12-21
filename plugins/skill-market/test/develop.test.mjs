import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { draft, fromRelease, hash, safePath, sourceFiles, starter } from '../src/drafts.js'
import { catalog, fetchCatalog } from '../src/market.js'

const preview = JSON.parse(readFileSync(new URL('../preview.json', import.meta.url)))
const [brand] = catalog(preview)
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
  const copy = await fromRelease(brand, brand.version, cached)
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
test('pinned history version validates each remote file and package', async () => {
  let count = 0
  const older = await fromRelease(brand, '0.1.3', cached, async (url, opts) => {
    assert.equal(opts.credentials, 'omit')
    assert.equal(
      url,
      'https://raw.githubusercontent.com/og-liu/yesgo-dsh-plugins/' +
        brand.sources['0.1.3'].commit +
        '/plugins/brand/package.json',
    )
    count++
    return new Response(manifest('0.1.3'))
  })
  assert.equal(count, 1)
  assert.equal(older.version, '0.1.3')
  await assert.rejects(
    fromRelease(brand, brand.version, {}, async () => new Response('corrupt')),
    /校验失败/,
  )
  await assert.rejects(fromRelease({ ...brand, withdrawn: true }, brand.version, cached), /未提供源码/)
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
  const copy = await fromRelease(brand, brand.version, cached)
  copy.base.commit = '0'.repeat(40)
  await assert.rejects(draft(toFiles(sourceFiles(copy)), [brand]), /不匹配/)
})
test('catalog refresh is read-only and cannot silently lose entries or rewrite source history', async () => {
  const fetchData = (data) =>
    fetchCatalog('https://example.invalid/', [brand], async (_, opts) => {
      assert.equal(opts.credentials, 'omit')
      return Response.json(data)
    })
  const next = structuredClone(preview)
  next.items[0].withdrawn = true
  assert.equal((await fetchData(next))[0].withdrawn, true)
  await assert.rejects(fetchData({ schema: 1, items: [] }), /历史/)
  next.items[0].sources['0.1.3'].files['index.js'] = '0'.repeat(64)
  await assert.rejects(fetchData(next), /替换/)
  next.items[0].sources['0.1.3'].files['../a.js'] = '0'.repeat(64)
  await assert.rejects(fetchData(next), /无效/)
})
