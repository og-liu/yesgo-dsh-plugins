import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('DSH displays localized brand settings titles and the same icon for package and component', () => {
  assert.equal(JSON.parse(read('locale/zh.json')).meta.title, '品牌配置')
  assert.equal(JSON.parse(read('locale/en.json')).meta.title, 'YesGo Brand Settings')
  assert.equal(pkg.icon, './assets/default-logo.png')
  assert.equal(pkg.exports['./icon'], pkg.icon)
  assert.ok(pkg.files.includes(pkg.icon.slice(2)))
})

test('Cordis and client module resolve the scoped package', () => {
  assert.equal(pkg.name, '@yesgo-dsh/brand')
  const patch = read(pkg.dsh.bundle.patch)
  assert.ok(patch.includes("name: '" + pkg.name + "'"))
  assert.match(patch, /id: ui-brand-official\s+disabled: true/)
  let module
  const requests = []
  runInNewContext(read(pkg.exports['./client']), {
    window: { __ModuleLoader__: { load: value => { module = value } } },
    fetch: async url => {
      requests.push(url)
      return { json: async () => ({ ok: false }) }
    },
  })
  assert.equal(module.id, pkg.name)
  const plugin = module.factory(name => {
    assert.equal(name, 'react')
    return {}
  })
  const slots = []
  plugin.apply({ slots: {
    inject: (_, register) => register(),
    register: ({ name }, component) => {
      assert.equal(typeof component, 'function')
      slots.push(name)
    },
  } })
  assert.deepEqual(slots.sort(), [
    'conversation.hero.brand.mark', 'settings.section', 'settings.section.icon',
    'sidebar.brand.mark', 'sidebar.brand.name',
  ])
  assert.deepEqual(requests, ['/yesgo-brand/get'])
})
