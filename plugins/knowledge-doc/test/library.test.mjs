import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { Library } from '../host/library.js'
import { judge } from '../host/dedup.js'
import { skills, tools, roster } from '../host/bridge.js'
import { service, route } from '../index.js'
import { visible, skillName } from '../shared/document.js'

const roles = [
  { id: 'doc-expert', name: '文档兔' },
  { id: 'standard', name: '标准' },
  { id: '.archived' },
  { id: 'bad', broken: 'error' },
]
const ctx = { agentPresets: { list: async () => roles, composedPreset: (ctx) => ctx.preset } }
const own = { ctx: { preset: 'doc-expert' } }
const std = { ctx: { preset: 'standard' } }
const input = {
  name: '签收记录',
  content: '# 签收记录\n确认签收现场情况。',
  folder: '门店',
  agents: ['doc-expert', 'doc-expert', 'tw-x'],
}
const args = (d) => ({ id: d.id, revision: d.revision })
const binary = (name, text, body = '') => ({ name, base64: Buffer.from(text).toString('base64'), body })
const active = (lib, d) => lib.change('ref', { ...args(d), active: true })
function setup(t, sources = async () => [], file = ':memory:') {
  const db = new Library(file, () => roster(ctx), sources)
  if (t) t.after(() => db.close())
  return db
}
async function create(lib) {
  const result = await lib.create(input, 'draft')
  return lib.get(result.id)
}

