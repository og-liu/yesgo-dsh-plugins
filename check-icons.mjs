import { readdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const icon = 'assets/default-logo.png'
const original = readFileSync('plugins/brand/' + icon)
for (const dir of readdirSync('plugins', { withFileTypes: true })) {
  if (!dir.isDirectory()) continue
  const root = 'plugins/' + dir.name + '/'
  const pkg = JSON.parse(readFileSync(root + 'package.json', 'utf8'))
  if (!pkg.name.startsWith('@yesgo-dsh/')) continue
  assert.equal(pkg.exports?.['./icon'], './' + icon, pkg.name + ' 缺少图标入口')
  // Brand predates the dual declaration. Its published icon export is unchanged.
  if (pkg.name !== '@yesgo-dsh/brand' || pkg.icon !== undefined)
    assert.equal(pkg.icon, pkg.exports['./icon'], pkg.name + ' 顶层 icon 必须指向同一品牌图标')
  assert.ok(pkg.files?.includes(icon), pkg.name + ' 需要随包发布图标')
  assert.ok(original.equals(readFileSync(root + icon)), pkg.name + ' 图标与品牌原图不符')
  console.log('✓', pkg.name, 'YesGo 图标')
}
