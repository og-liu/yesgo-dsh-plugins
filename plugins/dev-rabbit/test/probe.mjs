// Test overlay copied into a disposable Web profile. Excluded from the npm tarball.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const inject = ['agentPresets', 'agents', 'skills', 'tools', 'loader', 'sessionController',
  'profileContext', 'workspaceRegistry', 'sessionQuery', 'userQuestions']
const id = 'dev-rabbit'

function toolCall(name, args, step) {
  return { type: 'tool-call', name, id: 'fixture-' + step, arguments: JSON.stringify(args) }
}

export function apply(ctx) {
  const phase = process.env.DEV_RABBIT_TEST
  const cwd = process.cwd()
  assert.ok(['create', 'resume', 'disable', 'enable'].includes(phase))
  assert.equal(realpathSync(dirname(fileURLToPath(import.meta.url))), cwd)
  assert.equal(realpathSync(process.env.DSH_HOME), join(cwd, 'dsh'))

  // Supply every stream, including title generation. Never contact an inference service.
  let step = 0
  let sawManual = false
  let sawOpening = false
  ctx.on('user-questions/request', async ({ questions }) => {
    assert.equal(questions[0].options[0].label, '小改动 · v0.1.9')
    assert.equal(questions[0].options[1].label, '新功能 · v0.2.0')
    return { answers: [{ id: 'version', selected: ['小改动 · v0.1.9'] }] }
  }, true)
  ctx.on('llm/stream', async function* (request) {
    const messages = JSON.stringify(request.messages)
    let block = { type: 'text', text: '离线验收回复' }
    if (!request.purpose && messages.includes('你是 YesGo 的开发兔')) {
      step++
      if (step === 1) {
        sawOpening = messages.includes('收到编辑开场白') && messages.includes('导出 ZIP')
        block = toolCall('skill', { name: id }, step)
      }
      if (step === 2) {
        sawManual = ['插件副本编辑', '接下来怎么做', '继续编辑', 'ZIP 压缩包', '负责人审核', '「刷新」', '「更新」']
          .every(text => messages.includes(text))
        block = toolCall('plugin_copy', {}, step)
      }
      if (step === 3) block = toolCall('plugin_read', { path: 'demo.js' }, step)
      if (step === 5) block = toolCall('plugin_version', {}, step)
      if (step === 6) block = toolCall('plugin_edit', { path: 'demo.js', oldText: 'Hello', newText: '你好' }, step)
    }
    const tool = block.type === 'tool-call'
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield tool
      ? { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
      : { type: 'text-delta', index: 0, text: block.text }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 10 } }
    yield { type: 'finish', reason: { kind: tool ? 'tool-calls' : 'stop' } }
  })

  async function verify() {
    await ctx.loader.await()
    const presets = ctx.agentPresets
    const rows = (await presets.list()).filter(row => row.id === id)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].name, '开发兔')
    assert.equal(rows[0].broken, undefined)
    assert.equal(presets.defaultId, 'standard')
    const { workspace } = await import(process.env.MARKET_MODULE)
    const run = workspace(ctx.profileContext.dir, undefined, undefined, ctx)
    const name = '@yesgo-dsh/example'
    const pkg = { name, version: '0.1.8', dsh: { bundle: { patch: './cordis.patch.yml' } } }
    const data = { name, title: '示例', base: { name, version: pkg.version, commit: 'a'.repeat(40) },
      files: { 'package.json': Buffer.from(JSON.stringify(pkg)).toString('base64'),
        'demo.js': Buffer.from('export default "Hello"').toString('base64') } }
    if (phase === 'create') {
      const a = await run('create', data)
      const b = await run('create', data)
      const one = await run('edit', a)
      const two = await run('edit', b)
      assert.ok(one.sessionId && two.sessionId && one.sessionId !== two.sessionId)
      writeFileSync('saved-id', JSON.stringify({ a, b, one: { sessionId: one.sessionId }, two: { sessionId: two.sessionId } }))
    }
    const { a, b, one, two } = JSON.parse(readFileSync('saved-id'))
    assert.deepEqual(await run('edit', a), one)
    assert.deepEqual(await run('edit', b), two)
    const { agent } = await ctx.sessionController.resolveAgent(one.sessionId)
    assert.equal(presets.composedPreset(agent.ctx), id)
    assert.equal(agent.session.header.cwd, realpathSync(a.path))
    const names = ctx.tools.getAll(agent).map(t => t.name)
    for (const name of ['plugin_copy', 'plugin_edit', 'plugin_read', 'plugin_version', 'skill']) assert.ok(names.includes(name), name)
    for (const name of ['write', 'edit', 'bash', 'read', 'plugin_manager', 'web_fetch']) assert.ok(!names.includes(name), name)
    if (phase === 'create') {
      agent.followup({ role: 'user', id: crypto.randomUUID(), source: { kind: 'user' },
        content: [{ type: 'text', text: '开发兔，你好！我想修改「示例」的副本。请先介绍它能做什么，等我确认后再修改。' }] })
      await agent.whenIdle()
      assert.equal(step, 4)
      assert.ok(sawOpening)
      assert.ok(sawManual)
      assert.equal((await run('list')).find(c => c.id === a.id).version, '0.1.8')
      assert.equal(readFileSync(join(a.path, 'demo.js'), 'utf8'), 'export default "Hello"')
      agent.followup({ role: 'user', id: crypto.randomUUID(), source: { kind: 'user' },
        content: [{ type: 'text', text: '确认，把欢迎语改成中文。' }] })
      await agent.whenIdle()
      assert.equal(step, 7)
    }
    const records = await run('list')
    assert.equal(records.find(c => c.id === a.id).version, '0.1.9')
    assert.equal(records.find(c => c.id === b.id).version, '0.1.8')
    assert.equal(readFileSync(join(a.path, 'demo.js'), 'utf8'), 'export default "你好"')
    assert.equal(readFileSync(join(b.path, 'demo.js'), 'utf8'), 'export default "Hello"')
    assert.ok(JSON.stringify(await agent.session.readEvents()).includes('把欢迎语改成中文'))
  }

  // Waiting for Loader while activating a Loader row would deadlock.
  setImmediate(() => verify().then(
    () => console.log('DEV_RABBIT_OK', phase),
    error => console.error(error.stack, 'DEV_RABBIT_FAILED')
  ))
}
