// Shared by the browser and the local DSH host. Never run or upload draft code.
const ignore =
  /^(\.|node_modules$|coverage$|__MACOSX$|credentials?(?:\.|$)|secrets?(?:\.|$)|id_rsa|id_ed25519|__proto__$|constructor$|prototype$|yesgo-(base|delivery)\.json$)/i
const fileType = /\.(?:[cm]?[jt]sx?|json|md|ya?ml|css|html|txt|svg|png|jpg|webp)$|^LICENSE$/i
export const safePath = (path) =>
  path.length <= 220 &&
  path.split('/').every((s) => s && !ignore.test(s) && !/[\\:\x00-\x1f]/.test(s)) &&
  fileType.test(path.split('/').at(-1))
const json = (value) => new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n')
const parse = (value) => JSON.parse(new TextDecoder().decode(value))
export async function hash(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
export function validateSources(item) {
  if (item.sources === undefined) return
  if (
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.directory ?? '') ||
    !item.sources ||
    typeof item.sources !== 'object' ||
    Array.isArray(item.sources)
  )
    throw Error('源码清单无效')
  for (const [version, source] of Object.entries(item.sources)) {
    const entries = Object.entries(source?.files ?? {})
    if (
      !item.history.includes(version) ||
      !/^[a-f0-9]{40}$/.test(source?.commit) ||
      (version === item.version && source.commit !== item.commit) ||
      entries.length > 300 ||
      !source.files?.['package.json'] ||
      !entries.every(
        ([path, digest]) => safePath(path) && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest),
      )
    )
      throw Error('源码清单无效')
  }
}
function limit(total, count) {
  if (total > 8 * 1024 * 1024 || count > 300) throw Error('每个副本最多 300 个文件、8 MB')
}
function readPackage(contents) {
  let pkg
  try {
    pkg = parse(contents['package.json'])
  } catch {}
  if (
    typeof pkg?.name !== 'string' ||
    !/^@yesgo-dsh\/[a-z0-9][a-z0-9-]{0,63}$/.test(pkg.name) ||
    typeof pkg.version !== 'string' ||
    !pkg.dsh?.bundle?.patch
  )
    throw Error('没有找到有效的插件。请选择解压后包含 package.json 的插件文件夹。')
  return pkg
}
// Uninstalled packages can be copied directly. An installed package must match
// the catalog even when the registry check failed and there is no update action.
export function editRestriction(row) {
  if (row.action === '更新' || row.status === '可更新' || row.lastUpdate)
    return '请先更新到 v' + row.version + '，再点「编辑」。'
  if ((row.installed || row.current) && row.current !== row.version)
    return '本机版本与市场最新版不一致，请刷新技能市场，确认更新后再编辑。'
  return ''
}

