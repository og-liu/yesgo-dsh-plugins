import { change } from './market.js'

// Keep the operation alive while DSH switches panels or rebuilds the plugin list.
export function createOperations(api, store) {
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
    async run(requests) {
      if (!requests.length || notice?.busy || !store.read().verified) return
      const results = []
      let kind = 'success'
      for (const { row, action } of requests) {
        const count = requests.length > 1 ? '（' + (results.length + 1) + '/' + requests.length + '）' : ''
        publish({ busy: true, kind: 'progress', name: row.name, action, text: '正在' + action + '「' + row.title + '」' + count })
        try {
          const item = store.read().items.find((x) => x.name === row.name)
          if (!item) throw Error('清单已变化，请重新检查')
          const result = await change(api, item, row, action)
          if (result.restart && kind !== 'error') kind = 'warning'
          results.push(row.title + ' · ' + result.message)
        } catch (e) {
          kind = 'error'
          results.push(row.title + ' · ' + action + '失败，' + (e?.message || '请重新检查'))
        }
      }
      try {
        await store.refresh('changed')
      } finally {
        // DSH can disable a bundle before the package removal fails.
        const state = store.read()
        if (kind === 'error' && requests.length === 1 && requests[0].action === '卸载' && state.verified) {
          const current = state.rows?.find((r) => r.name === requests[0].row.name)
          if (current?.installed && current.canEnable) {
            results[0] += '\n插件仍已安装，当前已停用。可点「启用」恢复使用。'
          }
        }
        const text = kind === 'success' && results.length > 1
          ? results.length + ' 个插件已全部更新'
          : results.join('\n')
        publish({ kind, text })
      }
    },
  }
}
