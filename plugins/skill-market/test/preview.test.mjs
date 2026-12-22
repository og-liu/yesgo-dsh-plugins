import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { workspace } from '../index.js'
import { cardStatus, guardInstall, matchesStatus, previewCopies, previewRow } from '../src/card.js'
import { summary } from '../src/store.js'
import { starter } from '../src/drafts.js'
import { change, classify } from '../src/market.js'
import { bulkTargets } from '../src/operations.js'

async function setup(t, generated = false) {
  const profile = await mkdtemp(join(tmpdir(), 'market preview '))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const { name, contents } = starter(generated ? 'plugin-123-456' : 'demo', '示例', Uint8Array.of(1))
  const files = Object.fromEntries(Object.entries(contents).map(([k, bytes]) => [k, Buffer.from(bytes).toString('base64')]))
  const link = join(profile, 'node_modules', name)
  await mkdir(dirname(link), { recursive: true })
  const events = []
  const base = { name, installed: true, availability: 'profile', removable: true, enabled: true }
  const target = generated ? '@yesgo-dsh/customer-followup' : name
  const official = { ...base, name: target, source: target + '@1.0.0', version: '1.0.0', update: 'registry' }
  const pm = {
    bundle: official,
    async listBundles() { return this.bundle ? [this.bundle] : [] },
    async removeBundle(target) {
      assert.equal(target, this.bundle.name)
      events.push('remove')
      if (this.bundle.source.startsWith('link:')) await unlink(link)
      if (this.bundle.source.startsWith('file:')) await rm(link, { recursive: true })
      this.bundle = null
      return { application: 'applied' }
    },
    async inspect(spec) {
      assert.ok(!this.bundle)
      assert.equal(spec, target + '@1.1.0')
      return { status: 'accepted', kind: 'registry', name: target, version: spec.split('@').at(-1), bundle: true }
    },
    async installBundle(spec, { expected, enabled }) {
      assert.ok(!this.bundle)
      const local = spec.startsWith(name + '@file:')
      assert.equal(expected.name, local ? name : target)
      if (!local) assert.equal(spec, target + '@' + expected.version)
      events.push(local ? 'preview' : 'official')
      if (this.fail) { this.fail = false; return { application: 'failed' } }
      if (local) {
        const source = spec.slice(name.length + 1)
        await cp(source.slice(5), link, { recursive: true })
        this.bundle = { ...base, enabled, source, version: expected.version }
      } else this.bundle = { ...official, enabled, version: expected.version, source: spec }
      return { application: 'applied' }
    },
  }
  const connect = ctx => workspace(profile, undefined, undefined, { pluginManager: pm, ...ctx })
  const run = connect()
  const create = () => run('create', { name, files, fresh: true })
  const copy = await create()
  const plan = (mode, id = copy.id) => run('previewPlan', { id, mode, version: '1.1.0', targetName: target })
  const apply = ({ confirmation }) => run('previewApply', { id: copy.id, confirmation })
  const act = async mode => apply(await plan(mode))
  return { run, connect, create, copy, plan, apply, act, pm, events, link, name, official }
}