// New copies always start at the current market version. Older manifests are
// retained so previously downloaded work can still be imported and compared.
export async function fromRelease(item, cached = {}, request = fetch) {
  validateSources(item)
  const version = item.version
  const source = item.sources?.[version]
  if (item.withdrawn || !source || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.directory))
    throw Error('最新版暂时无法复制，请稍后刷新技能市场再试。')
  const restriction = editRestriction(item)
  if (restriction) throw Error(restriction)
  const contents = Object.create(null)
  let total = 0
  for (const [path, digest] of Object.entries(source.files)) {
    let bytes
    if (Object.hasOwn(cached, digest)) bytes = Uint8Array.from(atob(cached[digest]), (c) => c.charCodeAt(0))
    else {
      const url =
        'https://raw.githubusercontent.com/og-liu/yesgo-dsh-plugins/' +
        source.commit +
        '/plugins/' +
        item.directory +
        '/' +
        path.split('/').map(encodeURIComponent).join('/')
      const res = await request(url, {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      })
      if (!res.ok) throw Error('文件下载失败，请检查网络后重试。')
      limit(total + Number(res.headers.get('content-length')), 0)
      bytes = new Uint8Array(await res.arrayBuffer())
    }
    total += bytes.length
    limit(total, 0)
    if ((await hash(bytes)) !== digest) throw Error('文件校验失败，未创建副本，请稍后重试。')
    contents[path] = bytes
  }
  const pkg = readPackage(contents)
  if (pkg.name !== item.name || pkg.version !== version) throw Error('源码与清单不匹配')
  return {
    name: item.name,
    version,
    contents,
    skipped: 0,
    base: { name: item.name, version, commit: source.commit },
  }
}
export function starter(slug, title, logo) {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug) || !title.trim()) throw Error('请填写名称和有效的包名后缀')
  const name = '@yesgo-dsh/' + slug,
    version = '0.1.0'
  const pkg = {
    name,
    version,
    description: title.trim(),
    yesgo: { title: title.trim(), kind: 'plugin', category: '通用', order: 100 },
    repository: {
      type: 'git',
      url: 'git+https://github.com/og-liu/yesgo-dsh-plugins.git',
      directory: 'plugins/' + slug,
    },
    type: 'module',
    private: true,
    icon: './assets/default-logo.png',
    exports: { '.': './index.js', './package.json': './package.json', './icon': './assets/default-logo.png' },
    files: ['index.js', 'assets/default-logo.png', 'cordis.patch.yml'],
    engines: { dsh: '>=0.3.0-rc.3 <0.4.0' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }
  const text = (s) => new TextEncoder().encode(s)
  return {
    name,
    version,
    skipped: 0,
    fresh: true,
    title: title.trim(),
    contents: {
      'package.json': json(pkg),
      'assets/default-logo.png': logo,
      'index.js': text('export function apply(ctx) {\n  // 在此实现插件逻辑\n}\n'),
      'cordis.patch.yml': text('- insert:\n    - id: yesgo-' + slug + "\n      name: '" + name + "'\n"),
      'README.md': text(
        '# ' + title.trim() + '\n\n在隔离的 DSH 配置中测试，修改保存后在「我的插件」点「导出」。\n',
      ),
    },
  }
}
export async function draft(files, items = []) {
  const contents = Object.create(null)
  let total = 0,
    skipped = 0,
    base
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).join('/')
    if (path === 'yesgo-base.json') {
      try {
        if (file.size < 2048) base = parse(await file.arrayBuffer())
      } catch {}
      if (!base?.commit) throw Error('副本信息已损坏，请从原压缩包中恢复 yesgo-base.json 文件。')
      continue
    }
    if (!safePath(path)) {
      skipped++
      continue
    }
    total += file.size
    limit(total, Object.keys(contents).length + 1)
    if (contents[path]) throw Error('文件路径重复')
    contents[path] = new Uint8Array(await file.arrayBuffer())
  }
  const pkg = readPackage(contents)
  const copy = { name: pkg.name, version: pkg.version, contents, skipped }
  if (!base) return copy
  const item = items.find((x) => x.name === pkg.name)
  const source = item?.sources?.[base.version]
  if (base.name !== pkg.name || !source || source.commit !== base.commit)
    throw Error('文件夹与原插件不匹配，请选择解压后修改的文件夹，保留原来的 yesgo-base.json 文件。')
  copy.base = { name: pkg.name, version: base.version, commit: source.commit }
  copy.changes = await fileChanges(contents, source)
  return copy
}
export async function fileChanges(contents, source) {
  const changes = []
  for (const path of new Set([...Object.keys(source.files), ...Object.keys(contents)])) {
    if (!contents[path]) changes.push('删除 ' + path)
    else if (!source.files[path]) changes.push('新增 ' + path)
    else if ((await hash(contents[path])) !== source.files[path]) changes.push('修改 ' + path)
  }
  return changes
}
export function sourceFiles(copy) {
  return { ...copy.contents, ...(copy.base ? { 'yesgo-base.json': json(copy.base) } : {}) }
}
