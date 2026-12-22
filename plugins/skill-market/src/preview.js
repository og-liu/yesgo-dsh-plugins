import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, posix } from 'node:path'
import { Script } from 'node:vm'
import { check, CopyError } from './editor.js'
import { releaseName, safePath } from './drafts.js'
import { id, local, registry, stable } from './market.js'

// Only resolve modules inside this snapshot or from the two reviewed browser libraries.
// Running a draft's build/prepack scripts would execute code before the switch.
async function client(files, name) {
  const { build } = await import('esbuild-wasm')
  const result = await build({
    entryPoints: ['src/app.jsx'], bundle: true, write: false, logLevel: 'silent',
    format: 'iife', target: 'chrome118', charset: 'utf8', legalComments: 'inline',
    banner: { js: 'window.__ModuleLoader__.load({id:' + JSON.stringify(name) +
      ',factory(require){const React=require("react");let plugin;' },
    footer: { js: 'return plugin } })' },
    plugins: [{
      name: 'snapshot',
      setup(api) {
        api.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          if (path === 'xlsx' || path === 'fflate') return { path, namespace: 'library' }
          if (importer && !path.startsWith('.')) throw Error('Unknown dependency')
          const key = posix.join(posix.dirname(importer), path)
          if (!Object.hasOwn(files, key)) throw Error('Missing file')
          return { path: key, namespace: 'copy' }
        })
        api.onLoad({ filter: /.*/, namespace: 'library' }, async ({ path }) => ({
          contents: await readFile(new URL('../dist/preview/' + path + '.js', import.meta.url)),
        }))
        api.onLoad({ filter: /.*/, namespace: 'copy' }, ({ path }) => ({
          contents: Buffer.from(files[path], 'base64'),
          loader: path.endsWith('.css') ? 'text' : path.endsWith('.jsx') ? 'jsx' : 'js',
        }))
      },
    }],
  })
  return result.outputFiles[0].contents
}

const changed = '插件或副本有变化，请刷新后重新确认。'
const managed = '这个插件由其他方式安装或管理，不能替换。请先在 DSH 插件页核对。'
const token = () => randomUUID().replaceAll('-', '')
const fingerprint = b => JSON.stringify(b && [b.name, b.source, b.version, b.installed, b.enabled, b.availability, b.update, b.removable, b.readOnlyReason, b.error])
const succeeded = r => !r?.error && !r?.pendingBuilds?.length && ['applied', 'restart-required'].includes(r?.application)

function activationError(result) {
  const code = result?.error?.code
  if (code === 'incompatible-version') return '插件与当前 DSH 版本不兼容，请检查版本要求。'
  if (result?.pendingBuilds?.length) return '插件有待审批的构建脚本，请到 DSH 插件页核对。'
  const diagnostic = result?.error?.diagnostic || ''
  if (diagnostic.includes('ENOENT') && diagnostic.includes('yesgo-market-previews'))
    return 'DSH 找不到预览文件，请重启 DSH 后重新预览。'
  if (diagnostic.includes('failed to import')) return '插件入口加载失败，请让开发兔检查入口文件和依赖。'
  const reason = /^[a-z0-9-]+$/i.test(code || '') ? '（' + code + '）' : ''
  return 'DSH 未能启用插件' + reason + '，请在插件页核对状态。'
}

