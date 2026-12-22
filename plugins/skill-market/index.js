import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { copyFolder, dedicated, deleteWithSession, sessionPlan } from './src/copy-session.js'
import { previews as createPreviews } from './src/preview.js'
import { exportDirectory, releaseName, safePath, validDirectory } from './src/drafts.js'
import { stable } from './src/market.js'
import { available, check, CopyError, editorTools, editSession, preset } from './src/editor.js'

export const name = '@yesgo-dsh/skill-market'
export const inject = ['pluginManager', 'profileContext', 'webServer', 'tools', 'agentPresets', 'agents',
  'sessions', 'sessionPersistence', 'sessionController', 'sessionQuery', 'workspaceRegistry', 'userQuestions']
const maxBytes = 8 * 1024 * 1024
const copyId = /^[a-z0-9][a-z0-9-]{0,63}-[a-f0-9]{32}$/
const fromAgent = Symbol('editor')
// One suggestion per live DSH session. Never persist a permission to run code.
const previewEdits = new WeakMap()
const stalePreview = '对话或预览已变化，请回到「我的插件」查看当前预览。'
function checkSize(size, count) {
  check(size <= maxBytes && count <= 300, '每份副本最多 300 个文件、8 MB。')
}
async function directory(path) {
  check((await lstat(path)).isDirectory(), '找不到原来的副本文件夹，请检查它是否已被移动。')
}
function missingOk(err) {
  if (err.code !== 'ENOENT') throw err
}
async function read(path, limit) {
  const info = await lstat(path)
  check(info.isFile() && info.nlink === 1 && info.size <= limit, '请检查文件大小，并移除副本中的文件链接。')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const current = await file.stat()
    check(current.dev === info.dev && current.ino === info.ino && current.size <= limit)
    return await file.readFile()
  } finally {
    await file.close()
  }
}
function manifest(bytes, expected) {
  let pkg
  try { pkg = JSON.parse(bytes.toString('utf8')) } catch {}
  check(pkg?.name === expected && typeof pkg.version === 'string' && pkg.dsh?.bundle?.patch,
    '请保留插件的原包名，并检查 package.json 文件。')
  return pkg
}
async function reveal(path) {
  const cmd = { darwin: '/usr/bin/open', win32: 'explorer.exe' }[process.platform] || 'xdg-open'
  await promisify(execFile)(cmd, [path], { timeout: 10000 })
}

// Only use a recoverable system operation. Never fall back to recursive removal.
async function trashFolder(path) {
  const run = promisify(execFile)
  const options = { timeout: 15000 }
  if (process.platform === 'darwin') {
    const script = `ObjC.import('Foundation')
      function run(args) {
        const url = $.NSURL.fileURLWithPath(args[0])
        if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null))
          throw Error('Trash unavailable')
      }`
    await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, path], options)
  } else if (process.platform === 'win32') {
    const script = 'Add-Type -AssemblyName Microsoft.VisualBasic; ' +
      '[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:YESGO_COPY, "OnlyErrorDialogs", "SendToRecycleBin", "ThrowException")'
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { ...options, env: { ...process.env, YESGO_COPY: path } })
  } else {
    await run('gio', ['trash', '--', path], options)
  }
}

function revision(files) {
  const hash = createHash('sha256')
  for (const path of Object.keys(files).sort()) hash.update(path).update('\0').update(files[path]).update('\0')
  return hash.digest('hex')
}

