import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('independent staff preset bundles its manual and only scoped editing tools', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.yesgo.kind, 'staff')
  assert.equal(pkg.name, '@yesgo-dsh/dev-rabbit')
  for (const file of pkg.files) assert.ok(read(file))
  const patch = read(pkg.dsh.bundle.patch)
  assert.match(patch, /id: dev-rabbit\s+name: 开发兔/)
  assert.match(patch, /includeDefaultRoots: false/)
  assert.match(patch, /allow: \[skill, ask_user_question, todo_write, plugin_copy, plugin_read, plugin_edit, plugin_version, plugin_name\]/)
  assert.doesNotMatch(patch, /tool-fs|tool-bash|agent-instructions|default: true/)
  assert.match(read('skills/dev-rabbit/SKILL.md'), /name: dev-rabbit/)
})

test('creation and editing instructions agree with both market paths', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.description, JSON.parse(read('locale/zh.json')).meta.description)
  for (const file of ['docs/DETAIL.md', 'README.md', 'skills/dev-rabbit/SKILL.md']) {
    const content = read(file)
    for (const text of ['新建插件', '创建并开始开发', '继续开发', '继续编辑', '0.1.0', '导出', '审核']) {
      assert.ok(content.includes(text), file + ' missing ' + text)
    }
  }
  assert.match(read('cordis.patch.yml'), /fresh 为 true/)
  assert.match(read('cordis.patch.yml'), /needsVersion 为 true/)
})
