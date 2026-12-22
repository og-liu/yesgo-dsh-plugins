// Host only. Only the conversation originally bound to this copy is eligible.
// The client never supplies a session ID, workspace ID or log path.
import { lstat, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { check, CopyError, preset } from './editor.js'

const changed = '编辑对话或工作区已变化，请重新确认删除。'
const busy = '开发兔还在处理这份副本，请等对话结束后再删除。'
const unsupported = '当前 DSH 无法安全清理这次对话，聊天记录会保留。'

function members(folder) {
  // The public getter can omit sessions with a stale path index.
  return folder.record?.sessionIds ?? folder.sessionIds
}

export function copyFolder(ctx, copy, cwd) {
  const folder = copy.workspaceId && ctx?.workspaceRegistry.get(copy.workspaceId)
  if (folder?.path === cwd) return folder
}

export function dedicated(folder, id) {
  return !!folder && members(folder).every(member => member === id)
}

function idle(ctx, id) {
  const session = ctx.sessions.get(id)
  const agent = ctx.agents.get(id)
  check(!session?.activeTurn && !agent?.busy && (!agent || agent.status === 'idle'), busy)
}

// Restrict removal to the single current log in DSH's own JSONL layout.
// Reject links, previous generations and unexpected files instead of recursively
// removing an arbitrary directory supplied by the storage backend.
async function storedLog(ctx, copy, cwd) {
  const id = copy.sessionId
  const store = ctx.sessionPersistence
  const snapshot = await store.stat(id)
  const header = snapshot?.header
  check(header?.id === id && header.cwd === cwd && header.agentPreset === preset &&
    !header.parentSession && !header.isSeeded && snapshot.formatStatus === 'current' &&
    snapshot.location?.kind === 'jsonl' && snapshot.revision, changed)
  const path = snapshot.location.path
  const root = ctx.get('dshHomePath')('sessions')
  const parts = relative(root, path).split(sep)
  check(parts.length === 3 && parts[0] !== '..' && parts[1] === id &&
    /^session\.v[1-9]\d*\.jsonl(?:\.zstd)?$/.test(parts[2]) &&
    store.locate(header).path === path && path === join(root, ...parts), changed)
  let entry = root
  for (const part of parts.slice(0, 2)) {
    entry = join(entry, part)
    check((await lstat(entry)).isDirectory(), changed)
  }
  check(await realpath(entry) === join(await realpath(root), ...parts.slice(0, 2)), changed)
  const files = await readdir(entry)
  check(files.includes(basename(path)), changed)
  for (const name of files) {
    check(name === basename(path) || name === 'session.lock', changed)
    const stat = await lstat(join(entry, name))
    check(stat.isFile() && stat.nlink === 1, changed)
  }
  return { path, revision: snapshot.revision }
}

async function verifySession(ctx, copy, cwd) {
  const id = copy.sessionId
  const view = await ctx.sessionQuery.observeSession(id)
  try {
    check(view.header.id === id && view.header.cwd === cwd &&
      view.projections?.values.agentPreset === preset, changed)
  } finally {
    view[Symbol.dispose]()
  }
  const sessions = await ctx.sessionPersistence.list()
  check(!sessions.some(({ header }) => header.parentSession === id &&
    ['subagent', 'side'].includes(header.origin)), changed)
}

export async function sessionPlan(ctx, copy, cwd) {
  const id = copy.sessionId
  const folder = copyFolder(ctx, copy, cwd)
  const removeFolder = dedicated(folder, id)
  const keep = reason => ({ removeFolder, reason })
  if (!id) return { removeFolder }
  if (!folder || !members(folder).includes(id))
    return keep('原来的对话已移走或不在这个工作区，聊天记录会保留。')
  if (ctx.sessions) idle(ctx, id)
  if (!ctx.sessions || !ctx.sessionPersistence || !ctx.get?.('sessionProjectionCache')?.table?.delete ||
      !ctx.sessionPersistence.tracker?.writers || !ctx.sessionPersistence.locate ||
      !ctx.workspaceRegistry.archiveSession || !ctx.workspaceRegistry.unarchiveSession ||
      !folder.detachSession || !/^session-[a-f0-9-]{36}$/.test(id)) return keep(unsupported)
  try {
    const live = ctx.sessions.get(id)
    if (live) {
      if (!ctx.sessions.store?.get(id)?.detach || !ctx.sessionPersistence.tracker.writers.get(id)?.close ||
          (ctx.agents.get(id) && !ctx.agents.detachEntered)) return keep(unsupported)
      await ctx.sessions.flush(live)
    }
    await verifySession(ctx, copy, cwd)
    const log = await storedLog(ctx, copy, cwd)
    return { removeFolder, log }
  } catch {
    return keep(unsupported)
  }
}

async function detachIdle(ctx, id) {
  const live = ctx.sessions.get(id)
  if (!live) return
  await ctx.sessions.flush(live)
  idle(ctx, id)
  const agent = ctx.agents.get(id)
  const entry = ctx.sessions.store.get(id)
  const writer = ctx.sessionPersistence.tracker.writers.get(id)
  check(entry?.session === live && writer?.close, changed)
  if (agent) {
    const registration = ctx.agents.store.get(id)
    check(registration?.agent === agent && agent.session === live, changed)
    ctx.agents.detachEntered(registration)
  }
  entry.detach()
  await writer.close()
  check(!ctx.sessions.get(id) && !ctx.agents.get(id), busy)
}

export async function deleteWithSession(ctx, copy, cwd, plan, moveToTrash) {
  const id = copy.sessionId
  const registry = ctx.workspaceRegistry
  const archived = registry.archivedSessionIds.includes(id)
  const pinned = registry.pinnedSessionIds.includes(id)
  const folder = copyFolder(ctx, copy, cwd)
  const store = ctx.sessionPersistence
  let moved = false
  let removed = false
  let warning = false
  let locked = false
  async function cleanup(task) {
    try { await task() } catch { warning = true }
  }
  let handle
  try {
    // Temporary archive blocks new turns. DSH refuses to archive a busy session.
    if (!archived) await registry.archiveSession(id)
    locked = true
    await detachIdle(ctx, id)
    const log = await storedLog(ctx, copy, cwd)
    check(log.revision === plan.log.revision && log.path === plan.log.path, changed)
    // Claim DSH's cross-process write lock, including for a cold conversation.
    handle = await store.open(id, 'write')
    await verifySession(ctx, copy, cwd)
    check(copyFolder(ctx, copy, cwd) === folder && members(folder).includes(id) &&
      dedicated(folder, id) === plan.removeFolder, changed)
    await moveToTrash()
    moved = true
    const latest = await storedLog(ctx, copy, cwd)
    check(latest.path === log.path && latest.revision === log.revision &&
      copyFolder(ctx, copy, cwd) === folder && members(folder).includes(id) &&
      !ctx.sessions.get(id) && !ctx.agents.get(id) && registry.archivedSessionIds.includes(id), changed)
    await unlink(log.path)
    removed = true
  } catch (error) {
    if (moved) throw new CopyError('副本已移到回收站，聊天记录尚未删除。请刷新后重试清理。')
    if (error instanceof CopyError) throw error
    throw new CopyError('对话正在使用或无法安全关闭，未删除副本。请稍后重试。')
  } finally {
    await cleanup(() => handle?.close())
    if (locked && (!archived || removed)) await cleanup(() => registry.unarchiveSession(id))
    if (locked && !removed && pinned) await cleanup(() => registry.pinSession(id))
  }
  // Disposal queues the last checkpoint. Delete via the same storage queue.
  const dir = dirname(plan.log.path)
  await cleanup(() => ctx.get('sessionProjectionCache').table.delete(id))
  await cleanup(() => folder.detachSession(id))
  await cleanup(async () => {
    try { await unlink(join(dir, 'session.lock')) } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    await rmdir(dir) // Only remove an empty directory.
  })
  await cleanup(() => ctx.emit('api-session/removed', id))
  return warning
}
