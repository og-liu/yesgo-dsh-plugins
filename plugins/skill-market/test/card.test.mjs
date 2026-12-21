import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardActions, cardStatus, matchesStatus, statusOptions } from '../src/card.js'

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
    primary: '更新', canApply: true, canRemove: true, canEdit: true,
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
test('edit needs the market version even if the installed version can be copied', () => {
  const row = { ...upgrade, version: '1.1.0' }
  assert.equal(cardActions(row, false).canEdit, false)
  assert.equal(cardActions({ ...row, sources: { '1.1.0': {} } }, false).canEdit, true)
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
  assert.equal(cardStatus({ copy: {}, status: '新建模板' }), '新建模板')
})
