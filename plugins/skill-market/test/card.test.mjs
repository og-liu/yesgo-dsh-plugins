import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardActions, cardStatus, editLabel, openingPrompt, matchesStatus, statusOptions } from '../src/card.js'

const source = { version: '1.0.0', sources: { '1.0.0': {} } }
const upgrade = { ...source, status: '可更新', current: '1.0.0', action: '更新', removable: true }
test('market filter choices stay fixed for empty and single-status tabs, drafts retain their own states', () => {
  const choices = ['已安装', '未安装', '可更新']
  assert.deepEqual(statusOptions('staff', []), choices)
  assert.deepEqual(statusOptions('plugin', [{ installed: true }]), choices)
  assert.deepEqual(statusOptions('mine', [{ isLink: true, status: '本地链接' }]), ['本地链接'])
  const rows = [upgrade, { installed: true }, { installed: false }]
  const filter = (choice) => rows.filter((row) => matchesStatus(row, choice))
  assert.deepEqual(filter(''), rows)
  assert.deepEqual(filter('已安装'), rows.slice(0, 2))
  assert.deepEqual(filter('未安装'), [rows[2]])
  assert.deepEqual(filter('可更新'), [upgrade])
})
test('market cards keep install, remove and edit capabilities independent', () => {
  assert.deepEqual(cardActions({ ...source, status: '未安装', action: '安装' }, false), {
    primary: '安装', canApply: true, canRemove: false, canEdit: true,
  })
  assert.deepEqual(cardActions({ ...upgrade, status: '已安装', action: null }, false), {
    primary: '已安装', canApply: false, canRemove: true, canEdit: true,
  })
  assert.deepEqual(cardActions(upgrade, false), {
    primary: '更新', canApply: true, canRemove: true, canEdit: false,
  })
})
test('unverified cards preserve labels without permitting mutations', () => {
  assert.deepEqual(cardActions(upgrade, true), {
    primary: '更新', canApply: false, canRemove: false, canEdit: false,
  })
  assert.equal(cardActions({ status: '未安装' }, true).canApply, false)
  assert.equal(cardActions({ ...upgrade, removable: false }, false).canRemove, false)
  assert.equal(cardActions({ ...upgrade, sources: {} }, false).canEdit, false)
  assert.equal(cardActions({ ...upgrade, withdrawn: true, action: null }, false).canEdit, false)
})
test('editing an installed plugin requires the current release, even when both sources are available', () => {
  const row = { ...upgrade, installed: true, current: '0.1.7', version: '0.1.8',
    sources: { '0.1.7': {}, '0.1.8': {} } }
  for (const kind of ['plugin', 'staff']) {
    const actions = cardActions({ ...row, kind }, false)
    assert.equal(actions.canEdit, false)
    assert.equal(actions.canApply, true)
  }
  const failed = { ...row, action: null, status: '检查失败' }
  assert.equal(cardActions(failed, false).canEdit, false)
  assert.equal(cardActions({ ...failed, current: undefined }, false).canEdit, false)
  const updated = { ...row, action: null, status: '已安装', current: '0.1.8' }
  assert.equal(cardActions(updated, false).canEdit, true)
  assert.equal(cardActions({ ...updated, sources: { '0.1.7': {} } }, false).canEdit, false)
})
test('installation labels stay separate from activation and diagnostics', () => {
  const disabled = { ...upgrade, action: null, installed: true, enabled: false, canEnable: true, status: '已安装' }
  assert.equal(cardStatus(disabled), '已安装')
  assert.equal(cardActions(disabled, false).primary, '启用')
  assert.equal(cardActions(disabled, true).canApply, false)
  const update = { ...disabled, action: '更新', status: '可更新' }
  assert.equal(cardStatus(update), '可更新')
  assert.equal(cardActions(update, false).primary, '更新')
  assert.equal(cardStatus({ ...disabled, status: '检查失败' }), '已安装')
  assert.equal(cardStatus({ installed: false, status: '旧包冲突' }), '未安装')
  assert.equal(cardStatus({ copy: {}, status: '新插件' }), '新插件')
})

test('new and existing plugins have separate entry points and opening drafts', () => {
  const fresh = { fresh: true, idea: '列出今天要回访的客户' }
  assert.equal(editLabel(fresh), '开始开发')
  assert.equal(editLabel({ ...fresh, sessionId: 'a' }), '继续开发')
  assert.equal(editLabel({}), '开始编辑')
  assert.equal(editLabel({ sessionId: 'b' }), '继续编辑')
  const prompt = openingPrompt(fresh, '回访助手')
  assert.ok(prompt.includes(fresh.idea) && prompt.includes('回访助手') && prompt.includes('确认方案'))
  assert.match(prompt, /英文名.*中文解释/)
  assert.doesNotMatch(openingPrompt({}, '品牌配置'), /英文名/)
  assert.doesNotMatch(prompt, /修改「|升级版本/)
  assert.match(openingPrompt({ fresh: true }, '回访助手'), /想帮谁/)
  assert.match(openingPrompt({}, '品牌配置'), /修改「品牌配置」的副本/)
})
