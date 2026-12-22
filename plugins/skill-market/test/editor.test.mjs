import assert from 'node:assert/strict'
import { test } from 'node:test'
import { link, mkdir, mkdtemp, realpath, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from '../index.js'
import { starter } from '../src/drafts.js'

async function setup(t) {
  const profile = await mkdtemp(join(tmpdir(), 'market-editor-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const folders = new Map()
  const agents = new Map()
  const ctx = {
    agents,
    agentPresets: {
      list: async () => [{ id: 'dev-rabbit' }],
      composedPreset: scope => scope.preset,
      presetForSession: session => session.preset,
    },
    workspaceRegistry: {
      archivedSessionIds: [],
      get: id => folders.get(id),
      delete: async id => folders.delete(id),
      async create(path) {
        if (!folders.has(path)) folders.set(path, { id: path, path, sessionIds: [] })
        return folders.get(path)
      },
    },
    sessionController: {
      async create({ workspaceId, agentPreset }) {
        const folder = folders.get(workspaceId)
        const id = 'session-' + randomUUID()
        const session = { id, header: { id, cwd: folder.path }, preset: agentPreset }
        agents.set(id, { id, session, ctx: { preset: agentPreset } })
        folder.sessionIds.push(id)
        return { sessionId: id, agentPreset }
      },
      async rename({ sessionId, title }) { agents.get(sessionId).title = title },
    },
    sessionQuery: {
      async observeSession(id) {
        const session = agents.get(id)?.session
        if (!session) throw Object.assign(Error(), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
        return { header: session.header, projections: { values: { agentPreset: session.preset } }, [Symbol.dispose]() {} }
      },
    },
    userQuestions: { ask: async () => ({ answers: [{ id: 'version', selected: ['新功能 · v0.2.0'] }] }) },
  }
  const run = workspace(profile, undefined, path => rename(path, join(profile, 'trash')), ctx)
  const name = '@yesgo-dsh/example'
  const pkg = { name, version: '0.1.8', dsh: { bundle: { patch: './cordis.patch.yml' } } }
  const create = () => run('create', {
    name, title: '示例', base: { name, version: pkg.version, commit: 'a'.repeat(40) },
    files: {
      'package.json': Buffer.from(JSON.stringify(pkg)).toString('base64'),
      'demo.js': Buffer.from('Hello world').toString('base64'),
    },
  })
  const call = (agent, name, input = {}) => run.tools.get(name, agent).execute(input, {
    agent, signal: new AbortController().signal,
  })
  const copy = await create()
  const { sessionId } = await run('edit', copy)
  const agent = agents.get(sessionId)
  const tool = (name, input) => call(agent, name, input)
  return { run, create, copy, ctx, agent, tool, profile, folders, call }
}

const options = [
  { name: 'customer-followup', meaning: '客户回访' },
  { name: 'followup-reminder', meaning: '回访提醒' },
]
async function newDraft(t, slug = 'plugin-123-456') {
  const { run, ctx, call } = await setup(t)
  const { contents, ...draft } = starter(slug, '回访助手', Uint8Array.of(1))
  const files = Object.fromEntries(Object.entries(contents).map(([k, bytes]) => [k, Buffer.from(bytes).toString('base64')]))
  const copy = await run('create', { ...draft, files })
  const { sessionId } = await run('edit', copy)
  const agent = ctx.agents.get(sessionId)
  return { run, ctx, copy, agent, tool: (name, input) => call(agent, name, input) }
}

test('new drafts offer explained choices, support another set and retain only the chosen directory', async t => {
  const { run, ctx, copy, tool } = await newDraft(t)
  assert.equal((await tool('plugin_copy')).needsName, true)
  const before = await run('export', copy)
  let choice = 2
  ctx.userQuestions.ask = ({ questions: [q] }) => {
    assert.match(q.options[0].label, /推荐/)
    assert.equal(q.options.at(-1).label, '换一组')
    return { answers: [{ id: q.id, selected: [q.options[choice].label] }] }
  }
  assert.equal((await tool('plugin_name', { options })).suggestAgain, true)
  assert.equal((await tool('plugin_copy')).needsName, true)
  choice = 1
  const result = await tool('plugin_name', { options: [
    { name: 'client-care', meaning: '客户关怀' }, { name: 'client-checkin', meaning: '客户跟进' },
  ] })
  assert.equal(result.directory, 'client-checkin')
  const saved = await run('export', copy)
  assert.equal(saved.exportDirectory, result.directory)
  assert.deepEqual(saved.files, before.files)
  assert.equal((await tool('plugin_copy')).needsName, false)
  await assert.rejects(run('exported', { id: copy.id, revision: saved.revision, directory: 'other' }))
  ctx.userQuestions.ask = () => assert.fail('unexpected repeat')
  assert.equal((await tool('plugin_name', { options })).directory, result.directory)
})

test('editing and explicitly named drafts never prompt for a name', async t => {
  for (const [fixture, directory] of [[await setup(t), 'example'], [await newDraft(t, 'my-plugin'), 'my-plugin']]) {
    fixture.ctx.userQuestions.ask = () => assert.fail('unexpected prompt')
    const info = await fixture.tool('plugin_name', { options })
    assert.equal(info.needsName, false)
    assert.equal(info.directory, directory)
  }
})

test('invalid choices, cancellation and changed session cannot set a draft name', async t => {
  const { ctx, run, copy, agent, tool } = await newDraft(t)
  let asks = 0
  ctx.userQuestions.ask = () => { asks++; return { answers: [] } }
  for (const name of ['../bad', 'plugin-12-34', options[0].name]) {
    assert.equal((await tool('plugin_name', { options: [options[0], { name, meaning: '测试' }] })).ok, false)
  }
  assert.equal(asks, 0)
  assert.equal((await tool('plugin_name', { options })).ok, false)
  assert.equal(asks, 1)
  ctx.userQuestions.ask = ({ questions: [q] }) => {
    ctx.workspaceRegistry.archivedSessionIds.push(agent.id)
    return { answers: [{ id: q.id, selected: [q.options[0].label] }] }
  }
  assert.equal((await tool('plugin_name', { options })).ok, false)
  assert.equal((await run('export', copy)).exportDirectory, undefined)
})

test('same-name copies, confirmed version, metadata stays out of source files and exports', async t => {
  const { run, copy, create, agent, ctx, tool } = await setup(t)
  const second = await create()
  assert.notEqual((await run('edit', second)).sessionId, agent.id)
  assert.deepEqual(await run('edit', copy), { sessionId: agent.id })
  const patch = { path: 'demo.js', oldText: 'Hello', newText: 'Bye' }
  assert.equal((await tool('plugin_edit', patch)).ok, false)
  assert.equal((await tool('plugin_version')).version, '0.2.0')
  ctx.userQuestions.ask = () => { throw Error('unexpected second prompt') }
  assert.equal((await tool('plugin_version')).version, '0.2.0')
  assert.equal((await tool('plugin_edit', patch)).ok, true)
  assert.equal((await tool('plugin_edit', patch)).ok, false)
  assert.equal((await tool('plugin_edit', { path: 'src/new.js', newText: 'true' })).ok, true)
  const reads = await Promise.all(['demo.js', 'src/new.js'].map(path => tool('plugin_read', { path })))
  assert.deepEqual(reads.map(item => item.text), ['Bye world', 'true'])
  assert.equal(await readFile(join(second.path, 'demo.js'), 'utf8'), 'Hello world')
  const exported = await run('export', copy)
  assert.deepEqual(Object.keys(exported.files).sort(), ['demo.js', 'package.json', 'src/new.js'])
  await run('exported', { id: copy.id, revision: exported.revision })
  const record = (await run('list')).find(row => row.id === copy.id)
  assert.equal(record.sessionId, agent.id)
  assert.equal(record.version, '0.2.0')
  assert.equal(record.base.version, '0.1.8')
  assert.equal((await tool('plugin_edit', { path: 'package.json', oldText: '0.2.0', newText: '9.0.0' })).ok, false)
})

test('a skipped question leaves the entire copy intact and HTTP actions cannot call the agent tools', async t => {
  const { ctx, run, copy, tool } = await setup(t)
  const before = await run('export', copy)
  ctx.userQuestions.ask = async () => ({ answers: [] })
  assert.equal((await tool('plugin_version')).ok, false)
  await assert.rejects(run('plugin_edit', { id: copy.id, path: 'test.js', newText: '1' }))
  assert.deepEqual(await run('export', copy), before)
  assert.deepEqual(run.tools.getAll({ ctx: { preset: 'standard' } }), [])
  ctx.agentPresets.list = async () => []
  await assert.rejects(run('edit', copy), /启用/)
  assert.equal((await tool('plugin_copy')).ok, false)
})

test('archived or missing sessions require confirmation and rebinding revokes the old session', async t => {
  const { ctx, run, copy, agent, tool } = await setup(t)
  const archived = ctx.workspaceRegistry.archivedSessionIds
  archived.push(agent.id)
  const prompt = await run('edit', copy)
  assert.match(prompt.reason, /归档/)
  assert.equal((await tool('plugin_copy')).ok, false)
  const next = await run('edit', { ...copy, replace: prompt.previous })
  assert.notEqual(next.sessionId, agent.id)
  archived.pop()
  assert.equal((await tool('plugin_copy')).ok, false)
  assert.equal((await run('edit', { ...copy, replace: agent.id })).sessionId, next.sessionId)
  ctx.agents.delete(next.sessionId)
  assert.match((await run('edit', copy)).reason, /找不到/)
})

test('reject traversal, aliases, unsafe files, changed role, wrong cwd and a different active agent', async t => {
  const { ctx, run, copy, profile, agent, tool } = await setup(t)
  await tool('plugin_version')
  const external = join(profile, 'outside.js')
  await writeFile(external, 'private')
  await symlink(profile, join(copy.path, 'alias'))
  await symlink(external, join(copy.path, 'symbol.js'))
  for (const path of ['../outside.js', external, 'alias/outside.js', 'alias/new.js', 'symbol.js', '.env.js', 'dist/x.js', 'node_modules/x.js']) {
    assert.equal((await tool('plugin_read', { path })).ok, false, path)
    assert.equal((await tool('plugin_edit', { path, newText: 'test' })).ok, false, path)
  }
  assert.equal(await readFile(external, 'utf8'), 'private')
  await assert.rejects(readFile(join(profile, 'new.js')))
  agent.session.preset = 'standard'
  assert.equal((await tool('plugin_copy')).ok, false)
  assert.match((await run('edit', copy)).reason, /数字员工/)
  agent.session.preset = 'dev-rabbit'
  const cwd = agent.session.header.cwd
  agent.session.header.cwd = join(profile, copy.id)
  assert.equal((await tool('plugin_copy')).ok, false)
  agent.session.header.cwd = cwd
  ctx.agents.delete(agent.id)
  assert.equal((await tool('plugin_copy')).ok, false)
  ctx.agents.set(agent.id, agent)
  await link(external, join(copy.path, 'hard.js'))
  assert.equal((await tool('plugin_read', { path: 'hard.js' })).ok, false)
})

test('unsupported host keeps history and revokes access during a version prompt', async t => {
  const { run, copy, ctx, agent, tool, folders } = await setup(t)
  ctx.userQuestions.ask = async () => {
    const info = await run('inspect', copy)
    assert.equal(info.removeSession, false)
    assert.match(info.retained, /保留/)
    await run('delete', { ...copy, ...info })
    return { answers: [{ id: 'version', selected: ['新功能 · v0.2.0'] }] }
  }
  assert.equal((await tool('plugin_version')).ok, false)
  assert.equal((await tool('plugin_copy')).ok, false)
  assert.deepEqual(await run('list'), [])
  assert.equal(folders.size, 0)
  assert.ok(ctx.agents.has(agent.id))
})

async function storedEditor(t) {
  const fixture = await setup(t)
  const { ctx, profile, copy, agent, folders } = fixture
  const root = join(profile, 'sessions')
  const folder = folders.get(await realpath(copy.path))
  const id = agent.id
  const dir = join(root, 'example', id)
  const path = join(dir, 'session.v4.jsonl')
  await mkdir(dir, { recursive: true })
  await writeFile(path, 'chat')
  const snapshot = { header: { ...agent.session.header, agentPreset: 'dev-rabbit' },
    location: { kind: 'jsonl', path }, revision: '1', formatStatus: 'current' }
  const cache = new Map([[id, 'draft']])
  // A cold session can still be queried without a live writer.
  ctx.agents = new Map()
  ctx.sessions = new Map()
  ctx.sessionPersistence = {
    stat: async () => snapshot, list: async () => [snapshot],
    locate: () => ({ path }), tracker: { writers: new Map() },
    open: async () => ({ close: async () => {} }),
  }
  ctx.get = key => key === 'dshHomePath' ? () => root : { table: cache }
  const registry = ctx.workspaceRegistry
  registry.pinnedSessionIds = []
  registry.archiveSession = async sid => registry.archivedSessionIds.push(sid)
  registry.unarchiveSession = async sid => {
    registry.archivedSessionIds = registry.archivedSessionIds.filter(item => item !== sid)
  }
  folder.detachSession = async sid => { folder.sessionIds = folder.sessionIds.filter(item => item !== sid) }
  ctx.emit = (event, sid) => {
    assert.equal(event, 'api-session/removed')
    assert.equal(sid, id)
  }
  return { ...fixture, folder, cache, snapshot, path }
}

test('confirmed deletion clears only the bound log, cache and exclusive workspace', async t => {
  const { run, copy, cache, folders, path, create, ctx } = await storedEditor(t)
  const other = await create()
  const info = await run('inspect', copy)
  assert.equal(info.removeSession, true)
  assert.equal(info.removeFolder, true)
  await assert.rejects(run('delete', { ...copy, ...info, removeSession: false }), /重新确认/)
  await assert.rejects(run('delete', { ...copy, ...info }), /重新确认/)
  assert.equal(await readFile(path, 'utf8'), 'chat')
  const result = await run('delete', { id: copy.id, ...await run('inspect', copy), sessionId: 'other' })
  assert.deepEqual(result, { removedSession: true, warning: false })
  await assert.rejects(readFile(path), { code: 'ENOENT' })
  assert.equal(cache.size, 0)
  assert.equal(folders.size, 0)
  assert.deepEqual(ctx.workspaceRegistry.archivedSessionIds, [])
  assert.equal((await run('list'))[0].id, other.id)
})

test('an unrelated session and shared workspace survive removing the bound conversation', async t => {
  const { run, copy, folder, folders } = await storedEditor(t)
  folder.sessionIds.push('unrelated')
  const info = await run('inspect', copy)
  assert.equal(info.removeFolder, false)
  assert.equal(info.removeSession, true)
  await run('delete', { ...copy, ...info })
  assert.equal(folders.size, 1)
  assert.deepEqual(folder.sessionIds, ['unrelated'])
})

test('changed log, busy conversation and failed trash do not destroy chat history', async t => {
  const { run, copy, ctx, snapshot, path, profile, agent } = await storedEditor(t)
  const info = await run('inspect', copy)
  snapshot.revision = '2'
  await assert.rejects(run('delete', { ...copy, ...info }), /重新确认/)
  ctx.agents.set(agent.id, { busy: true })
  await assert.rejects(run('inspect', copy), /处理/)
  ctx.agents.clear()
  const broken = workspace(profile, undefined, async () => { throw Error() }, ctx)
  await assert.rejects(broken('delete', { ...copy, ...await broken('inspect', copy) }), /回收站/)
  assert.equal(await readFile(path, 'utf8'), 'chat')
  assert.deepEqual(ctx.workspaceRegistry.archivedSessionIds, [])
  assert.equal((await run('list')).length, 1)
})

test('non-JSONL storage, hidden children, a reassigned agent or linked log retain history', async t => {
  const { run, copy, snapshot, agent, ctx, path, profile } = await storedEditor(t)
  snapshot.location.kind = 'sqlite'
  assert.equal((await run('inspect', copy)).removeSession, false)
  snapshot.location.kind = 'jsonl'
  const list = ctx.sessionPersistence.list
  ctx.sessionPersistence.list = async () => [snapshot, { header: { origin: 'side', parentSession: agent.id } }]
  assert.equal((await run('inspect', copy)).removeSession, false)
  ctx.sessionPersistence.list = list
  agent.session.preset = 'standard'
  assert.equal((await run('inspect', copy)).removeSession, false)
  agent.session.preset = 'dev-rabbit'
  const external = join(profile, 'external')
  await rename(path, external)
  await symlink(external, path)
  const info = await run('inspect', copy)
  assert.equal(info.removeSession, false)
  await run('delete', { ...copy, ...info })
  assert.equal(await readFile(external, 'utf8'), 'chat')
})
