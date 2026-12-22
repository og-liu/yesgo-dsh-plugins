import { editRestriction } from './drafts.js'

// Availability and activation details belong in the dialog, not the installation filter.
export function cardStatus(row) {
  if (row.copy || row.isLink) return row.status
  if (row.action === '更新') return '可更新'
  return (row.installed ?? Boolean(row.current)) ? '已安装' : '未安装'
}

export function statusOptions(tab, rows) {
  return tab === 'mine' ? [...new Set(rows.map(cardStatus))] : ['已安装', '未安装', '可更新']
}

export function matchesStatus(row, status) {
  if (!status) return true
  // An upgrade is also an installed package, even when the card shows its update badge.
  if (status === '已安装' && row.action === '更新') return true
  return cardStatus(row) === status
}

// A cached status can supply the label, but never authorizes an operation.
export function cardActions(row, blocked) {
  const primary = row.action || (row.canEnable ? '启用' : cardStatus(row) === '已安装' ? '已安装' : '安装')
  return {
    primary,
    canApply: !blocked && (row.action === '安装' || row.action === '更新' || row.canEnable === true),
    canRemove: !blocked && row.removable === true,
    canEdit: !blocked && !row.withdrawn && Boolean(row.sources?.[row.version]) && !editRestriction(row),
  }
}
