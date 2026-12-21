import { check, field } from './library.js'

// In-process API for trusted YesGo plugins. The caller owns the registration lifetime.
// No feature identifier from an HTTP request selects the reader.
export function features(db) {
  const active = new Map()
  db.features = () => Array.from(active, ([id, item]) => ({ id, name: item.name }))
  return {
    connect(caller, title) {
      const id = caller?.fiber?.entry?.options?.name
      check(
        typeof id === 'string' && /^@yesgo-dsh\/[a-z][a-z0-9-]*$/.test(id) && !active.has(id),
        '功能插件不可用或已接入',
      )
      const entry = { name: field(title, 50) }
      check(entry.name, '缺少功能名称')
      caller.on('dispose', () => {
        if (active.get(id) === entry) active.delete(id)
      })
      active.set(id, entry)
      return Object.freeze({
        query(q = '') {
          check(active.get(id) === entry, '功能接入已失效')
          return db.featureDocs(id, q)
        },
      })
    },
  }
}
