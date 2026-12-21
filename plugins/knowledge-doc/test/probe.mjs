import { realpathSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'

export const inject = [
  'webServer',
  'agentPresets',
  'agents',
  'agentDefaultModel',
  'skills',
  'tools',
  'loader',
]
export function apply(ctx) {
  const phase = process.env.KDOC_TEST
  const cwd = process.cwd()
  assert.equal(realpathSync(process.env.DSH_HOME), join(cwd, 'dsh'))
  assert.ok(['solo', 'create', 'resume', 'absent'].includes(phase))
  let confirmed = false
  ctx.on(
    'user-questions/request',
    async (request, next) => {
      if (request.questions[0].id !== 'save') return next()
      assert.match(JSON.stringify(request.questions), /值班主管/)
      confirmed = true
      return { answers: [{ id: 'save', selected: ['确认入库'] }] }
    },
    true,
  )
  let step = 0,
    sawReceipt = false
  ctx.on('llm/stream', async function* (request) {
    if (
      phase === 'create' &&
      !request.purpose &&
      JSON.stringify(request.messages).includes('你是 YesGo 的文档兔')
    ) {
      step++
      if (step <= 2) {
        const name = step === 1 ? 'kdoc_list' : 'kdoc_save'
        const args =
          step === 1
            ? { q: '门店交接' }
            : {
                name: '门店交接',
                folder: '示例',
                agents: ['doc-expert', 'doc-expert', 'tw-x'],
                content: '# 门店交接\n异常交由值班主管处理。',
              }
        const block = { type: 'tool-call', name, id: 'fixture-' + step, arguments: JSON.stringify(args) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 10 } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      sawReceipt = JSON.stringify(request.messages).includes('请在知识文档页审核并激活引用')
    }
    const text = '# 草稿\n待核实'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 10 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  async function verify() {
    await ctx.loader.await()
    const route = ctx.webServer.match('/yesgo-knowledge-doc/rpc')
    if (phase === 'absent') {
      assert.notEqual(route?.path, '/yesgo-knowledge-doc/rpc')
      return
    }
    assert.equal(route?.path, '/yesgo-knowledge-doc/rpc')
    async function rpc(action, params = {}) {
      const req = Readable.from([Buffer.from(JSON.stringify({ action, params }))])
      Object.assign(req, {
        method: 'POST',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'content-type': 'application/json', 'x-yesgo-knowledge': '1' },
      })
      const res = new EventEmitter()
      res.writeHead = (code) => (res.status = code)
      res.end = (text) => (res.data = JSON.parse(text))
      await route.handler(req, res)
      assert.equal(res.status, 200, res.data.error)
      return res.data.result
    }
    const first = await rpc('list')
    assert.equal(ctx.agentPresets.defaultId, 'standard')
    if (phase === 'solo') {
      assert.ok(!first.agents.some((a) => a.id === 'doc-expert'))
      assert.equal((await rpc('draft', { name: '测试', agents: [] })).content, '# 草稿\n待核实')
      const reader = ctx.get('yesgoKnowledge').connect(ctx, '测试功能')
      const { id } = await rpc('compose', { name: '独立测试', content: '交接班样例' })
      const b = await rpc('bind', { id, revision: 1, agents: [], features: ['@yesgo-dsh/kdoc-fixture'] })
      assert.equal(reader.query().length, 0)
      const a = await rpc('ref', { id, revision: b.revision, active: true })
      assert.equal(reader.query('交接班').length, 1)
      await rpc('delete', { id, revision: a.revision })
      assert.equal(reader.query().length, 0)
      return
    }
    assert.ok(first.agents.some((a) => a.id === 'doc-expert'))
    const create = (agentPreset) =>
      ctx.agents.create({
        sessionId: crypto.randomUUID(),
        agentOptions: ctx.agentDefaultModel.currentSelection(),
        meta: { cwd, agentPreset },
        setup: async (scope) => {
          await ctx.agentPresets.mount(scope, agentPreset)
        },
      })
    const standard = await create('standard')
    const writer = await create('doc-expert')
    const own = { scope: writer.agent, cwd },
      other = { scope: standard.agent, cwd }
    const find = (name) => ctx.tools.getAll(writer.agent).find((t) => t.name === name)
    const run = (name, args) =>
      find(name).execute(args, { agent: writer.agent, signal: AbortSignal.timeout(5000) })
    assert.ok(!ctx.tools.getAll(standard.agent).some((t) => t.name.startsWith('kdoc_')))
    assert.ok(find('kdoc_list') && find('kdoc_save'))
    if (phase === 'create') {
      writer.agent.followup({
        role: 'user',
        id: crypto.randomUUID(),
        source: { kind: 'user' },
        content: [{ type: 'text', text: '确认将门店交接存入知识文档，绑定文档兔。' }],
      })
      await writer.agent.whenIdle()
      assert.equal(step, 3)
      assert.equal(confirmed, true)
      assert.equal(sawReceipt, true)
    }
    const meta = await run('kdoc_list', { q: '交接' })
    assert.equal(meta.total, 1)
    assert.ok(!JSON.stringify(meta).includes('值班主管'))
    const doc = (await rpc('list', { q: '主管' })).docs[0]
    assert.deepEqual(doc.agents, ['doc-expert'])
    assert.ok(doc.reports['doc-expert'].source)
    const name = 'kdoc-' + doc.id.slice(4, 16)
    const lookup = () => ctx.skills.get(name, own)
    if (phase === 'create') {
      assert.equal(await lookup(), undefined)
      const active = await rpc('ref', { id: doc.id, revision: doc.revision, active: true })
      assert.equal(active.active, true)
    }
    assert.equal(await ctx.skills.get(name, other), undefined)
    assert.equal(await ctx.skills.get(name), undefined)
    const entry = await lookup()
    assert.ok(entry?.content.includes('值班主管'), JSON.stringify(entry))
    assert.ok((await run('skill', { name })).content.includes('值班主管'))
    if (phase === 'resume') {
      const paused = await rpc('ref', { id: doc.id, revision: doc.revision, active: false })
      assert.equal(await lookup(), undefined)
      const active = await rpc('ref', { id: doc.id, revision: paused.revision, active: true })
      const unbound = await rpc('bind', { id: doc.id, revision: active.revision, agents: [] })
      assert.equal(await lookup(), undefined)
      await rpc('delete', { id: doc.id, revision: unbound.revision })
      assert.equal((await rpc('list')).docs.length, 0)
    }
    await writer.dispose()
    await standard.dispose()
  }
  setImmediate(() =>
    verify().then(
      () => console.log('KDOC_OK', phase),
      (e) => console.error(e.stack, 'KDOC_FAILED'),
    ),
  )
}
