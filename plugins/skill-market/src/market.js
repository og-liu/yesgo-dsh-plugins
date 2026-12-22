import { validateSources } from './drafts.js'
export const id = '@yesgo-dsh/skill-market'
export const registry = 'https://registry.npmjs.org/'
export const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/
export const slug = /^[a-z0-9][a-z0-9-]{0,63}$/
const kind = ['staff', 'plugin', 'data']

export function catalog(data) {
  if (data?.schema !== 1 || !Array.isArray(data.items) || data.items.length > 500)
    throw Error('无法识别上架清单')
  const names = new Set()
  for (const x of data.items) {
    if (
      typeof x?.name !== 'string' ||
      !x.name.startsWith('@yesgo-dsh/') ||
      !slug.test(x.name.slice('@yesgo-dsh/'.length)) ||
      x.name === id ||
      names.has(x.name) ||
      !kind.includes(x.kind) ||
      ![x.title, x.description, x.category].every((v) => typeof v === 'string' && v.trim()) ||
      !Array.isArray(x.history) ||
      !x.history.every((v) => typeof v === 'string' && stable.test(v)) ||
      !x.history.includes(x.version) ||
      typeof x.version !== 'string' ||
      (x.conflicts !== undefined &&
        (!Array.isArray(x.conflicts) || !x.conflicts.every((v) => typeof v === 'string'))) ||
      (x.commit !== undefined &&
        (typeof x.directory !== 'string' ||
          typeof x.commit !== 'string' ||
          !/^[a-f0-9]{40}$/.test(x.commit) ||
          !slug.test(x.directory ?? '')))
    ) {
      throw Error('清单包含重复包或无效的包名、版本、来源')
    }
    validateSources(x)
    names.add(x.name)
  }
  return data.items
}
export function newer(target, current) {
  const parts = current.split('.').map(Number)
  for (const [i, v] of target.split('.').entries()) {
    if (+v !== parts[i]) return +v > parts[i]
  }
  return false
}
export const local = (b) => /^(link|file):/.test(b?.source ?? '')
export function classify(item, bundles) {
  const b = bundles.find((b) => b.name === item.name && b.installed)
  const row = {
    ...item,
    installed: Boolean(b),
    current: b?.version,
    enabled: b?.enabled,
    canEnable: false,
    removable: false,
    action: null,
  }
  const block = (status) => ({ ...row, status })
  if (bundles.some((other) => (other.installed || other.enabled) && item.conflicts?.includes(other.name)))
    return block('旧包冲突')
  if (!b) return item.withdrawn ? null : { ...row, status: '未安装', action: '安装' }
  if (local(b)) return block('本地副本')
  if (b.error || b.availability !== 'profile') return block('安装异常')
  if (b.readOnlyReason) return block('只读')
  if (b.update !== 'registry' || !b.source?.startsWith(item.name + '@') || !item.history.includes(b.version))
    return block('来源待核实')
  row.removable = b.removable === true
  if (item.withdrawn) return block('已下架')
  row.canEnable = b.enabled === false
  if (newer(item.version, b.version)) return { ...row, status: '待检查', action: null }
  return block('已安装')
}
function unwrap(reply) {
  if (!reply?.ok) throw Error(reply?.error?.message || 'DSH 管理器不可用，请检查连接和操作权限')
  return reply.value
}
export async function inventory(api) {
  const rows = unwrap(await api.listBundles({}))
  if (!Array.isArray(rows)) throw Error('无法读取本机插件')
  return rows
}
async function check(api, row) {
  if (row?.status !== '待检查') return row
  try {
    const info = unwrap(await api.listVersions(row.name, { registry }))
    if (info.status !== 'listed' || info.installed !== row.current) throw Error()
    const v = info.versions.find((v) => v.version === row.version)
    if (!v) return { ...row, status: '版本未找到' }
    if (!v.bundle || v.incompatible || v.prerelease || v.deprecated) return { ...row, status: '版本不可用' }
    return { ...row, status: '可更新', action: '更新' }
  } catch {
    return { ...row, status: '检查失败' }
  }
}
export async function snapshot(api, items, reuse = []) {
  const bundles = await inventory(api)
  const rows = items.map((i) => classify(i, bundles)).filter(Boolean)
  // Bound concurrency for profiles with many packages.
  const previous = new Map(reuse.map((row) => [row.name, row]))
  let cursor = 0
  async function worker() {
    while (cursor < rows.length) {
      const i = cursor++
      const row = rows[i]
      const last = previous.get(row.name)
      if (
        row.status === '待检查' &&
        last?.action === '更新' &&
        last.current === row.current &&
        last.version === row.version
      ) {
        rows[i] = { ...row, action: last.action, status: last.status }
      } else rows[i] = await check(api, row)
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, rows.length) }, worker))
  return { rows, bundles }
}
// Re-read the live profile before every write. Never approve scripts automatically.
export async function change(api, item, requested, action, guardInstall) {
  const bundles = await inventory(api)
  const localRow = classify(item, bundles)
  const row = action === '更新' ? await check(api, localRow) : localRow
  const allowed =
    (action === '卸载' && row?.removable) ||
    (action === '启用' && row?.canEnable) ||
    ((action === '安装' || action === '更新') && action === row?.action)
  if (
    !allowed ||
    requested.name !== row.name ||
    requested.kind !== row.kind ||
    requested.current !== row.current ||
    requested.version !== row.version
  )
    throw Error('插件状态已变化，请重新检查')
  const { name, version } = item
  if (action !== '卸载') await guardInstall?.(name, bundles)
  let result
  if (action === '启用') {
    result = unwrap(await api.setBundleEnabled(name, true))
  } else if (action === '安装') {
    const spec = name + '@' + version
    const info = unwrap(await api.inspect(spec, { registry }))
    if (
      info.status !== 'accepted' ||
      info.kind !== 'registry' ||
      !info.bundle ||
      info.name !== name ||
      info.version !== version ||
      info.incompatible
    )
      throw Error('DSH 未通过此版本的安装检查，请在官方插件页查看')
    result = unwrap(
      await api.installBundle(spec, {
        registry,
        enabled: true,
        saveExact: true,
        expected: { name, version },
      }),
    )
  } else if (action === '更新') {
    const update = unwrap(await api.updateBundle(name, version, { registry }))
    result = update.result
    if (update.restore) throw Error('更新中断，DSH 已尝试回退，请核对本机状态')
  } else {
    result = unwrap(await api.removeBundle(name))
  }
  if (result?.pendingBuilds?.length) throw Error('有构建脚本待审批，请在 DSH 插件页处理')
  if (result?.error || !['applied', 'restart-required'].includes(result?.application)) {
    throw Error(
      'DSH 未完成' +
        action +
        '（' +
        (result?.error?.code || result?.application || '状态未知') +
        '），请在官方插件页核查',
    )
  }
  const restart = result.application === 'restart-required'
  return { restart, message: action + '完成' + (restart ? '，重启 DSH 后生效' : '') }
}

export async function fetchCatalog(url, previous, request = fetch) {
  const res = await request(url, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  })
  if (!res.ok) throw Error('清单暂时不可用')
  return validateRefresh(await res.json(), previous)
}

export function validateRefresh(data, previous) {
  const items = catalog(data)
  for (const old of previous) {
    const entry = items.find((x) => x.name === old.name)
    if (!entry || !old.history.every((v) => entry.history.includes(v))) throw Error('清单缺少历史记录')
    for (const [v, source] of Object.entries(old.sources ?? {})) {
      const next = entry.sources?.[v]
      if (
        !next ||
        source.commit !== next.commit ||
        Object.keys(source.files).length !== Object.keys(next.files).length ||
        Object.entries(source.files).some(([file, digest]) => next.files[file] !== digest)
      )
        throw Error('历史源码记录被替换')
    }
  }
  return items
}
