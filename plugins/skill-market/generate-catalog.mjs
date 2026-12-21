import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { catalog, id, slug, stable, validateRefresh, newer } from './src/market.js'
import { sourceFor } from './index-source.mjs'

const prefix = '@yesgo-dsh/'
const packagePath = (name) => '/' + name.replace('/', '%2f')
async function registry(path) {
  const r = await fetch('https://registry.npmjs.org' + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
  })
  if (!r.ok) throw Error(path + ' HTTP ' + r.status)
  return r.json()
}
const text = (x, fallback) => (typeof x === 'string' && x.trim() ? x.trim() : fallback)

export async function generate(previous, get = registry, resolve = sourceFor) {
  const old = new Map(catalog(previous).map((x) => [x.name, x]))
  const org = await get('/-/org/yesgo-dsh/package')
  if (!org || typeof org !== 'object' || Array.isArray(org) || !Object.hasOwn(org, id))
    throw Error('组织包列表不完整')
  // Keep querying known names even when the organization listing is behind.
  const names = new Set([...old.keys(), ...Object.keys(org)])
  const items = []
  for (const name of names) {
    if (name === id || !name.startsWith(prefix) || !slug.test(name.slice(prefix.length))) continue
    const prior = old.get(name)
    const data = await get(packagePath(name))
    if (data.name !== name || !data.versions || !data['dist-tags']) throw Error('npm 元数据异常 ' + name)
    const version = data['dist-tags'].latest
    const pkg = data.versions[version]
    if (version && (!pkg || pkg.name !== name || pkg.version !== version))
      throw Error('npm 版本不一致 ' + name)
    if (!stable.test(version)) {
      // A mis-tagged prerelease must not displace a working stable release.
      if (prior) items.push(prior)
      continue
    }
    if (pkg.deprecated || !pkg.dsh?.bundle?.patch) {
      if (prior) items.push({ ...prior, withdrawn: true })
      continue
    }
    // Brand 0.1.x was published before the yesgo manifest field existed.
    const legacy =
      name === '@yesgo-dsh/brand'
        ? {
            title: '品牌配置',
            category: '界面定制',
            description: '自定义侧栏与首页的 Logo、品牌名和欢迎语，调整字号并实时预览。',
          }
        : {}
    const meta = { ...legacy, ...pkg.yesgo }
    const directory = prior?.directory ?? name.slice(prefix.length)
    const history = new Set(prior?.history ?? [])
    for (const [v, entry] of Object.entries(data.versions)) {
      if (
        entry.name === name &&
        v === entry.version &&
        stable.test(v) &&
        entry.dsh?.bundle?.patch &&
        !newer(v, version)
      )
        history.add(v)
    }
    const sources = { ...prior?.sources }
    for (const v of history) {
      if (sources[v] || !data.versions[v]) continue
      try {
        const source = await resolve(data.versions[v], directory, get)
        if (source) sources[v] = source
        else console.warn('缺少发布提交，跳过源码', name, v)
      } catch (e) {
        console.warn('暂时不可编辑', name, v, e.message)
      }
    }
    const title = text(meta.title, prior?.title ?? name.slice(prefix.length))
    const item = {
      name,
      kind: ['staff', 'plugin', 'data'].includes(meta.kind) ? meta.kind : (prior?.kind ?? 'plugin'),
      title,
      category: text(meta.category, prior?.category ?? '通用'),
      description: text(meta.description, text(pkg.description, title)),
      order: Number.isSafeInteger(meta.order) ? meta.order : 100,
      version,
      history: [...history].sort((a, b) => (a === b ? 0 : newer(a, b) ? 1 : -1)),
      directory,
      conflicts: prior?.conflicts ?? (name === '@yesgo-dsh/brand' ? ['yesgo-dsh-brand'] : []),
    }
    if (Object.keys(sources).length) {
      item.sources = sources
      if (sources[version]) item.commit = sources[version].commit
    }
    items.push(item)
  }
  items.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'en'))
  const result = { schema: 1, items }
  validateRefresh(result, [...old.values()])
  return result
}

if (import.meta.main) {
  const file = new URL('catalog.json', import.meta.url)
  const next = await generate(JSON.parse(readFileSync(file)))
  const expected = process.env.EXPECTED_PACKAGE
  if (
    expected &&
    expected !== id &&
    !next.items.some((x) => x.name === expected && x.version === process.env.EXPECTED_VERSION && !x.withdrawn)
  )
    throw Error('npm 尚未提供预期的正式版')
  const tmp = new URL('catalog.json.tmp', import.meta.url)
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n')
  renameSync(tmp, file)
  console.log(next.items.map((i) => i.name + '@' + i.version))
}