test('a draft named during preview switches to its release and back, without changing its workspace', async t => {
  const { run, copy, act, pm, events, official, name } = await setup(t, true)
  pm.bundle = null
  await act('start')
  const { revision } = await run('export', copy)
  await run('exported', { id: copy.id, revision, directory: 'customer-followup' })
  const previews = previewCopies([pm.bundle], await run('list'))
  const item = { name: official.name, kind: 'plugin', version: '1.1.0', title: '新名称' }
  const stale = classify(item, [pm.bundle])
  const row = previewRow(stale, previews)
  assert.equal(row.status, '预览中')
  assert.equal(cardStatus(row), '正式版已上线')
  assert.deepEqual(summary([row], []).published, [row])
  assert.equal(summary([row], []).updates.length, 0)
  assert.equal(row.preview.id, copy.id)
  assert.equal(previews.get(name).id, copy.id)
  assert.deepEqual(bulkTargets('plugin', [row]), { 更新: [], 安装: [], 卸载: [] })
  assert.equal(previewRow({ ...stale, name: '@yesgo-dsh/other' }, previews).action, '安装')
  const api = { listBundles: async () => ({ ok: true, value: [pm.bundle] }) }
  await assert.rejects(change(api, item, stale, '安装', (n, list) => guardInstall(n, list, () => run('list'))), /单独安装/)
  await assert.rejects(run('previewPlan', { id: copy.id, mode: 'install', targetName: '@yesgo-dsh/other', version: '1.1.0' }), /变化/)
  await act('install')
  assert.equal(pm.bundle.name, official.name)
  assert.equal(pm.bundle.version, '1.1.0')
  await act('start')
  assert.equal(pm.bundle.name, name)
  const again = previewRow(stale, previewCopies([pm.bundle], await run('list')))
  assert.equal(again.officialVersion, '1.1.0')
  assert.equal(again.firstRelease, false)
  assert.equal(again.officialUpdate, false)
  await act('stop')
  assert.equal(pm.bundle, null)
  assert.deepEqual(events, ['preview', 'remove', 'official', 'remove', 'preview', 'remove'])
  assert.equal((await run('export', copy)).revision, revision)
})

test('official updates ignore preview versions and survive stop, restart and re-preview', async t => {
  const { connect, act, pm, name, copy } = await setup(t)
  const item = { name, title: '示例', version: '1.1.0', kind: 'plugin', history: ['1.0.0', '1.1.0'] }
  const row = async () => previewRow(classify(item, [pm.bundle]), previewCopies([pm.bundle], await connect()('list')))
  const path = join(copy.path, 'package.json')
  const pkg = JSON.parse(await readFile(path, 'utf8'))
  for (const version of ['1.1.0', '2.0.0']) {
    await writeFile(path, JSON.stringify({ ...pkg, version }))
    await act('start')
    const r = await row()
    assert.equal(r.officialVersion, '1.0.0')
    assert.equal(r.preview.previewVersion, version)
    assert.equal(r.status, '预览中')
    assert.equal(cardStatus(r), '可更新')
    assert.equal(matchesStatus(r, '可更新'), true)
    assert.deepEqual(summary([r], [item]).updates, [r])
    assert.deepEqual(summary([r], [item]).blockedRows, [])
    assert.deepEqual(bulkTargets('plugin', [r]), { 更新: [], 安装: [], 卸载: [] })
    if (version === '1.1.0') await act('stop')
  }
  await act('install')
  assert.equal(cardStatus(await row()), '已安装')
  assert.deepEqual(summary([await row()], [item]).updates, [])
  await act('start')
  assert.equal((await row()).officialVersion, '1.1.0')
  assert.equal((await row()).officialUpdate, false)
})

test('legacy previews use the original release only when there is no installation record', () => {
  const name = '@yesgo-dsh/brand'
  const copy = { name, active: true, base: { name, version: '0.1.9' }, previewVersion: '0.1.10' }
  const row = { name, kind: 'plugin', status: '本地副本', version: '0.1.10' }
  const view = (fields, extra) => previewRow({ ...row, ...extra }, new Map([[name, { ...copy, ...fields }]]))
  assert.equal(view().officialUpdate, true)
  assert.equal(view().legacy, true)
  assert.equal(view({ lastOfficial: null }).officialUpdate, false)
  assert.equal(view({ lastOfficial: '0.1.10' }).officialUpdate, false)
  assert.equal(view({ lastOfficial: '0.2.0' }).officialUpdate, false)
  assert.equal(view({}, { withdrawn: true }).officialUpdate, false)
  assert.equal(view({}, { status: '旧包冲突' }).officialUpdate, undefined)
  assert.equal(previewRow(row, new Map()), row)
})

