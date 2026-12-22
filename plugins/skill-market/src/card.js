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

export function editLabel(copy) {
  if (copy.fresh) return copy.sessionId ? '继续开发' : '开始开发'
  return copy.sessionId ? '继续编辑' : '开始编辑'
}

export function openingPrompt(copy, title) {
  if (copy.fresh) {
    const idea = copy.idea ? '我的想法是：' + copy.idea : '请先问问我，想帮谁解决什么问题。'
    return `开发兔，你好！我想从零做一个叫「${title}」的新插件。${idea}\n\n请先看看这份草稿，和我商量第一版做哪些功能、用起来是什么样。请说明做好后怎么检查、导出并交给负责人审核。等我确认方案后再动手，只改这份草稿，保留首版版本号。`
  }
  return `开发兔，你好！我想修改「${title}」的副本。请先看看这份副本，用简单的话介绍一下它现在能做什么，再举两个例子，说说可以改哪里、改完会是什么样。\n\n然后问问我想实现什么效果。等我确认修改方案后，请只改这份副本，不要动正在使用的插件。`
}
