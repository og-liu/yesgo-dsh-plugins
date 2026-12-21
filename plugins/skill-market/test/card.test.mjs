import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardActions } from '../src/card.js'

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
