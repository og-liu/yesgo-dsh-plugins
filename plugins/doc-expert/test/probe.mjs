// Test overlay copied into a disposable Web profile. Excluded from the npm tarball.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const inject = ['agentPresets', 'agents', 'agentDefaultModel', 'systemPrompt', 'skills', 'tools', 'loader', 'pluginManager']
const id = 'doc-expert'
const file = '交接清单.md'
const draft = '# 交接清单\n\n交班人员逐项核对未办事项。\n'
const finalText = draft + '\n记录不一致时请值班主管核对。\n'

function toolCall(name, args, step) {
  return { type: 'tool-call', name, id: 'fixture-' + step, arguments: JSON.stringify(args) }
}

export function apply(ctx) {
  const phase = process.env.DOC_EXPERT_TEST
  const cwd = process.cwd()
  assert.ok(['create', 'resume', 'disable', 'enable'].includes(phase))
  assert.equal(realpathSync(dirname(fileURLToPath(import.meta.url))), cwd)
  assert.equal(realpathSync(process.env.DSH_HOME), join(cwd, 'dsh'))

  // Supply every stream, including title generation. Never contact an inference service.
  let step = 0
  let sawManual = false
  ctx.on('llm/stream', async function* (request) {
    const messages = JSON.stringify(request.messages)
    let block = { type: 'text', text: '离线验收回复' }
    if (!request.purpose && messages.includes('你是 YesGo 的文档兔')) {
      step++
      if (step === 1) block = toolCall('skill', { name: id }, step)
      if (step === 2) {
        sawManual = messages.includes('按场景裁剪')
        block = toolCall('write', { file_path: file, content: draft }, step)
      }
      if (step === 4 || step === 6) block = toolCall('read', { file_path: file }, step)
      if (step === 5) block = toolCall('edit', { file_path: file, old_string: draft, new_string: finalText }, step)
      if (step === 7) block = toolCall('present', { files: [{ path: file }] }, step)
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
    if (phase === 'disable' || phase === 'enable') {
      assert.equal(rows.length, phase === 'disable' ? 1 : 0)
      await ctx.pluginManager.setBundleEnabled('@yesgo-dsh/doc-expert', phase === 'enable')
      return
    }
    assert.equal(rows.length, 1)
    assert.equal(rows[0].name, phase === 'create' ? '文档兔旧版' : '文档兔')
    assert.equal(rows[0].broken, undefined)
    assert.equal(presets.defaultId, 'standard')
    const agentOptions = ctx.agentDefaultModel.currentSelection()
    const create = preset => ctx.agents.create({
      sessionId: 'session-' + crypto.randomUUID(), agentOptions,
      meta: { cwd, agentPreset: preset },
      setup: async scope => { await presets.mount(scope, preset) }
    })
    const { agent: standard } = await create('standard')
    assert.equal(await ctx.skills.get(id, { scope: standard, cwd }), undefined)
    const handle = phase === 'create' ? await create(id) : await ctx.agents.resume({
      resumeSessionId: readFileSync('saved-id', 'utf8'), agentOptions,
      setup: async (scope, agent) => {
        const saved = presets.presetForSession(agent.session)
        assert.equal(saved, id)
        await presets.mount(scope, saved)
      }
    })
    const { agent } = handle
    assert.equal(presets.composedPreset(agent.ctx), id)
    const manual = await ctx.skills.get(id, { scope: agent, cwd })
    assert.ok(manual?.content.includes('操作流程'))
    const names = ctx.tools.getAll(agent).map(tool => tool.name)
    for (const tool of ['read', 'write', 'skill', 'ask_user_question', 'present']) assert.ok(names.includes(tool), tool)
    for (const tool of ['bash', 'plugin_manager', 'web_fetch', 'kdoc_save']) assert.ok(!names.includes(tool), tool)
    const prompt = await ctx.systemPrompt.assemble({ agent, scope: agent, session: agent.session })
    assert.match(JSON.stringify(prompt.sections), /你是 YesGo 的文档兔/)
    if (phase === 'create') {
      for (const text of ['按写作手册起草交接清单，另存到工作区。', '补上记录不一致时找值班主管核对，交付文件。']) {
        agent.followup({ role: 'user', id: crypto.randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] })
        await agent.whenIdle()
      }
      assert.equal(step, 8)
      assert.ok(sawManual)
      assert.equal(presets.presetForSession(agent.session), id)
      await assert.rejects(presets.select(agent, 'standard'), /already started/)
      writeFileSync('saved-id', agent.id)
    }
    const events = await agent.session.readEvents()
    const files = events.filter(event => event.type === 'deliverables/presented')
    assert.equal(files.length, 1)
    assert.equal(files[0].data.files[0].path, join(cwd, file))
    assert.equal(readFileSync(file, 'utf8'), finalText)
    await handle.dispose()
  }

  // Waiting for Loader while activating a Loader row would deadlock.
  setImmediate(() => verify().then(
    () => console.log('DOC_EXPERT_OK', phase),
    error => console.error(error.stack, 'DOC_EXPERT_FAILED')
  ))
}
