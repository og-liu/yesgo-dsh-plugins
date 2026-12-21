import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStore, interval } from '../src/store.js'
import { fixtureCatalog } from './fixture.mjs'

function setup() {
  const data = fixtureCatalog()
  const { name, version } = data.items[0]
  const x = { requests: 0, versions: 0, reads: 0, time: 0, current: '0.1.5', disk: '' }
  const storage = {
    getItem: () => x.disk,
    setItem: (_, s) => {
      x.disk = s
    },
  }
  const ok = (value) => ({ ok: true, value })
  const api = {
    async listBundles() {
      x.reads++
      return ok([
        {
          name,
          version: x.current,
          installed: true,
          availability: 'profile',
          source: name + '@' + x.current,
          enabled: true,
          update: 'registry',
          privatePath: '/private/local',
        },
      ])
    },
    async listVersions() {
      x.versions++
      if (x.failVersions) throw Error('offline')
      return ok({ status: 'listed', installed: x.current, versions: [{ version, bundle: true }] })
    },
  }
  x.make = () =>
    createStore(api, data, {
      storage,
      now: () => x.time,
      request: async () => {
        x.requests++
        if (x.fail) throw Error('offline')
        return Response.json(data)
      },
    })
  return x
}
test('export immediately after reopening can compare local copies before the network check', () => {
  const initial = setup().make().read()
  assert.deepEqual(initial.items[0].sources, fixtureCatalog().items[0].sources)
  assert.equal(initial.verified, false)
})
test('manual retry requests a fresh index and keeps stale history read-only until verified', async () => {
  const builtin = fixtureCatalog()
  builtin.remote = 'https://example.invalid/catalog.json'
  const stale = structuredClone(builtin)
  stale.items[0].history.pop()
  stale.items[0].version = '0.1.5'
  delete stale.items[0].sources['0.1.6']
  stale.items[0].commit = stale.items[0].sources['0.1.5'].commit
  const urls = []
  const store = createStore({ listBundles: () => ({ ok: true, value: [] }) }, builtin, {
    now: () => 42,
    request: async (url) => {
      urls.push(url)
      return Response.json(url === builtin.remote ? stale : builtin)
    },
  })
  await store.refresh()
  assert.equal(store.read().verified, false)
  await store.refresh('manual')
  assert.equal(store.read().verified, true)
  assert.deepEqual(urls, [builtin.remote, builtin.remote + '?check=42'])
})

test('switching panels retains rows and badge without repeated remote requests', async () => {
  const x = setup(),
    store = x.make()
  assert.equal(store.read().loading, true)
  await store.refresh()
  const observed = []
  const off = store.subscribe(() => observed.push(store.read()))
  for (let i = 0; i < 3; i++) await store.refresh()
  off()
  assert.ok(observed.every((s) => !s.loading && s.rows[0].action === '更新'))
  assert.deepEqual([x.requests, x.versions, x.reads], [1, 1, 4])
  x.current = '0.1.6'
  await store.refresh('changed')
  assert.equal(store.read().rows[0].status, '已安装')
  assert.equal(x.requests, 1)
})
test('manual refresh rechecks the catalog, inventory and update badge even with a warm cache', async () => {
  const x = setup()
  const store = x.make()
  await store.refresh()
  assert.equal(store.read().rows[0].action, '更新')
  x.current = '0.1.6'
  await store.refresh('manual')
  assert.equal(store.read().rows[0].status, '已安装')
  x.current = '0.1.5'
  await store.refresh('manual')
  assert.equal(store.read().rows[0].action, '更新')
  assert.deepEqual([x.requests, x.reads, x.versions], [3, 3, 2])
})
test('manual and timed refresh share one active fetch; changed inventory is re-read', async () => {
  const x = setup(),
    store = x.make()
  await Promise.all([store.refresh(), store.refresh('manual'), store.refresh('changed')])
  assert.deepEqual([x.requests, x.reads], [1, 2])
  x.time = interval
  await store.refresh()
  assert.equal(x.requests, 2)
  await store.refresh('manual')
  assert.equal(x.requests, 3)
  await Promise.all([store.refresh(), store.refresh('manual')])
  assert.equal(x.requests, 4)
})
test('new session restores display only; failed checks keep data but block changes', async () => {
  const x = setup()
  await x.make().refresh()
  assert.ok(!x.disk.includes('/private/local'))
  const store = x.make()
  assert.equal(store.read().loading, false)
  assert.equal(store.read().verified, false)
  assert.equal(store.read().rows[0].action, '更新')
  x.fail = true
  assert.equal(await store.refresh(), null)
  assert.equal(store.read().verified, false)
  assert.equal(store.read().rows.length, 1)
  assert.match(store.read().error, /检查未完成/)
  x.fail = false
  x.current = '0.1.6'
  const result = await store.refresh('manual')
  assert.equal(result.updates.length, 0)
  assert.equal(store.read().verified, true)
  x.disk = 'bad json'
  assert.ok(x.make().read().loading)
})

test('a DSH error cannot silently clear a badge or permit stale updates', async () => {
  const x = setup(),
    store = x.make()
  await store.refresh()
  x.failVersions = true
  const result = await store.refresh('manual')
  assert.equal(result.failed.length, 1)
  assert.equal(result.updates.length, 0)
  assert.equal(store.read().rows[0].lastUpdate, true)
  assert.equal(store.read().rows[0].action, null)
})
