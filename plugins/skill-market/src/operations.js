import { change } from './market.js'

// Use the whole tab, never just the search results or the current page.
export function bulkTargets(tab, rows) {
  if (tab !== 'staff' && tab !== 'plugin') return null
  const targets = { 更新: [], 安装: [], 卸载: [] }
  const seen = new Set()
  for (const row of rows) {
    if (row.kind !== tab || seen.has(row.name)) continue
    seen.add(row.name)
    if (row.action === '更新' || row.action === '安装') targets[row.action].push(row)
    if (row.removable === true) targets.卸载.push(row)
  }
  return targets
}

// Keep the operation alive while DSH switches panels or rebuilds the plugin list.
export function createOperations(api, store, guardInstall) {
  let notice = null
  const listeners = new Set()
  function publish(next) {
    notice = next
    listeners.forEach((fn) => fn())
  }
  return {
    read: () => notice,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    dismiss(expected) {
      if (expected === notice && !notice?.busy) publish(null)
    },
    notify(text, kind = 'success') {
      if (!notice?.busy) publish({ kind, text })
    },
    async preview(title, action, apply) {
      if (notice?.busy) return
      publish({ busy: true, kind: 'progress', text: '正在' + action + '「' + title + '」…' })
      let next
      try {
        const { restart, interrupted } = await apply()
        const text = interrupted ? '原插件已卸下，请重启 DSH 后再操作。'
          : restart ? '请重启 DSH 让切换生效。'
          : action === '停止预览' ? '已停止预览，草稿和对话已保留'
          : action === '安装' ? '已切回正式版' : '正在预览，请打开插件查看效果'
        next = { kind: restart ? 'warning' : 'success', text: title + ' · ' + text }
      } catch (error) {
        next = { kind: 'error', text: error.message }
      }
      try { await store.refresh('changed') } finally { publish(next) }
    },
    async run(requests) {
      if (!requests.length || notice?.busy || !store.read().verified) return
      const failures = []
      let restart = false
      let message
      const total = requests.length
      const action = requests[0].action
      if (requests.some((request) => request.action !== action)) return
      for (const [index, { row }] of requests.entries()) {
        const count = total > 1 ? '（' + (index + 1) + '/' + total + '）' : ''
        publish({ busy: true, kind: 'progress', name: row.name, action, text: '正在' + action + '「' + row.title + '」' + count })
        try {
          const state = store.read()
          const item = state.verified && state.items.find((x) => x.name === row.name)
          if (!item) throw Error('清单已变化，请重新检查')
          const result = await change(api, item, row, action, guardInstall)
          restart ||= result.restart
          message = row.title + ' · ' + result.message
        } catch (e) {
          failures.push({ row, reason: e?.message || '请重新检查' })
        }
      }
      try {
        await store.refresh('changed')
      } finally {
        // DSH can disable a bundle before the package removal fails.
        const state = store.read()
        const details = failures.map(({ row, reason }) => {
          const current = state.verified && state.rows?.find((r) => r.name === row.name)
          const recovery = action === '卸载' && current?.installed && current.canEnable
            ? '\n插件仍已安装，当前已停用。可点「启用」恢复使用。'
            : ''
          return row.title + ' · ' + action + '失败，' + reason + recovery
        })
        const kind = failures.length ? 'error' : restart ? 'warning' : 'success'
        let text = details[0] ?? message
        if (total > 1) {
          const summary = failures.length
            ? action + '成功 ' + (total - failures.length) + ' 个，失败 ' + failures.length + ' 个'
            : total + ' 个插件已全部' + action
          text = [summary + (restart ? '，重启 DSH 后生效' : ''), ...details].join('\n')
        }
        publish({ kind, text })
      }
    },
  }
}