test('查档只给文档兔看元数据，取消入库不落盘，确认入库保留部分绑定回执', async (t) => {
  const db = setup(t)
  let label = '取消'
  const bridge = tools(
    {
      ...ctx,
      userQuestions: {
        async ask() {
          return { answers: [{ id: 'save', selected: [label] }] }
        },
      },
    },
    db,
  )
  const exec = { agent: own, signal: new AbortController().signal }
  assert.deepEqual(bridge.getAll(std), [])
  const save = bridge.get('kdoc_save', own)
  assert.equal((await save.execute(input, exec)).ok, false)
  assert.equal(db.list().length, 0)
  label = '确认入库'
  assert.equal((await save.execute(input, { ...exec, agent: std })).ok, false)
  const result = await save.execute(input, exec)
  assert.deepEqual(result.bound, ['doc-expert'])
  assert.deepEqual(result.rejected, ['tw-x'])
  assert.equal(result.active, false)
  const list = bridge.get('kdoc_list', own)
  assert.equal((await list.execute({ q: '现场' }, exec)).total, 0)
  const answer = await list.execute({ q: '门店' }, exec)
  assert.equal(answer.docs[0].id, result.id)
  assert.ok(!JSON.stringify(answer).includes('现场'))
  assert.equal((await save.execute(input, exec)).ok, false)
  assert.equal(db.list().length, 1)
})
test('上传、编辑、同名保护、正文和岗位名称搜索、文件夹及联合筛选', async (t) => {
  const db = setup(t)
  const doc = await create(db)
  const { id } = await db.create(binary('草稿.txt', '访谈原文'))
  assert.equal(db.list('访谈')[0].id, id)
  await assert.rejects(db.create(binary('草稿.TXT', '覆盖')), /同名/)
  assert.equal(db.list('文档兔', await db.roster())[0].id, doc.id)
  assert.equal(db.list('门店')[0].name, '签收记录.md')
  await active(db, doc)
  assert.equal(visible(db.list(), 'on', '门店').length, 1)
  assert.equal(visible(db.list(), 'off', null).length, 1)
  const moved = await db.change('folder', { ...args(db.get(id)), folder: '草案' })
  await db.change('save', { ...args(moved), ...binary('改名.md', '新内容', '伪造索引') })
  assert.equal(db.list('伪造索引').length, 0)
  assert.equal(db.list('访谈').length, 0)
  assert.equal(db.list('新内容')[0].folder, '草案')
  assert.equal(Buffer.from(db.read(id).base64, 'base64').toString(), '新内容')
})
test('绑定不推送，显式激活，暂停后旧缓存和其他岗位均读不到', async (t) => {
  const db = setup(t)
  const provider = skills(ctx, db)
  const doc = await create(db)
  assert.deepEqual(await provider.list({ scope: own }), [])
  const current = await active(db, doc)
  const [candidate] = await provider.list({ scope: own })
  assert.equal(candidate.name, skillName(doc.id))
  assert.ok((await provider.get(candidate, { scope: own })).content.includes('签收现场'))
  assert.deepEqual(await provider.list({ scope: std }), [])
  assert.equal(await provider.get(candidate, { scope: std }), undefined)
  await db.change('ref', { ...args(current), active: false })
  assert.equal(await provider.get(candidate, { scope: own }), undefined)
})
test('已激活文档编辑后载入新内容，新增岗位需再激活，撤销绑定立即生效', async (t) => {
  const db = setup(t)
  const a = await active(db, await create(db))
  const b = await db.change('save', { ...args(a), ...binary('test.md', '新规定') })
  assert.equal(db.references('doc-expert', '新规定')[0].body, '新规定')
  const c = await db.change('bind', { ...args(b), agents: ['standard', 'doc-expert'] })
  assert.equal(c.active, false)
  const d = await active(db, c)
  assert.equal(db.references('standard').length, 1)
  const e = await db.change('bind', { ...args(d), agents: ['standard'] })
  assert.equal(db.references('doc-expert').length, 0)
  assert.equal(db.references('standard').length, 1)
  await db.change('delete', args(e))
  assert.equal(db.references('standard').length, 0)
  assert.throws(() => db.read(d.id), /删除/)
})
test('重复按岗位跳过，其他岗位可引用，重新判重后刷新授权', async (t) => {
  let same = true
  const db = setup(t, async (id) =>
    same && id === 'standard' ? [{ name: '手册', text: input.content }] : [],
  )
  const b = await db.change('bind', { ...args(await create(db)), agents: ['standard', 'doc-expert'] })
  assert.equal(b.reports.standard.status, 'duplicate')
  const a = await active(db, b)
  assert.equal(a.active, true)
  assert.equal(db.references('standard').length, 0)
  assert.equal(db.references('doc-expert').length, 1)
  same = false
  const next = await db.change('dedup', args(a))
  assert.notEqual(next.reports.standard.status, 'duplicate')
  assert.equal(db.list().length, 1)
})
test('判重折叠全角大小写和标点，短句不误伤', () => {
  const body = '交接签收流程abc' + '每晚完成后交给下一班，确认未办事项。如不一致通知当班主管。'.repeat(12)
  assert.equal(judge(body, [{ name: '岗位', text: body.replace('abc', 'ＡＢＣ。') }]).status, 'duplicate')
  assert.equal(judge('交接签收', [{ text: body }]).status, 'partial')
  assert.equal(judge(body, [{ text: '另外一套完全无关的东西' }]).status, 'distinct')
})
test('无正文的图片先保留原件，补录后才允许引用', async (t) => {
  const db = setup(t)
  const item = binary('收货.png', 'binary')
  const { id } = await db.create(item)
  const b = await db.change('bind', { ...args(db.get(id)), agents: ['standard'] })
  await assert.rejects(active(db, b), /补充/)
  const c = await db.change('save', { ...args(b), ...item, body: '验收资料' })
  assert.equal((await active(db, c)).active, true)
  assert.equal(db.read(id).base64, item.base64)
})
test('过滤异常和归档岗位，名册临时为空时保留绑定，移除失效岗位后撤回', async (t) => {
  const db = setup(t)
  assert.deepEqual(
    (await db.roster()).map((a) => a.id),
    ['doc-expert', 'standard'],
  )
  const a = await active(db, await create(db))
  await assert.rejects(db.change('bind', { ...args(a), agents: ['.archived'] }), /不可用/)
  db.prune([])
  assert.equal(db.get(a.id).active, true)
  db.prune(['standard'])
  assert.deepEqual(db.get(a.id).agents, [])
  assert.equal(db.get(a.id).active, false)
})
test('同一版本并发更新只有一次成功，过期页面不得删除和覆盖', async (t) => {
  const db = setup(t)
  const doc = await create(db)
  const changes = await Promise.allSettled([active(db, doc), active(db, doc)])
  assert.equal(changes.filter((a) => a.status === 'fulfilled').length, 1)
  await assert.rejects(db.change('delete', args(doc)), /已发生变化/)
  await assert.rejects(db.change('folder', { ...args(doc), folder: '其他' }), /已发生变化/)
})
test('冷启动保留显式暂停，独立库不共享数据', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kdoc-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'test.sqlite')
  const first = setup(null, undefined, file)
  const activeDoc = await active(first, await create(first))
  await first.change('ref', { ...args(activeDoc), active: false })
  first.close()
  const again = setup(t, undefined, file)
  assert.equal(again.list().length, 1)
  assert.equal(again.references('doc-expert').length, 0)
  assert.equal(setup(t).list().length, 0)
})
test('拒绝路径、无效编码、空文档和不支持的类型', async (t) => {
  const db = setup(t)
  for (const item of [
    binary('../test.txt', 'x'),
    binary('a.html', 'x'),
    binary('b.txt', ''),
    { name: 'x.txt', base64: '@/#' },
    binary('x.txt', Buffer.from([255])),
  ])
    await assert.rejects(db.create(item))
  assert.equal(db.list().length, 0)
})
test('管理请求限定本机同源，不能伪造岗位从 HTTP 查正文', async (t) => {
  const db = setup(t)
  const handler = route(service(ctx, db)).handler
  const invoke = async (action, headers = {}, address = '127.0.0.1') => {
    const req = Readable.from([Buffer.from(JSON.stringify({ action, params: {} }))])
    Object.assign(req, {
      socket: { remoteAddress: address },
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yesgo-knowledge': '1',
        host: 'localhost',
        ...headers,
      },
    })
    const res = new EventEmitter()
    res.writeHead = (s) => (res.code = s)
    res.end = () => {}
    await handler(req, res)
    return res.code
  }
  assert.equal(await invoke('list'), 200)
  assert.equal(await invoke('list', { origin: 'https://example.org' }), 403)
  assert.equal(await invoke('list', {}, '192.0.2.1'), 403)
  assert.equal(await invoke('list', { 'x-yesgo-knowledge': '0' }), 403)
  assert.equal(await invoke('query'), 400)
})

