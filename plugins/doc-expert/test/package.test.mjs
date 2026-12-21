import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const pkg = JSON.parse(read('package.json'))
const patch = read(pkg.dsh.bundle.patch)
const skill = read('skills/doc-expert/SKILL.md')

test('package resolves its bundled manual and both localized detail views', () => {
  const resolve = createRequire(import.meta.url).resolve
  assert.equal(resolve(pkg.name + '/package.json'), fileURLToPath(new URL('package.json', root)))
  assert.equal(pkg.yesgo.kind, 'staff')
  assert.equal(pkg.yesgo.title, '文档兔')
  assert.equal(pkg.name, '@yesgo-dsh/doc-expert')
  assert.ok(patch.includes("resolve('" + pkg.name + "/package.json')"))
  for (const lang of ['zh', 'en']) {
    const { meta } = JSON.parse(readFileSync(resolve(pkg.name + '/locale/' + lang + '.json')))
    assert.ok(meta.title && meta.description && pkg.files.includes(meta.detail))
  }
  for (const path of pkg.files) {
    assert.ok(statSync(new URL(path, root)).isFile())
    assert.doesNotMatch(path, /(?:^|\/)(?:memory|test|\.env|node_modules)(?:\/|$)/)
  }
  assert.equal(pkg.exports['./icon'], pkg.icon)
  assert.ok(pkg.files.includes(pkg.icon.slice(2)))
  assert.ok(pkg.files.includes('skills/doc-expert/SKILL.md'))
  assert.ok(pkg.files.includes(pkg.dsh.bundle.patch.slice(2)))
})

test('one stable role, one manual and no global preset override', () => {
  assert.deepEqual(patch.match(/^- .+$/gm), ['- insert:'])
  assert.equal(patch.match(/@deepseek-ai\/dsh-agent-preset'/g)?.length, 1)
  assert.match(patch, /id: preset-doc-expert\n/)
  assert.match(patch, /id: doc-expert\n +name: 文档兔/)
  assert.match(skill, /^---\nname: doc-expert\ndescription: .+\n---/)
  assert.match(patch, /includeDefaultRoots: false/)
  assert.doesNotMatch(patch, /selectedDefault|preset-standard|preset-chat|tool-bash|tool-pwsh|dsh-plugin-manager/)
})

test('writing, handoff and optional knowledge tools stay distinct', () => {
  const tools = patch.match(/allow: \[([^\]]+)\]/)[1].split(/,\s*/)
  assert.deepEqual(tools.sort(), ['ask_user_question', 'edit', 'glob', 'grep', 'kdoc_list', 'kdoc_save', 'present', 'read', 'read_image', 'skill', 'todo_write', 'write'])
  for (const term of ['待确认', '责任人', '异常处理', '返修', 'present', 'kdoc_list', 'kdoc_save', 'bound', 'rejected', '激活引用', '尚未入库'])
    assert.ok(skill.includes(term), term)
  assert.doesNotMatch(patch + skill, /\.agent-presets|tianwang|artifact_publish|team_memory|127\.0\.0\.1|\/Users\/|DSH_HOME|tw-knowledge-doc/)
})
