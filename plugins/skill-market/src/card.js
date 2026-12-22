import { editRestriction, releaseName } from './drafts.js'
import { local, newer, stable } from './market.js'

// Availability and activation details belong in the dialog, not the installation filter.
export function cardStatus(row) {
  if (row.officialUpdate) return '可更新'
  if (row.firstRelease) return '正式版已上线'
  if (row.copy || row.isLink || row.preview) return row.status
  if (row.action === '更新') return '可更新'
  return (row.installed ?? Boolean(row.current)) ? '已安装' : '未安装'
}

export function statusOptions(tab, rows) {
  return tab === 'mine' ? [...new Set(rows.map(cardStatus))] : ['已安装', '未安装', '可更新']
}

export function matchesStatus(row, status) {
  if (!status) return true
  if (row.preview && status === '未安装') return true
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
    return `开发兔，你好！我想从零做一个叫「${title}」的新插件。${idea}\n\n请先看看这份草稿，和我商量第一版做哪些功能、用起来是什么样。如果还没定英文名，请按用途推荐几个，配上中文解释让我选。请说明做好后怎么检查、导出并交给负责人审核。等我确认方案后再动手，只改这份草稿，保留首版版本号。`
  }
  return `开发兔，你好！我想修改「${title}」的副本。请先看看这份副本，用简单的话介绍一下它现在能做什么，再举两个例子，说说可以改哪里、改完会是什么样。\n\n然后问问我想实现什么效果。等我确认修改方案后，请只改这份副本，不要动正在使用的插件。`
}

// The manager normalizes file: and link: to an absolute path on the DSH host (Mac, Linux or Windows).
export function previewCopies(bundles, copies) {
  const result = new Map()
  for (const b of bundles) {
    if (!b.installed || !local(b)) continue
    const match = /\/yesgo-market-previews\/([a-z0-9-]+-[a-f0-9]{32})-[a-f0-9]{32}$/.exec(b.source.replaceAll('\\', '/'))
    const copy = match && copies.find(c => c.id === match[1] && c.name === b.name)
    if (copy) {
      const preview = { ...copy, active: b.enabled && !b.error, previewVersion: b.version }
      result.set(b.name, preview)
      if (!result.has(releaseName(copy))) result.set(releaseName(copy), preview)
    }
  }
  return result
}

export function previewRow(row, previews) {
  const preview = previews.get(row.name)
  if (!preview || (preview.name === row.name ? row.status !== '本地副本' : row.status !== '未安装')) return row
  // Older previews only recorded the source release. Never compare a draft's own version.
  const legacy = preview.lastOfficial === undefined && preview.base?.name === row.name
  const previous = legacy ? preview.base.version : preview.lastOfficial
  const officialVersion = stable.test(previous) ? previous : undefined
  const officialUpdate = !row.withdrawn && !!officialVersion && newer(row.version, officialVersion)
  const firstRelease = !row.withdrawn && !officialVersion && !!preview.fresh
  return { ...row, installed: false, current: undefined, action: null, canEnable: false, removable: false,
    officialVersion, officialUpdate, firstRelease, legacy,
    preview, status: preview.active ? '预览中' : '预览已停用' }
}

// A second window may have started a preview after the market list was rendered.
export async function guardInstall(name, bundles, listCopies) {
  const drafts = bundles.filter(b => b.installed && local(b) && /^@yesgo-dsh\/plugin-\d+-\d+$/.test(b.name) &&
    b.source.replaceAll('\\', '/').includes('/yesgo-market-previews/'))
  if (!drafts.length) return
  const previews = previewCopies(drafts, await listCopies())
  if (drafts.some(b => !previews.has(b.name))) throw Error('无法核对预览状态，请刷新后重试。')
  if (previews.has(name)) throw Error('该插件正在预览，请刷新后在插件卡片上单独安装正式版。')
}
