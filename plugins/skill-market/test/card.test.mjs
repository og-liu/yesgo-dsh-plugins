import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardActions, cardStatus } from '../src/card.js'

const source = { sources: { '1.0.0': {} } }
const upgrade = { ...source, status: '可更新', current: '1.0.0', action: '更新', removable: true }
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
