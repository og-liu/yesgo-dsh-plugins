import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { route, workspace } from '../index.js'
import { starter } from '../src/drafts.js'

async function setup(t) {
  const profile = await mkdtemp(join(tmpdir(), 'yesgo-market-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const { name, title, contents } = starter('demo', '示例', Uint8Array.of(0, 254))
  const files = Object.fromEntries(Object.entries(contents).map(([key, bytes]) => [key, Buffer.from(bytes).toString('base64')]))
  const trash = join(profile, 'trash')
  const opened = []
  const run = workspace(profile, (path) => opened.push(path), (path) => rename(path, trash))
  const input = { name, title, files, fresh: true }
  const create = async () => JSON.parse(JSON.stringify(await run('create', input)))
  const copy = await create()
  return { profile, run, input, create, copy, opened, trash }
}

test('a copy persists, opens its own folder and exports the current safe files', async (t) => {
  const { profile, run, input, copy, opened } = await setup(t)
  const { id, path } = copy
  assert.deepEqual(await workspace(profile)('list'), [copy])
  await run('open', { id, path: profile })
  assert.deepEqual(opened, [path])
  assert.equal((await run('inspect', { id })).state, 'original')
  await writeFile(join(path, 'index.js'), 'changed')
  await writeFile(join(path, 'extra.js'), 'added')
  await writeFile(join(path, '.env'), 'private')
  await mkdir(join(path, 'node_modules'))
  await symlink(join(path, 'index.js'), join(path, 'linked.js'))
  const result = await run('export', { id })
  assert.deepEqual({ ...result.files }, {
    ...input.files,
    'index.js': Buffer.from('changed').toString('base64'),
    'extra.js': Buffer.from('added').toString('base64'),
  })
  assert.equal(result.skipped, 3)
  assert.equal((await run('inspect', { id })).state, 'skipped')
})

test('deletion checks for edits again, targets only the selected copy and persists after restart', async (t) => {
  const { profile, run, create, copy, trash } = await setup(t)
  const other = await create()
  assert.notEqual(other.path, copy.path)
  const { id, path } = copy
  const first = await run('inspect', { id })
  await writeFile(join(path, 'index.js'), 'new code')
  await assert.rejects(run('delete', { id, ...first }), /重新确认/)
  assert.equal((await run('inspect', { id })).state, 'changed')
  const { revision } = await run('export', { id })
  await run('exported', { id, revision })
  const stale = await workspace(profile)('inspect', { id })
  await assert.rejects(run('delete', { id, ...stale }), /重新确认/)
  const confirmed = await run('inspect', { id })
  assert.equal(confirmed.state, 'exported')
  await run('delete', { id, ...confirmed, path: other.path })
  assert.equal(await readFile(join(trash, 'index.js'), 'utf8'), 'new code')
  assert.deepEqual(await workspace(profile)('list'), [other])
  await assert.rejects(run('open', { id }))
})

test('failed trash, invalid paths and linked installations do not remove a copy', async (t) => {
  const { profile, run, input, copy } = await setup(t)
  const { id, path } = copy
  const info = await run('inspect', { id })
  const broken = workspace(profile, undefined, async () => { throw Error('unavailable') })
  await assert.rejects(broken('delete', { id, ...await broken('inspect', copy) }), /回收站/)
  await assert.rejects(run('create', { ...input, files: { ...input.files, '../escape.js': '' } }))
  await assert.rejects(run('create', { ...input, name: '@yesgo-dsh/other' }))
  for (const action of ['open', 'delete', 'export', 'inspect'])
    await assert.rejects(run(action, { id: '../' + id, ...info }))
  await mkdir(join(profile, 'node_modules', '@yesgo-dsh'), { recursive: true })
  await symlink(path, join(profile, 'node_modules', copy.name), 'junction')
  await assert.rejects(run('delete', { id, ...info }), /解除链接/)
  assert.deepEqual(await run('list'), [copy])
})

test('a directory replaced by a symlink cannot be exported or trashed', async (t) => {
  const { run, copy, trash } = await setup(t)
  const { id, path } = copy
  const info = await run('inspect', { id })
  await rename(path, trash)
  assert.equal((await run('inspect', { id })).state, 'missing')
  await symlink(trash, path, 'junction')
  await assert.rejects(run('export', { id }))
  await assert.rejects(run('delete', { id, ...info }), /替换/)
})

test('only same-origin local JSON requests with the market header reach the workspace', async () => {
  let calls = 0
  const api = route(async () => ++calls)
  async function request(headers, remoteAddress = '127.0.0.1', action = 'list', kind) {
    const req = Readable.from([Buffer.from(JSON.stringify({ action }))])
    req.method = 'POST'
    req.socket = { remoteAddress }
    req.headers = { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', 'x-yesgo-market': '1', ...headers }
    let status
    await api.handler(req, { writeHead(code) { status = code }, end() {} }, { principal: { kind } })
    return status
  }
  assert.equal(await request({ origin: 'https://example.invalid' }), 403)
  assert.equal(await request({ 'x-yesgo-market': '' }), 403)
  assert.equal(await request({}, '192.0.2.1'), 403)
  assert.equal(await request({}), 200)
  assert.equal(await request({}, undefined, 'delete', 'guest'), 403)
  assert.equal(await request({}, undefined, 'inspect'), 403)
  assert.equal(await request({}, undefined, 'inspect', 'owner'), 200)
  for (const action of ['previewPlan', 'previewApply', 'previewCard', 'updatePreview']) {
    assert.equal(await request({}, undefined, action, 'guest'), 403)
    assert.equal(await request({}, undefined, action, 'owner'), 200)
  }
  assert.equal(calls, 6)
})

test('confirmed export remembers the English directory without renaming the working copy', async t => {
  const { profile, run, copy } = await setup(t)
  const { id, name } = copy
  const { revision } = await run('export', copy)
  assert.equal((await run('list'))[0].exported, undefined)
  await assert.rejects(run('exported', { id, revision, directory: '../escape' }))
  await run('exported', { id, revision, directory: 'customer-followup' })
  const [saved] = await workspace(profile)('list')
  assert.equal(saved.exportDirectory, 'customer-followup')
  assert.equal(saved.name, name)
  assert.equal((await run('export', copy)).revision, revision)
})

test('a new draft stores the idea outside the ZIP and requires a private first version', async t => {
  const { profile, run, input } = await setup(t)
  const idea = '每天列出回访任务'
  const draft = await run('create', { ...input, idea })
  const records = await workspace(profile)('list')
  assert.equal(records.find(r => r.id === draft.id).idea, idea)
  const out = await run('export', draft)
  assert.deepEqual({ ...out.files }, input.files)
  assert.equal(out.skipped, 0)
  await assert.rejects(run('create', { ...input, idea: 'x'.repeat(301) }), /300/)
  const pkg = JSON.parse(Buffer.from(input.files['package.json'], 'base64'))
  for (const invalid of [{ private: false }, { version: '0.2.0' }]) {
    const files = { ...input.files, 'package.json': Buffer.from(JSON.stringify({ ...pkg, ...invalid })).toString('base64') }
    await assert.rejects(run('create', { ...input, files }), /0.1.0/)
  }
})