test('a changed name invalidates confirmation and failed switches restore the exact previous package', async t => {
  const { run, copy, plan, apply, act, pm, events, official } = await setup(t, true)
  const assign = () => run('name', { id: copy.id, directory: 'customer-followup' })
  await assert.rejects(assign(), /已被/)
  pm.bundle = null
  const stale = await plan('start')
  await assign()
  await assert.rejects(apply(stale), /变化/)
  assert.deepEqual(events, [])
  pm.bundle = official
  pm.fail = true
  await assert.rejects(act('start'), /已恢复/)
  assert.deepEqual(pm.bundle, official)
  await act('start')
  const previous = pm.bundle
  pm.fail = true
  await assert.rejects(act('install'), /已恢复/)
  assert.deepEqual(pm.bundle, previous)
})

test('another draft with the same release name cannot replace the running preview', async t => {
  const { run, copy, plan, act, pm, events } = await setup(t, true)
  pm.bundle = null
  await run('name', { id: copy.id, directory: 'customer-followup' })
  const { name, contents } = starter('plugin-789-123', '同名', Uint8Array.of(1))
  const files = Object.fromEntries(Object.entries(contents).map(([k, bytes]) => [k, Buffer.from(bytes).toString('base64')]))
  const other = await run('create', { name, files, fresh: true })
  await run('name', { id: other.id, directory: 'customer-followup' })
  await act('start')
  await assert.rejects(plan('start', other.id), /同名/)
  await assert.rejects(plan('stop', other.id))
  assert.deepEqual(events, ['preview'])
})

async function conversation(t) {
  const fixture = await setup(t)
  const { connect, copy } = fixture
  const cwd = await realpath(copy.path)
  const session = { id: 'test', header: { id: 'test', cwd } }
  const agent = { id: session.id, session, ctx: {}, status: 'idle' }
  const preset = () => 'dev-rabbit'
  let emit
  const run = connect({
    on(name, handler) { if (name === 'session/event') emit = handler },
    agents: new Map([[agent.id, agent]]),
    agentPresets: { list: () => [{ id: preset() }], composedPreset: preset, presetForSession: preset },
    workspaceRegistry: { archivedSessionIds: [], create: () => ({ id: cwd }) },
    sessionController: { create: () => ({ sessionId: session.id, agentPreset: preset() }), rename() {} },
    sessionQuery: { observeSession: () => ({ header: session.header,
      projections: { values: { agentPreset: preset() } }, [Symbol.dispose]() {} }) },
  })
  const { sessionId } = await run('edit', copy)
  const edit = async (oldText, newText) => {
    agent.status = 'running'
    const result = await run.tools.get('plugin_edit', agent).execute({ path: 'client.js', oldText, newText },
      { agent, signal: new AbortController().signal })
    assert.equal(result.ok, true, result.error)
  }
  const finish = (kind = 'completed') => {
    emit(session, { type: 'turn/end', data: { reason: { kind } } })
    agent.status = 'idle'
  }
  const card = () => run('previewCard', { sessionId })
  const update = ({ token }) => run('updatePreview', { sessionId, token })
  return { ...fixture, run, edit, finish, card, update }
}

test('only completed changes to the running copy can offer a one-use manual update', async t => {
  const { act, edit, finish, card, run, events, link, update, plan } = await conversation(t)
  await assert.rejects(plan('update'))
  await act('start')
  await edit('插件的功能将在这里显示。', '改到一半')
  assert.equal(await card(), null)
  finish('aborted')
  assert.equal(await card(), null)
  await edit('改到一半', '第一版')
  finish()
  const first = await card()
  assert.ok(first.token)
  assert.equal(await run('previewCard', { sessionId: 'other' }), null)
  await edit('第一版', '第二版')
  await assert.rejects(update(first))
  finish()
  await assert.rejects(update(first))
  assert.deepEqual(events, ['remove', 'preview'])
  const next = await card()
  assert.deepEqual(await update(next), { restart: false })
  assert.equal((await run('list'))[0].lastOfficial, '1.0.0')
  assert.match(await readFile(join(link, 'client.js'), 'utf8'), /第二版/)
  assert.equal(await card(), null)
  await assert.rejects(update(next))
  assert.deepEqual(events, ['remove', 'preview', 'remove', 'preview'])
})

