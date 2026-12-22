import { catalog, fetchCatalog, inventory, snapshot, validateRefresh } from './market.js'

export const interval = 30 * 60 * 1000
const cacheKey = 'yesgo.market.v1'
const pending = ['检查失败', '版本未找到', '版本不可用']
const excluded = ['来源待核实', '安装异常', '旧包冲突', '本地副本', '只读', '已下架']

// Only persist public catalog data and minimal display hints. Never persist local
// paths, raw DSH responses, development files, commands or pending confirmations.
function save(storage, state) {
  try {
    const rows = state.rows.map(({ name, installed, current, status, lastUpdate }) => ({
      name,
      installed,
      current,
      status,
      lastUpdate,
    }))
    storage?.setItem(cacheKey, JSON.stringify({ schema: 1, items: state.items, rows, time: state.time }))
  } catch {
    /* storage denied or full: the in-memory snapshot stays usable */
  }
}
function restore(storage, builtin) {
  try {
    const data = JSON.parse(storage?.getItem(cacheKey))
    const items = validateRefresh(data, builtin)
    const byName = new Map(items.map((i) => [i.name, i]))
    if (
      !Array.isArray(data.rows) ||
      new Set(data.rows.map((r) => r.name)).size !== data.rows.length ||
      items.some((i) => !i.withdrawn && !data.rows.some((r) => r.name === i.name))
    )
      return
    const rows = data.rows.map(({ name, installed, current, status, lastUpdate }) => {
      const item = byName.get(name)
      if (!item || typeof status !== 'string' || (current !== undefined && typeof current !== 'string'))
        throw Error('缓存格式错误')
      const { kind, title, category, description, version } = item
      return {
        name,
        kind,
        title,
        category,
        description,
        version,
        status: status === '已停用' ? '已安装' : status,
        installed: typeof installed === 'boolean' ? installed : Boolean(current),
        current,
        lastUpdate: lastUpdate === true,
        action: status === '可更新' ? '更新' : null,
      }
    })
    if (typeof data.time !== 'string') return
    return { rows, time: data.time, loading: false }
  } catch {
    /* missing, old or damaged cache */
  }
}

export function updateGroups(rows) {
  return {
    updates: rows.filter((r) => r.action === '更新' || r.officialUpdate),
    published: rows.filter((r) => r.firstRelease),
    failed: rows.filter((r) => pending.includes(r.status)),
    blockedRows: rows.filter((r) => excluded.includes(r.status)),
  }
}

export function summary(rows, previous) {
  return {
    type: 'summary',
    ...updateGroups(rows),
    added: rows.filter((r) => !r.withdrawn && !previous.some((i) => i.name === r.name)),
  }
}

// One store per DSH plugin context, independent of the lifetime of a panel.
export function createStore(api, builtin, { storage, now = Date.now, request } = {}) {
  const bundled = catalog(builtin)
  let items = bundled
  let state = {
    items: bundled,
    rows: [],
    bundles: [],
    time: '',
    loading: true,
    ...restore(storage, bundled),
    error: '',
    verified: false,
    refreshing: false,
  }
  let lastOnline = -Infinity
  let active
  const listeners = new Set()
  function set(patch) {
    state = { ...state, ...patch }
    listeners.forEach((fn) => fn())
  }
  async function read(online, manual) {
    const previous = items
    set({ refreshing: true })
    try {
      // GitHub's edge may serve the pre-release index even with cache: 'no-store'.
      // Give explicit checks their own URL without changing the polling schedule.
      const url = manual ? builtin.remote + '?check=' + now() : builtin.remote
      const next = online ? await fetchCatalog(url, previous, request) : previous
      const result = await snapshot(api, next, online ? [] : state.rows)
      // A transient DSH lookup error must not erase a previously verified badge.
      // Keep the hint read-only. No stale row enters the batch update set.
      for (const row of result.rows) {
        if (row.status !== '检查失败') continue
        const old = state.rows.find((r) => r.name === row.name)
        row.lastUpdate =
          old?.current === row.current &&
          old.version === row.version &&
          (old.action === '更新' || old.lastUpdate)
      }
      items = next
      if (online) lastOnline = now()
      const time = new Date(now()).toLocaleTimeString('zh-CN', { hour12: false })
      set({ ...result, items, verified: true, loading: false, refreshing: false, error: '', time })
      save(storage, state)
      return summary(result.rows, previous)
    } catch {
      // On a first offline visit, the bundled catalog can still be browsed.
      let fallback = {}
      if (!state.loading) {
        // Stopping a local preview must remain possible if the remote catalog is offline.
        try { fallback.bundles = await inventory(api) } catch { /* retain the last known state */ }
      } else {
        try {
          fallback = { ...(await snapshot(api, bundled)), items: bundled }
        } catch {
          /* no reliable inventory */
        }
      }
      set({
        ...fallback,
        loading: false,
        refreshing: false,
        verified: false,
        error: '检查未完成，请核实网络和插件管理权限。' + (state.time ? '显示上次读取的记录。' : ''),
      })
      return null
    }
  }
  function refresh(mode = 'auto') {
    const age = now() - lastOnline
    const online = mode === 'manual' || !state.verified || age >= interval || age < 0
    if (active) {
      // Changes arriving during a read must be observed after that read finishes.
      if (mode === 'changed' || (online && !active.online)) {
        const current = active
        if (mode === 'manual') current.force = true
        current.again ||= current.promise.then(() => refresh(current.force ? 'manual' : 'auto'))
        return current.again
      }
      return active.promise
    }
    const job = { online }
    active = job
    job.promise = read(online, mode === 'manual').finally(() => {
      active = null
    })
    return job.promise
  }
  return {
    refresh,
    read: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    untilNext: () => Math.max(0, interval - (now() - lastOnline)),
  }
}