export function previews(profileDir, ctx, snapshot, lookup, rememberOfficial) {
  const root = join(profileDir, 'yesgo-market-previews')
  const plans = new Map()
  let switching = false
  const manager = () => ctx?.pluginManager
  async function current(name, copy) {
    check(manager(), '请重启 DSH 并启用插件管理器后再预览。')
    const list = (await manager().listBundles({})).filter(b => b.installed || b.enabled)
    const matches = list.filter(b => b.name === name || b.name === copy?.name)
    if (copy) {
      for (const b of list) {
        if (b.name === copy.name || !local(b) || dirname(b.source.slice(5)) !== root) continue
        const key = basename(b.source.slice(5)).slice(0, -33)
        if (!/^plugin-\d+-\d+-[a-f0-9]{32}$/.test(key)) continue
        const other = await lookup(key).catch(() => null)
        check(!other || other.name !== b.name || releaseName(other) !== name, '已有同名副本在预览，请先停止预览。')
      }
    }
    check(matches.length <= 1, managed)
    if (name === '@yesgo-dsh/brand')
      check(!list.some(b => b.name === 'yesgo-dsh-brand' && (b.installed || b.enabled)), '请先处理旧版品牌插件冲突。')
    return matches[0]
  }
  // Always allow stopping an owned snapshot, even if an external install has created a conflict.
  const occupied = (copy, mode) => mode === 'stop' ? current(copy.name) : current(releaseName(copy), copy)
  async function checkName(copy) {
    const name = releaseName(copy)
    if (name === copy.name) return
    check(name !== id, '这个英文名已经在用，请换一个。')
    if (manager()) {
      const existing = await current(name, copy)
      check(!existing || await owned(copy, existing), '这个英文名已被本机插件使用，请换一个。')
    }
  }
  async function owned(copy, b) {
    if (b?.name !== copy.name || !local(b)) return false
    const path = b.source.slice(5)
    if (dirname(path) !== root || basename(path).slice(0, -33) !== copy.id || !/-[a-f0-9]{32}$/.test(path)) return false
    const installed = await realpath(join(profileDir, 'node_modules', copy.name))
    const profile = await realpath(profileDir)
    // Older previews were direct links. Keep them stoppable after an upgrade.
    if (b.source.startsWith('link:')) return installed === join(profile, basename(root), basename(path))
    if (installed !== join(profile, 'node_modules', copy.name)) return false
    const pkg = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
    return pkg.name === copy.name && pkg.yesgoPreview === basename(path)
  }
  async function active(copy) {
    if (!manager() || copy.name === id) return
    const b = await occupied(copy, 'update')
    if (b?.installed && b.enabled && !b.error && b.removable && !b.readOnlyReason &&
      b.availability === 'profile' && await owned(copy, b)) return fingerprint(b)
  }
  async function checkDelete(copy) {
    if (!manager()) return
    const b = (await manager().listBundles({})).find(b => b.name === copy.name && b.installed)
    check(!await owned(copy, b), '请先停止预览，再删除这份副本。')
  }
  async function prepare(copy) {
    const { files, revision } = await snapshot(copy)
    let pkg
    try { pkg = JSON.parse(Buffer.from(files['package.json'], 'base64').toString()) }
    catch { throw new CopyError('请让开发兔检查副本的 package.json 文件。') }
    check(pkg?.name === copy.name && typeof pkg.version === 'string' && stable.test(pkg.version), '请检查副本的包名和版本号。')
    const exists = p => typeof p === 'string' && p.startsWith('./') && safePath(p.slice(2)) && files[p.slice(2)]
    check(exists(pkg.dsh?.bundle?.patch) && (!pkg.exports?.['.'] || exists(pkg.exports['.'])), '缺少插件入口或配置文件，请让开发兔检查。')
    const entry = pkg.exports?.['./client']
    const compile = entry === './dist/client.js' && files['src/app.jsx']
    check(!pkg.dsh.client || compile || exists(entry), '没有找到可预览的页面，请让开发兔检查。')
    if (pkg.dsh.client && !compile) {
      // Parse the browser entry without evaluating it or granting access to the host.
      try { new Script(Buffer.from(files[entry.slice(2)], 'base64').toString()) }
      catch { throw new CopyError('页面代码有语法错误，请让开发兔检查后再预览。') }
    }
    return { files, revision, version: pkg.version, pkg, compile }
  }
  async function stage(copy, data) {
    const { files, pkg, compile } = data
    let output
    if (compile) {
      try { output = await client(files, copy.name) }
      catch { throw new CopyError('页面构建失败，请让开发兔检查源码和依赖。原插件未变动。') }
    }
    await mkdir(root, { recursive: true, mode: 0o700 })
    check(await realpath(root) === join(await realpath(profileDir), basename(root)))
    const path = join(root, copy.id + '-' + token())
    await mkdir(path, { mode: 0o700 })
    try {
      // pnpm installs a file: snapshot at the same module path on every run. With link:
      // DSH can resolve a subsequent import to the deleted target of the first symlink.
      pkg.yesgoPreview = basename(path)
      for (const key of ['scripts', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'pnpm',
        'bundledDependencies', 'bundleDependencies', 'bin', 'files'])
        delete pkg[key]
      files['package.json'] = Buffer.from(JSON.stringify(pkg)).toString('base64')
      if (output) files['dist/client.js'] = Buffer.from(output).toString('base64')
      for (const [key, bytes] of Object.entries(files)) {
        const dest = join(path, key)
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
        await writeFile(dest, bytes, { encoding: 'base64', mode: 0o600, flag: 'wx' })
      }
      return path
    } catch (error) {
      await discard(path)
      throw error
    }
  }
  async function discard(path) {
    if (path && dirname(path) === root && await realpath(path).catch(() => null) ===
      join(await realpath(profileDir), basename(root), basename(path)))
      await rm(path, { recursive: true, force: true }).catch(() => {})
  }
  async function plan(copy, { mode, version, targetName }) {
    const officialName = releaseName(copy)
    check(copy.name !== id && ['start', 'stop', 'install'].includes(mode))
    check(mode === 'stop' || officialName !== id, '技能市场不能替换自身。')
    if (mode === 'install') check((targetName ?? copy.name) === officialName, changed)
    const before = await occupied(copy, mode)
    if (before) check(before.installed && before.removable && !before.readOnlyReason && before.availability === 'profile', managed)
    let revision
    if (mode === 'start') {
      if (before) {
        check(!(local(before) && dirname(before.source.slice(5)) === root), '已有同名副本在预览，请先停止预览。')
        check(before.name === officialName && !before.error && before.update === 'registry' &&
          before.source?.startsWith(officialName + '@') && stable.test(before.version), managed)
      }
      const data = await prepare(copy)
      version = data.version
      revision = data.revision
    } else {
      check(await owned(copy, before), changed)
      if (mode === 'install') check(typeof version === 'string' && stable.test(version))
      else version = before.version
    }
    if (plans.size >= 128) plans.delete(plans.keys().next().value)
    const confirmation = token()
    const info = { confirmation, mode, version, officialName, previous: before?.version }
    plans.set(copy.id, { ...info, revision, state: fingerprint(before), until: Date.now() + 120000 })
    return info
  }
  async function apply(copy, { confirmation }) {
    const p = plans.get(copy.id)
    plans.delete(copy.id)
    check(p && p.confirmation === confirmation && p.until > Date.now(), '确认已失效，请重新操作。')
    check(p.officialName === releaseName(copy), changed)
    return switchBundle(copy, p)
  }
  // Only the conversation handler can supply this operation. Never accept an
  // update plan, source path or revision supplied by the browser or the model.
  async function update(copy, edit, stillReady) {
    check(edit.state && edit.state === await active(copy), changed)
    plans.delete(copy.id)
    return switchBundle(copy, { ...edit, mode: 'update' }, stillReady)
  }
  async function switchBundle(copy, p, stillReady) {
    check(!switching, '正在切换插件，请稍后重试。')
    switching = true
    try {
      const { version, mode } = p
      const name = mode === 'install' ? p.officialName : copy.name
      const before = await occupied(copy, mode)
      check(p.state === fingerprint(before) && (mode === 'start' || await owned(copy, before)), changed)
      let path
      if (mode === 'start' || mode === 'update') {
        const data = await prepare(copy)
        check(data.revision === p.revision && data.version === version, changed)
        path = await stage(copy, data)
      }
      const install = (name, source, version, enabled = true) => manager().installBundle(
        name + '@' + (source || version),
        { ...(source ? {} : { registry }), enabled, saveExact: true, expected: { name, version } })
      const source = path && 'file:' + path
      const previousSource = mode !== 'start' ? before.source : null
      const previousPath = previousSource?.slice(5)
      let removed = false
      try {
        check(fingerprint(await occupied(copy, mode)) === p.state, changed)
        if (mode === 'start') await rememberOfficial(copy, before?.version)
        if (mode === 'update') check(stillReady(), '开发兔正在修改，请等这轮对话结束后再更新预览。')
        if (before) {
          const result = await manager().removeBundle(before.name)
          check(succeeded(result) && !await current(before.name), 'DSH 未完成卸载，请在插件页核对。')
          removed = true
          if (result.application === 'restart-required') {
            return { restart: true, interrupted: mode !== 'stop' }
          }
        }
        if (mode === 'stop') {
          await discard(previousPath)
          return { restart: false }
        }
        // DSH refuses inspection while any copy of the same package occupies its slot.
        if (mode === 'install') {
          const info = await manager().inspect(name + '@' + version, { registry })
          check(info?.status === 'accepted' && info.kind === 'registry' && info.bundle && !info.incompatible &&
            info.name === name && info.version === version, '正式版未通过安装检查。')
        }
        check(!await occupied(copy, mode), changed)
        const result = await install(name, source, version)
        const after = await current(name)
        check(succeeded(result) && after?.installed && after.enabled && !after.error && after.version === version &&
          (path ? after.source === source && await owned(copy, after) : after.update === 'registry'),
          activationError(result))
        if (result.application === 'applied') await discard(previousPath)
        return { restart: result.application === 'restart-required' }
      } catch (error) {
        // DSH can leave a partial installation after an activation failure. Never remove another install.
        const partial = path && await current(name)
        if (partial && partial.source === source && partial.removable && await owned(copy, partial)) {
          const cleanup = await manager().removeBundle(name)
          check(succeeded(cleanup) && cleanup.application === 'applied', '请在 DSH 插件页核对预览状态。')
        }
        // Only restore a failed switch into an empty slot. A deliberate stop never reinstalls anything.
        if (removed && mode !== 'stop' && !await occupied(copy, mode)) {
          const restored = await install(before.name, previousSource, before.version, before.enabled).catch(() => null)
          const back = await current(before.name)
          if (succeeded(restored) && back?.installed && !back.error && back.version === before.version &&
            back.enabled === before.enabled && (previousPath ? await owned(copy, back) : back.update === 'registry'))
            throw new CopyError('切换失败，已恢复原插件。' +
            (restored.application === 'restart-required' ? '请重启 DSH。' : ''))
          throw new CopyError('切换和恢复均未成功，请刷新后手动安装或重新预览。')
        }
        throw error
      } finally {
        if (path && !await owned(copy, await current(name))) await discard(path)
      }
    } catch (error) {
      if (error instanceof CopyError) throw error
      throw new CopyError('切换未完成，请刷新并在 DSH 插件页核对当前状态。')
    } finally {
      switching = false
    }
  }
  return { plan, apply, checkDelete, checkName, active, update }
}