test('功能独立注册，单独激活、暂停、解绑和断开，不能跨功能读取', async (t) => {
  const { features } = await import('../host/features.js')
  const db = setup(t)
  const api = features(db)
  const id = '@yesgo-dsh/feature-a'
  let dispose
  const reader = api.connect(
    { fiber: { entry: { options: { name: id } } }, on: (_, fn) => (dispose = fn) },
    '功能甲',
  )
  const other = api.connect(
    { fiber: { entry: { options: { name: '@yesgo-dsh/feature-b' } } }, on: () => {} },
    '功能乙',
  )
  const doc = await create(db)
  await assert.rejects(db.change('bind', { ...args(doc), agents: [], features: ['fake'] }), /未接入/)
  const b = await db.change('bind', { ...args(doc), agents: [], features: [id, id] })
  assert.equal(reader.query().length, 0)
  const a = await active(db, b)
  assert.equal(reader.query('现场')[0].id, doc.id)
  assert.equal(other.query().length, 0)
  assert.equal(db.references('doc-expert').length, 0)
  const p = await db.change('ref', { ...args(a), active: false })
  assert.equal(reader.query().length, 0)
  const again = await active(db, p)
  await db.change('bind', { ...args(again), agents: [], features: [] })
  assert.equal(reader.query().length, 0)
  dispose()
  assert.throws(() => reader.query(), /失效/)
})

test('按正文关键词检索只返回当前岗位已激活且未撤回的引文', async (t) => {
  const db = setup(t)
  const query = () =>
    tools(ctx, db)
      .get('kdoc_list', own)
      .execute({ searchBody: true, q: '现场' }, { agent: own, signal: new AbortController().signal })
  const doc = await create(db)
  assert.equal((await query()).total, 0)
  const a = await active(db, doc)
  const [hit] = (await query()).docs
  assert.equal(hit.skill, skillName(doc.id))
  assert.ok(hit.excerpt.includes('现场'))
  await db.change('ref', { ...args(a), active: false })
  assert.equal((await query()).total, 0)
})