test('an old card cannot run external edits or replace a restarted preview or official install', async t => {
  const { act, edit, finish, card, copy, events, update } = await conversation(t)
  await act('start')
  await edit('插件的功能将在这里显示。', '新内容')
  finish()
  const original = await card()
  await writeFile(join(copy.path, 'other.js'), 'external')
  await assert.rejects(update(original), /变化/)
  assert.deepEqual(events, ['remove', 'preview'])
  await act('stop')
  await act('start')
  await assert.rejects(update(original), /变化/)
  await act('install')
  assert.equal(await card(), null)
  await assert.rejects(update(original), /变化/)
  assert.equal(events.at(-1), 'official')
})

test('failed update restores the previous preview and allows retry', async t => {
  const { act, pm, edit, finish, card, link, update } = await conversation(t)
  await act('start')
  const previous = pm.bundle.source
  await edit('插件的功能将在这里显示。', '更新完成')
  finish()
  const original = await card()
  pm.fail = true
  await assert.rejects(update(original), /已恢复/)
  assert.equal(pm.bundle.source, previous)
  assert.doesNotMatch(await readFile(join(link, 'client.js'), 'utf8'), /更新完成/)
  await update(original)
  assert.match(await readFile(join(link, 'client.js'), 'utf8'), /更新完成/)
})

test('preview uses a snapshot, survives reconnect and stops without reinstalling', async t => {
  const { act, copy, name, pm, run, events, link, connect } = await setup(t)
  await act('start')
  assert.deepEqual(events, ['remove', 'preview'])
  assert.equal(previewCopies([pm.bundle], [copy]).get(name).id, copy.id)
  assert.equal(previewCopies([{ ...pm.bundle, source: pm.bundle.source.replaceAll('/', '\\') }], [copy]).get(name).id, copy.id)
  const snap = pm.bundle.source.slice(5)
  const page = await readFile(join(link, 'client.js'), 'utf8')
  await writeFile(join(copy.path, 'client.js'), 'changed')
  const exported = await run('export', copy)
  assert.equal(Buffer.from(exported.files['client.js'], 'base64').toString(), 'changed')
  await run('exported', { id: copy.id, revision: exported.revision })
  assert.equal(pm.bundle.enabled, true)
  assert.deepEqual(events, ['remove', 'preview'])
  assert.equal(await readFile(join(link, 'client.js'), 'utf8'), page)
  await assert.rejects(run('inspect', copy), /停止预览/)
  const reconnected = connect()
  const plan = await reconnected('previewPlan', { id: copy.id, mode: 'stop' })
  await reconnected('previewApply', { id: copy.id, confirmation: plan.confirmation })
  assert.deepEqual(events, ['remove', 'preview', 'remove'])
  assert.equal(pm.bundle, null)
  await assert.rejects(readFile(join(snap, 'package.json')), { code: 'ENOENT' })
  assert.equal(await readFile(join(copy.path, 'client.js'), 'utf8'), 'changed')
  assert.equal((await run('list'))[0].id, copy.id)
})

test('only one preview per package, manual install replaces the preview, bulk skips it', async t => {
  const { act, plan, create, pm, name, events } = await setup(t)
  pm.bundle = null
  const second = await create()
  await act('start')
  await assert.rejects(plan('start', second.id), /同名/)
  await assert.rejects(plan('stop', second.id), /变化/)
  const row = classify({ name, kind: 'plugin' }, [pm.bundle])
  assert.deepEqual(bulkTargets('plugin', [row]), { 更新: [], 安装: [], 卸载: [] })
  await act('install')
  assert.deepEqual(events, ['preview', 'remove', 'official'])
  assert.equal(pm.bundle.source, name + '@1.1.0')
})