// The host picks all locations. Neither paths nor commands come from the browser.
export function workspace(profileDir, openFolder = reveal, trash = trashFolder, ctx) {
  const root = join(profileDir, 'yesgo-market-copies')
  const previewService = createPreviews(profileDir, ctx, snapshot, lookup, rememberOfficial)
  // The last registry version belongs to the package, not to one editable copy.
  const versionPath = copy => join(root, '.official-' + releaseName(copy).split('/')[1])
  async function rememberOfficial(copy, version) {
    const path = versionPath(copy)
    if (!version) {
      if (!copy.base) return
      // Distinguish a first preview without an install from older previews with no record.
      try { await writeFile(path, '', { flag: 'wx', mode: 0o600 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
      return
    }
    const temp = path + '.' + randomUUID()
    await writeFile(temp, version, { flag: 'wx', mode: 0o600 })
    await rename(temp, path)
  }
  const deletionPlans = new Map()
  const pending = new Set()
  const agentQueues = new Map()
  ctx?.on?.('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    const edit = previewEdits.get(session)
    if (!edit || edit.ready) return
    if (event.data.reason.kind === 'completed') edit.ready = true
    else previewEdits.delete(session)
  })
  async function lookup(id) {
    check(typeof id === 'string' && copyId.test(id))
    const record = JSON.parse(await read(join(root, id + '.json'), 4096))
    check(record.id === id && record.name === '@yesgo-dsh/' + id.slice(0, -33))
    return { ...record, path: join(root, id) }
  }
  async function create({ name, title, base, fresh, idea = '', files }) {
    check(typeof name === 'string' && /^@yesgo-dsh\/[a-z0-9][a-z0-9-]{0,63}$/.test(name))
    const id = name.split('/')[1] + '-' + randomUUID().replaceAll('-', '')
    const dir = join(root, id)
    const contents = new Map()
    let total = 0
    check(files && typeof files === 'object' && !Array.isArray(files))
    for (const [path, encoded] of Object.entries(files)) {
      check(safePath(path) && typeof encoded === 'string', '文件名不受支持，无法创建副本。')
      const bytes = Buffer.from(encoded, 'base64')
      total += bytes.length
      contents.set(path, bytes)
      checkSize(total, contents.size)
    }
    const pkg = manifest(contents.get('package.json'), name)
    check(!base || (base.name === name && typeof base.version === 'string' && /^[a-f0-9]{40}$/.test(base.commit)))
    if (fresh) {
      check(!base && pkg.private === true && pkg.version === '0.1.0', '新插件请从私有的 v0.1.0 草稿开始。')
      check(typeof idea === 'string' && idea.length <= 300, '请把想法精简到 300 字以内。')
    }
    const record = {
      id, name, title: String(title || '').slice(0, 100), version: pkg.version,
      base: base && { name, version: base.version, commit: base.commit },
      fresh: !!fresh, ...(fresh && idea.trim() ? { idea: idea.trim() } : {}), created: Date.now(), initial: revision(files),
    }
    const info = JSON.stringify(record)
    check(Buffer.byteLength(info) <= 3900)
    await mkdir(dir, { mode: 0o700 })
    for (const [path, bytes] of contents) {
      const dest = join(dir, path)
      await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
      await writeFile(dest, bytes, { flag: 'wx', mode: 0o600 })
    }
    // Publish the registration only when every file has been written.
    await writeFile(join(root, id + '.json'), info, { flag: 'wx', mode: 0o600 })
    return { ...record, path: dir }
  }
  async function snapshot(copy) {
    const files = Object.create(null)
    let total = 0, count = 0, skipped = 0
    async function walk(folder) {
      const dir = join(copy.path, folder)
      await directory(dir)
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue
        const path = folder ? folder + '/' + entry.name : entry.name
        if (entry.isDirectory() && !['dist', 'build'].includes(entry.name) && safePath(path + '/x.js')) {
          await walk(path)
        } else if (entry.isFile() && safePath(path)) {
          const bytes = await read(join(dir, entry.name), maxBytes - total)
          total += bytes.length
          checkSize(total, ++count)
          files[path] = bytes.toString('base64')
        } else {
          skipped++
        }
      }
    }
    await walk('')
    return { files, skipped, revision: revision(files) }
  }
  async function deletionInfo(copy) {
    await previewService.checkDelete(copy)
    const stat = await lstat(copy.path).catch(missingOk)
    if (!stat) return { state: 'missing', revision: 'missing' }
    check(stat.isDirectory(), '副本目录已被替换，无法删除。')
    const installed = await realpath(join(profileDir, 'node_modules', copy.name)).catch(missingOk)
    check(!installed || installed !== await realpath(copy.path), '这份副本已链接到 DSH，请先解除链接。')
    let current
    try {
      current = await snapshot(copy)
    } catch {
      // A broken or oversized draft must still be recoverable via the system trash.
      return { state: 'unknown', revision: 'unreadable' }
    }
    const last = copy.exported || copy.initial
    let state = 'unknown'
    if (current.skipped) state = 'skipped'
    else if (last && last !== current.revision) state = 'changed'
    else if (last) state = copy.exported ? 'exported' : 'original'
    return { state, revision: current.revision }
  }
  async function editable(copy) {
    await directory(copy.path)
    const cwd = await realpath(copy.path)
    const installed = await realpath(join(profileDir, 'node_modules', copy.name)).catch(missingOk)
    check(installed !== cwd, '这份副本已链接到 DSH，请先解除链接。')
    return cwd
  }

  async function operate(copy, { exec, action, input }, save) {
    const { agent, signal } = exec
    const cwd = await editable(copy)
    await available(ctx)
    function verify() {
      signal.throwIfAborted()
      check(copy.sessionId === agent.id && agent.session.id === agent.id && agent.session.header.cwd === cwd &&
        ctx.agents.get(agent.id) === agent && !ctx.workspaceRegistry.archivedSessionIds.includes(agent.id) &&
        ctx.agentPresets.composedPreset(agent.ctx) === preset && ctx.agentPresets.presetForSession(agent.session) === preset,
        '这次对话没有关联可编辑的副本，请从「我的插件」进入。')
    }
    verify()
    const { files } = await snapshot(copy)
    verify()
    const pkg = manifest(Buffer.from(files['package.json'] || '', 'base64'), copy.name)
    const base = copy.base?.version
    const needsVersion = !!base && pkg.version === base
    if (action === 'plugin_copy' || action === 'plugin_name') {
      const directory = exportDirectory(pkg, undefined, copy)
      const needsName = !!copy.fresh && !directory
      if (action === 'plugin_copy') {
        return { title: copy.title || copy.name, name: copy.name, ...(base ? { base } : {}), version: pkg.version,
          fresh: !!copy.fresh, needsName, directory, needsVersion, files: Object.keys(files).sort() }
      }
      check(needsName && validDirectory(input.directory), '英文名已确定，请重新读取副本并沿用原名。')
      verify()
      await save({ exportDirectory: input.directory })
      return { directory: input.directory, needsName: false }
    }
    const versioning = action === 'plugin_version'
    const path = versioning ? 'package.json' : input.path
    check(typeof path === 'string' && safePath(path) && !/(^|\/)(dist|build)\//i.test(path) &&
      !/\.(png|jpg|webp)$/i.test(path), '请选择副本清单里的源码或文本文件。')
    const bytes = files[path] === undefined ? null : Buffer.from(files[path], 'base64')
    const before = bytes?.toString('utf8')
    check(!bytes || (!before.includes('\0') && bytes.equals(Buffer.from(before))), '仅支持 UTF-8 文本。')
    if (action === 'plugin_read') {
      const offset = input.offset ?? 0
      check(bytes && Number.isSafeInteger(offset) && offset >= 0 && offset <= before.length, '找不到文件或读取位置有误。')
      return { text: before.slice(offset, offset + 12000), length: before.length }
    }
    let after
    if (versioning) {
      check(needsVersion && input.from === pkg.version, '版本已变化，请重新读取副本。')
      after = JSON.stringify({ ...pkg, version: input.version }, null, 2) + '\n'
    } else {
      check(action === 'plugin_edit' && !needsVersion, '请先调用 plugin_version 让用户选择版本。')
      const { oldText, newText } = input
      check(typeof newText === 'string' && !newText.includes('\0'))
      if (bytes) {
        const pos = before.indexOf(oldText)
        check(typeof oldText === 'string' && oldText && pos !== -1 && pos === before.lastIndexOf(oldText),
          '原文找不到或不唯一，请重新读取文件并提供更多上下文。')
        after = before.slice(0, pos) + newText + before.slice(pos + oldText.length)
      } else {
        check(oldText === undefined && newText, '找不到要替换的文件。')
        after = newText
      }
    }
    if (path === 'package.json') {
      const next = manifest(Buffer.from(after), copy.name)
      check(next.version === (versioning ? input.version : pkg.version) && next.private === pkg.private,
        '不能直接更改版本或发布权限。')
    }
    const size = Object.values(files).reduce((n, data) => n + Buffer.byteLength(data, 'base64'), 0)
    checkSize(size - (bytes?.length || 0) + Buffer.byteLength(after), Object.keys(files).length + (bytes ? 0 : 1))
    let parent = copy.path
    for (const part of path.split('/').slice(0, -1)) {
      parent = join(parent, part)
      if (!await lstat(parent).catch(missingOk)) await mkdir(parent, { mode: 0o700 })
      await directory(parent)
    }
    const dest = join(copy.path, path)
    // Exclusive creation also prevents case aliases on macOS. Refuse stale replacements.
    verify()
    if (!bytes) {
      await writeFile(dest, after, { flag: 'wx', mode: 0o600 })
    } else {
      const temp = join(parent, '.edit-' + randomUUID())
      await writeFile(temp, after, { flag: 'wx', mode: 0o600 })
      try {
        check(bytes.equals(await read(dest, maxBytes)), '文件已改变，请重新读取。')
        verify()
        await rename(temp, dest)
      } finally {
        await unlink(temp).catch(missingOk)
      }
    }
    if (!versioning && before !== after) {
      // A failed preview lookup must never turn a completed file write into a failed edit.
      previewEdits.delete(agent.session)
      const state = await previewService.active(copy).catch(() => null)
      if (state) {
        files[path] = Buffer.from(after).toString('base64')
        previewEdits.set(agent.session, { id: copy.id, state, revision: revision(files),
          version: pkg.version, token: randomUUID(), ready: false })
      }
    }
    return { path, version: versioning ? input.version : pkg.version }
  }
  async function conversationPreview(action, { sessionId, token }) {
    const agent = typeof sessionId === 'string' && ctx?.agents?.get(sessionId)
    const edit = agent && previewEdits.get(agent.session)
    const ready = () => edit?.ready && agent.status === 'idle' && ctx.agents.get(sessionId) === agent &&
      previewEdits.get(agent.session) === edit && !ctx.workspaceRegistry.archivedSessionIds.includes(sessionId) &&
      ctx.agentPresets.presetForSession(agent.session) === preset && ctx.agentPresets.composedPreset(agent.ctx) === preset
    if (!ready() && action === 'previewCard') return null
    check(ready() && (action === 'previewCard' || token === edit.token), stalePreview)
    const copy = await lookup(edit.id)
    check(copy.sessionId === sessionId && agent.session.header.cwd === await editable(copy), stalePreview)
    if (action === 'previewCard') {
      if (edit.state !== await previewService.active(copy) || !ready()) return null
      return { title: copy.title || copy.name, version: edit.version, token: edit.token }
    }
    check(!pending.has(copy.id), '正在处理这份副本，请稍后重试。')
    pending.add(copy.id)
    try {
      const result = await previewService.update(copy, edit, ready)
      previewEdits.delete(agent.session)
      return result
    } finally {
      pending.delete(copy.id)
    }
  }
  async function handle(action, params) {
    await mkdir(root, { recursive: true, mode: 0o700 })
    await directory(root)
    if (action === 'list') {
      const records = []
      for (const file of await readdir(root)) {
        if (!file.endsWith('.json') || !copyId.test(file.slice(0, -5))) continue
        const entry = await lookup(file.slice(0, -5)).catch(missingOk)
        if (!entry) continue
        try {
          const version = (await read(versionPath(entry), 64)).toString()
          entry.lastOfficial = stable.test(version) ? version : null
        } catch (error) {
          if (error.code !== 'ENOENT') entry.lastOfficial = null
        }
        try {
          await directory(entry.path)
          entry.version = manifest(await read(join(entry.path, 'package.json'), maxBytes), entry.name).version
        } catch { /* Missing and damaged copies must remain visible for recovery and deletion. */ }
        records.push(entry)
      }
      return records.sort((a, b) => b.created - a.created)
    }
    if (action === 'create') return create(params)
    const copy = await lookup(params.id)
    const registration = join(root, copy.id + '.json')
    async function save(fields) {
      if (fields.exportDirectory && !copy.exportDirectory)
        await previewService.checkName({ ...copy, exportDirectory: fields.exportDirectory })
      const { path, ...record } = copy
      const temp = registration + '.' + randomUUID()
      const data = JSON.stringify({ ...record, ...fields })
      check(Buffer.byteLength(data) <= 4096)
      await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
      await rename(temp, registration)
    }
    if (action === 'previewPlan') return previewService.plan(copy, params)
    if (action === 'previewApply') return previewService.apply(copy, params)
    if (action === fromAgent) return operate(copy, params, save)
    if (action === 'edit') {
      const cwd = await editable(copy)
      let result
      try {
        result = await editSession(ctx, copy, cwd, params.replace)
      } catch (err) {
        if (err instanceof CopyError) throw err
        throw new CopyError('暂时无法打开编辑对话，请检查开发兔是否启用，刷新后重试。')
      }
      if (result.reason) return result
      const { sessionId, workspaceId } = result
      const created = sessionId !== copy.sessionId
      if (created || workspaceId !== copy.workspaceId) await save({ sessionId, workspaceId })
      return created ? { sessionId, created } : { sessionId }
    }
    if (action === 'export') {
      const result = await snapshot(copy)
      manifest(Buffer.from(result.files['package.json'] || '', 'base64'), copy.name)
      return { ...result, ...(copy.exportDirectory && { exportDirectory: copy.exportDirectory }) }
    }
    if (action === 'name' || action === 'exported') {
      if (action === 'exported') check(typeof params.revision === 'string' && /^[a-f0-9]{64}$/.test(params.revision))
      if (action === 'name' || params.directory !== undefined) {
        check(copy.fresh && validDirectory(params.directory), '请检查插件英文名。')
        check(!copy.exportDirectory || copy.exportDirectory === params.directory, '英文名已确定，请沿用原名。')
      }
      await save({ ...(action === 'exported' && { exported: params.revision }),
        ...(params.directory && { exportDirectory: params.directory }) })
      return true
    }
    if (action === 'inspect' || action === 'delete') {
      const preview = deletionPlans.get(copy.id)
      deletionPlans.delete(copy.id)
      const info = await deletionInfo(copy)
      const cwd = join(await realpath(root), copy.id)
      const plan = await sessionPlan(ctx, copy, cwd)
      const signature = JSON.stringify([copy.sessionId, copy.workspaceId, info, plan])
      if (action === 'inspect') {
        const confirmation = randomUUID()
        if (deletionPlans.size >= 128) deletionPlans.delete(deletionPlans.keys().next().value)
        deletionPlans.set(copy.id, { confirmation, signature, until: Date.now() + 120000 })
        return { ...info, confirmation, removeSession: !!plan.log, removeFolder: plan.removeFolder,
          retained: plan.reason, trash: process.platform === 'darwin' ? '废纸篓' : '回收站' }
      }
      check(preview && preview.until > Date.now() && params.confirmation === preview.confirmation &&
        signature === preview.signature && params.revision === info.revision && params.state === info.state &&
        (!plan.log || params.removeSession === true), '副本或对话有变化，或确认已过期，请重新确认删除。')
      async function moveToTrash() {
        const current = await deletionInfo(copy)
        check(current.state === info.state && current.revision === info.revision, '副本有变化，请重新确认删除。')
        if (current.state === 'missing') return
        try {
          await trash(copy.path)
          check(!(await lstat(copy.path).catch(missingOk)))
        } catch {
          throw new CopyError('无法移到系统回收站，请检查文件夹权限后重试。')
        }
      }
      let warning = false
      if (plan.log) warning = await deleteWithSession(ctx, copy, cwd, plan, moveToTrash)
      else await moveToTrash()
      const folder = copyFolder(ctx, copy, cwd)
      if (plan.removeFolder && dedicated(folder, copy.sessionId)) {
        try { await ctx.workspaceRegistry.delete(folder.id) } catch { warning = true }
      }
      await unlink(registration)
      return { removedSession: !!plan.log, warning }
    }
    if (action === 'open') {
      await directory(copy.path)
      await openFolder(copy.path)
      return true
    }
    throw new CopyError('未知操作')
  }
  const run = async (action, params = {}) => {
    if (action === 'previewCard' || action === 'updatePreview') return conversationPreview(action, params)
    // A second tab must not recreate the registration after deletion.
    if (['create', 'list', 'open'].includes(action)) return handle(action, params)
    check(!pending.has(params.id), '正在处理这份副本，请稍后重试。')
    pending.add(params.id)
    try {
      return await handle(action, params)
    } finally {
      pending.delete(params.id)
    }
  }
  if (ctx) run.tools = editorTools(ctx, async (exec, action, input) => {
    const id = basename(exec.agent.session.header.cwd || '')
    check(copyId.test(id), '请从「技能市场 → 我的插件」进入。新插件点「开始开发」，已有副本点「开始编辑」，有对话时点「继续开发」或「继续编辑」。')
    // Models often issue several reads together. Serialize per copy, not across conversations.
    const perform = () => run(fromAgent, { id, exec, action, input })
    const result = (agentQueues.get(id) || Promise.resolve()).then(perform, perform)
    agentQueues.set(id, result)
    try {
      return await result
    } finally {
      if (agentQueues.get(id) === result) agentQueues.delete(id)
    }
  })
  return run
}

export function route(call) {
  return {
    kind: 'exact',
    path: '/yesgo-skill-market/workspace',
    auth: 'required',
    async handler(req, res, peer) {
      function reply(status, body) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(body))
      }
      const h = req.headers
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) ||
          req.method !== 'POST' || h['x-yesgo-market'] !== '1' || !/^application\/json(?:;|$)/i.test(h['content-type'] || '') ||
          (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') ||
          (h.origin && !['http://' + h.host, 'https://' + h.host].includes(h.origin))) {
        return reply(403, { error: '仅允许本机技能市场访问' })
      }
      try {
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 12 * 1024 * 1024) return reply(413, { error: '副本太大，无法保存。' })
          chunks.push(chunk)
        }
        const { action, params } = JSON.parse(Buffer.concat(chunks).toString())
        if (['inspect', 'delete', 'previewPlan', 'previewApply', 'previewCard', 'updatePreview'].includes(action) &&
          peer?.principal?.kind !== 'owner')
          return reply(403, { error: '请使用本机 DSH 所有者账号操作。' })
        reply(200, { result: await call(action, params) })
      } catch (e) {
        reply(400, { error: e instanceof CopyError ? e.message : '无法操作本机副本，请检查文件夹和访问权限。' })
      }
    },
  }
}

export function apply(ctx) {
  const run = workspace(ctx.profileContext.dir, undefined, undefined, ctx)
  ctx.tools.include(run.tools)
  ctx.effect(() => ctx.webServer.register(route(run)))
}
