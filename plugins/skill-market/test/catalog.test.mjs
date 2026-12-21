import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generate } from '../generate-catalog.mjs'
import { fixtureCatalog } from './fixture.mjs'
import { id } from '../src/market.js'
const brand = '@yesgo-dsh/brand'
const sample = '@yesgo-dsh/sample'
const pkg = (name, version) => ({
  name,
  version,
  dsh: { bundle: { patch: './cordis.patch.yml' } },
  description: name,
})
function registry(records) {
  return async (path) => {
    if (path === '/-/org/yesgo-dsh/package') return { [id]: 'write', '@other/group': 'write', ...records }
    const name = path.slice(1).replace('%2f', '/')
    const record = records[name]
    if (!record) throw Error('missing package ' + name)
    return {
      name,
      'dist-tags': { latest: record.version },
      versions: {
        [record.version]: record,
        '1.0.0-beta.1': pkg(name, '1.0.0-beta.1'),
        '9.0.0': pkg(name, '9.0.0'),
      },
    }
  }
}
test('npm latest discovers new DSH plugins and upgrades old entries without changing pinned history', async () => {
  const old = fixtureCatalog()
  const get = registry({
    [brand]: pkg(brand, '0.1.7'),
    [sample]: {
      ...pkg(sample, '1.0.0'),
      yesgo: { title: '助手', kind: 'staff', category: '售后', order: 1 },
    },
    '@yesgo-dsh/library': { ...pkg('@yesgo-dsh/library', '1.0.0'), dsh: null },
    '@yesgo-dsh/beta': pkg('@yesgo-dsh/beta', '1.2.0-beta.1'),
  })
  const source = { commit: 'c'.repeat(40), files: { 'package.json': 'e'.repeat(64) } }
  const resolve = async (p) => (p.name === brand ? source : undefined)
  const result = await generate(old, get, resolve)
  assert.deepEqual(
    result.items.map((i) => i.name),
    [sample, brand],
  )
  const [a, b] = result.items
  assert.deepEqual([a.kind, a.category, a.title, a.history], ['staff', '售后', '助手', ['1.0.0']])
  assert.equal(a.sources, undefined)
  assert.equal(b.version, '0.1.7')
  assert.deepEqual(b.sources, { ...old.items[0].sources, '0.1.7': source })
  assert.deepEqual(await generate(result, get, resolve), result)
})
test('registry failures do not erase the last good index; deprecation retains history', async () => {
  const old = fixtureCatalog()
  await assert.rejects(
    generate(old, async () => ({})),
    /不完整/,
  )
  await assert.rejects(generate(old, registry({})), /missing/)
  const res = await generate(old, registry({ [brand]: { ...pkg(brand, '0.1.6'), deprecated: 'retired' } }))
  assert.deepEqual(res.items[0], { ...old.items[0], withdrawn: true })
})