test('changed files, repeated confirmations and unrelated links never displace the installed plugin', async t => {
  const { plan, apply, copy, pm, events } = await setup(t)
  const p = await plan('start')
  await writeFile(join(copy.path, 'README.md'), 'changed')
  await assert.rejects(apply(p), /变化/)
  await assert.rejects(apply(p), /失效/)
  const stale = await plan('start')
  pm.bundle = { ...pm.bundle, source: 'link:/outside', update: undefined }
  await assert.rejects(apply(stale), /变化/)
  await assert.rejects(plan('start'), /不能替换/)
  await assert.rejects(plan('stop'), /变化/)
  assert.deepEqual(events, [])
})

test('failed switches recover the previous package and never lose the editable draft', async t => {
  const { act, copy, pm, official } = await setup(t)
  pm.fail = true
  await assert.rejects(act('start'), /已恢复/)
  assert.deepEqual(pm.bundle, official)
  await act('start')
  const before = pm.bundle.source
  pm.inspect = async () => ({ status: 'refused' })
  await assert.rejects(act('install'), /已恢复/)
  assert.equal(pm.bundle.source, before)
  assert.ok(await readFile(join(copy.path, 'client.js')))
})

test('concurrent confirmations cannot install a second copy', async t => {
  const { plan, run, copy, create, events } = await setup(t)
  const other = await create()
  const a = await plan('start')
  const b = await plan('start', other.id)
  const results = await Promise.allSettled([run('previewApply', { id: copy.id, ...a }),
    run('previewApply', { id: other.id, ...b })])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.deepEqual(events, ['remove', 'preview'])
})

test('an invalid client cannot take down the installed plugin', async t => {
  const { act, copy, events } = await setup(t)
  await writeFile(join(copy.path, 'client.js'), 'function(')
  await assert.rejects(act('start'), /语法错误/)
  assert.deepEqual(events, [])
})

test('an activation failure removes only its own partial installation before restoring the original', async t => {
  const { act, pm, events, official } = await setup(t)
  const install = pm.installBundle.bind(pm)
  pm.installBundle = async (...args) => {
    const outcome = await install(...args)
    return pm.bundle.source.startsWith('file:') ? { application: 'failed' } : outcome
  }
  await assert.rejects(act('start'), /已恢复/)
  assert.deepEqual(events, ['remove', 'preview', 'remove', 'official'])
  assert.deepEqual(pm.bundle, official)
})

test('same-version re-preview loads edits at a stable module path and preserves the source manifest', async t => {
  const { act, copy, link, pm, run } = await setup(t)
  pm.bundle = null
  const original = await readFile(join(copy.path, 'package.json'), 'utf8')
  for (const value of ['first', 'second']) {
    await writeFile(join(copy.path, 'index.js'), 'export const value = "' + value + '"')
    await act('start')
    assert.match(pm.bundle.source, /^file:/)
    assert.equal(await readFile(join(link, 'index.js'), 'utf8'), 'export const value = "' + value + '"')
    assert.equal(await readFile(join(copy.path, 'package.json'), 'utf8'), original)
    await act('stop')
    assert.equal(pm.bundle, null)
  }
  assert.equal((await run('list'))[0].id, copy.id)
})

test('stop refuses a mismatched snapshot marker but accepts an existing legacy preview', async t => {
  const { act, copy, link, pm, plan, name } = await setup(t)
  await act('start')
  const path = pm.bundle.source.slice(5)
  await writeFile(join(link, 'package.json'), JSON.stringify({ name, yesgoPreview: 'different' }))
  await assert.rejects(plan('stop'), /变化/)
  await rm(link, { recursive: true })
  await symlink(path, link, 'junction')
  pm.bundle.source = 'link:' + path
  assert.equal(previewCopies([pm.bundle], [copy]).get(name).id, copy.id)
  await act('stop')
  assert.equal(pm.bundle, null)
})
