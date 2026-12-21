import assert from 'node:assert/strict'
import { test } from 'node:test'
import { link, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from '../index.js'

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
  return { run, create, copy, ctx, agent, tool, profile, folders }
}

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

test('deletion while asking for a version revokes access and retains history', async t => {
  const { run, copy, ctx, agent, tool, folders } = await setup(t)
  ctx.userQuestions.ask = async () => {
    await run('delete', { ...copy, ...await run('inspect', copy) })
    return { answers: [{ id: 'version', selected: ['新功能 · v0.2.0'] }] }
  }
  assert.equal((await tool('plugin_version')).ok, false)
  assert.equal((await tool('plugin_copy')).ok, false)
  assert.deepEqual(await run('list'), [])
  assert.equal(folders.size, 0)
  assert.ok(ctx.agents.has(agent.id))
})
