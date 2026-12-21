// Optional DOM test, with jsdom, React and ReactDOM available on NODE_PATH.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { Library } from '../host/library.js'
import { service } from '../index.js'
import { openOffice, decode, prepare } from '../src/files.js'
import { strToU8, strFromU8, zipSync, unzipSync } from 'fflate'
import { utils, write } from 'xlsx'
const require = createRequire(import.meta.url)
const { JSDOM } = require('jsdom')
const { window } = new JSDOM('<div id="host"></div>', { url: 'http://localhost/' })
for (const key of ['document', 'DOMParser', 'XMLSerializer', 'HTMLElement', 'Event', 'MouseEvent'])
  globalThis[key] = window[key]
globalThis.window = window
const React = require('react')
const { createRoot } = require('react-dom/client')
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
window.HTMLDialogElement.prototype.close = function () {
  this.open = false
}
const $ = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const tick = () => delay(25)
const click = async (selector) => {
  const button = typeof selector === 'string' ? $(selector) : selector
  assert.ok(button && !button.disabled, String(selector))
  button.click()
  await tick()
}
const button = (text) => all('button').find((b) => b.textContent === text)
async function type(element, value) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}
const legacy = utils.book_new()
utils.book_append_sheet(
  legacy,
  utils.aoa_to_sheet([
    ['门店', '核对'],
    ['甲', 8],
  ]),
  '清单',
)
const xls = openOffice(new Uint8Array(write(legacy, { type: 'array', bookType: 'xls' })), 'xls')
assert.ok(xls.body.includes('门店'))
assert.ok(xls.save(new Map([[xls.pages[0].rows[1][0], '门店乙']])).body.includes('门店乙'))
console.log('✓ xls 旧表预览、编辑与重读')
for (const ext of ['docx', 'pptx', 'xlsx']) {
  const office =
    ext === 'docx'
      ? 'word/document.xml'
      : ext === 'pptx'
        ? 'ppt/slides/slide1.xml'
        : 'xl/worksheets/sheet1.xml'
  const content =
    ext === 'xlsx'
      ? '<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="B1"><f>1+1</f><v>2</v></c></row></worksheet>'
      : '<document xmlns:w="urn:test"><w:p><w:r><w:t>交</w:t><w:t>接</w:t></w:r></w:p></document>'
  const bytes = zipSync({
    [office]: strToU8(content),
    'xl/workbook.xml': strToU8('<workbook><sheet name="表一"/></workbook>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>交接</t></si></sst>'),
    'keep.bin': strToU8('stable'),
  })
  const upload = await prepare(
    {
      name: '样例.' + ext,
      size: bytes.length,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    },
    '样例',
  )
  assert.ok(upload.body.includes('交接'))
  const parsed = openOffice(decode(upload.base64), ext)
  const row = parsed.pages[0].rows[0]
  if (ext === 'xlsx') assert.ok(row[1].readonly)
  const edited = parsed.save(new Map([[row[0], '新稿 & <修订>']]))
  assert.ok(edited.body.includes('新稿 & <修订>'))
  assert.equal(strFromU8(unzipSync(decode(edited.base64))['keep.bin']), 'stable')
  console.log('✓', ext, '正文提取、编辑、重读、非文字部件保留')
}
const roles = [
  { id: 'doc-expert', name: '文档兔' },
  { id: 'standard', name: '标准' },
]
const db = new Library(
  ':memory:',
  async () => roles,
  async () => [],
)
const ctx = {
  agentPresets: { list: async () => roles },
  agentDefaultModel: { currentSelection: () => ({}) },
  llm: {
    async *stream(options) {
      yield {
        type: 'text-delta',
        text: options.system.includes('JSON')
          ? '{"目的":["明确职责"],"工作流程":["班前核对"],"注意事项":["及时上报"]}'
          : '# 交接草稿',
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
}
const call = service(ctx, db)
globalThis.fetch = async (url, options) => {
  assert.equal(url, '/yesgo-knowledge-doc/rpc')
  const { action, params } = JSON.parse(options.body)
  const result = await call(action, params, options.signal)
  return { json: async () => ({ result }) }
}
let plugin, main, sidebar, session
window.__ModuleLoader__ = {
  load(row) {
    assert.equal(row.id, '@yesgo-dsh/knowledge-doc')
    plugin = row.factory(require)
  },
}
await import('../dist/client.js')
plugin.apply({
  slots: {
    inject: (id, fn) => fn(),
    register: (options, fn) => {
      if (options.name === 'main') main = fn
      else sidebar = options
    },
  },
  uiWorkspace: { startSession: (_, options) => (session = options) },
})
assert.equal(sidebar.label(), '知识文档')
const root = createRoot($('#host'))
root.render(React.createElement(main))
await delay(120)
assert.ok(document.body.textContent.includes('还没有知识文档'))
await click(button('上传文档'))
const input = $('input[type=file]')
const blob = new TextEncoder().encode('门店制度')
Object.defineProperty(input, 'files', {
  value: [{ name: '交接.md', size: blob.length, arrayBuffer: async () => blob.buffer }],
})
input.dispatchEvent(new Event('change', { bubbles: true }))
await tick()
await click($('dialog .primary'))
assert.equal($('.kd-name').textContent, '交接.md')
await click('.kd-name')
await type($('textarea'), '检查核对')
await click($('dialog .primary'))
assert.equal(db.list('核对').length, 1)
await click('[title="绑定智能体"]')
await click('input[type=checkbox]')
await click('dialog .primary')
assert.equal(db.references('doc-expert').length, 0)
await click('[aria-label="激活引用"]')
await click('dialog .primary')
assert.equal(db.references('doc-expert').length, 1)
await click(button('未引用'))
assert.equal($('.kd-name'), null)
await click(button('清空筛选'))
await click('[aria-label="暂停引用"]')
await click('button[aria-label="删除文档"]')
await click('.danger')
assert.equal(db.list().length, 0)
console.log('✓ 上传、编辑、绑定、激活、筛选、暂停、删除')
await click(button('AI 写知识文档'))
await type($('dialog input'), '交接')
await click(button('生成建议'))
await click(button('明确职责'))
await click(button('生成草稿'))
assert.equal($('dialog textarea').value, '# 交接草稿')
await type($('dialog textarea'), '# 确认稿')
await click(button('确认入库'))
assert.equal(db.list('确认稿').length, 1)
await click(button('AI 写知识文档'))
await type($('dialog input'), '新的手册')
await click(button('对话撰写'))
assert.equal(session.agentPreset, 'doc-expert')
assert.ok(session.prompt.includes('新的手册'))
assert.equal(session.whenDraftExists, 'keep')
console.log('✓ AI 建议、草稿审核、入库、转文档兔未发送草稿')
root.unmount()
db.close()
window.close()
