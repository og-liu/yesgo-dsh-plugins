// DSH host only. Never accept a session, a working directory or a write target from the model.
export const preset = 'dev-rabbit'
export class CopyError extends Error {}
export function check(condition, message = '副本信息无效，请刷新后重试。') {
  if (!condition) throw new CopyError(message)
}

export async function available(ctx) {
  check((await ctx?.agentPresets.list())?.some(row => row.id === preset && !row.broken),
    '请先在「数字员工」中安装并启用「开发兔」，按提示重启 DSH 后再回来。')
}

async function sessionIssue(ctx, id, cwd) {
  if (ctx.workspaceRegistry.archivedSessionIds.includes(id)) return '原来的对话已归档。可以先去恢复对话，或新建对话。'
  let view
  try {
    view = await ctx.sessionQuery.observeSession(id)
    if (view.header.id !== id || view.header.cwd !== cwd || view.projections?.values.agentPreset !== preset)
      return '原来的对话已换了数字员工或工作目录，无法继续使用。'
  } catch (err) {
    if (err.code === 'SESSION_QUERY_SESSION_NOT_FOUND') return '找不到原来的对话了。'
    throw new CopyError('暂时无法读取上次的对话，请稍后重试。')
  } finally {
    view?.[Symbol.dispose]()
  }
}

export async function editSession(ctx, copy, cwd, replace) {
  await available(ctx)
  if (copy.sessionId) {
    const reason = await sessionIssue(ctx, copy.sessionId, cwd)
    if (reason && replace !== copy.sessionId) return { reason, previous: copy.sessionId }
    if (!reason) {
      const folder = await editorWorkspace(ctx, copy, cwd)
      if (!folder.sessionIds.includes(copy.sessionId)) await folder.attachSession(copy.sessionId)
      return { sessionId: copy.sessionId, workspaceId: folder.id }
    }
  }
  const folder = await editorWorkspace(ctx, copy, cwd)
  const { sessionId, agentPreset } = await ctx.sessionController.create({ workspaceId: folder.id, agentPreset: preset })
  check(sessionId && agentPreset === preset && !await sessionIssue(ctx, sessionId, cwd),
    '没有成功选中开发兔，请检查插件后重试。')
  // Give even a blank chat a recognizable title. Do not submit a prompt or replace a draft.
  await ctx.sessionController.rename({ sessionId, title: (copy.fresh ? '开发「' : '编辑「') + nameOf(copy) + '」' })
  return { sessionId, workspaceId: folder.id }
}

function nameOf(copy) {
  return (copy.title || copy.name.split('/')[1]).replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 40)
}

function editorWorkspace(ctx, copy, cwd) {
  // DSH disables the blank-session composer until its directory belongs to a workspace.
  const stamp = new Date(copy.created).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  return ctx.workspaceRegistry.create(cwd, nameOf(copy) + ' · ' + stamp)
}

function choices(version) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  check(parts, '请先检查副本的版本号。')
  const [major, minor, patch] = parts.slice(1).map(Number)
  check([major, minor + 1, patch + 1].every(Number.isSafeInteger))
  return [major + '.' + minor + '.' + (patch + 1), major + '.' + (minor + 1) + '.0']
}

async function selectVersion(ctx, exec, info) {
  if (!info.needsVersion) return
  const versions = choices(info.version)
  const labels = ['小改动 · v' + versions[0], '新功能 · v' + versions[1]]
  const { answers } = await ctx.userQuestions.ask({
    agent: exec.agent, signal: exec.signal,
    questions: [{
      id: 'version', header: '选择副本版本',
      question: '「' + info.title + '」当前是 v' + info.version + '，这次想改成哪个版本？只会修改这份副本。',
      options: [...labels, '先不改'].map(label => ({ label })),
    }],
  })
  const answer = answers?.find(item => item.id === 'version')
  const version = versions[labels.indexOf(answer?.selected?.[0])]
  check(version && answer.selected.length === 1 && !answer.custom, '未选择新版本，副本没有改动。')
  return { from: info.version, version }
}

const string = { type: 'string' }
const output = {
  schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' } } },
  render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
}
export function editorTools(ctx, access) {
  const allowed = agent => agent?.ctx && ctx.agentPresets.composedPreset(agent.ctx) === preset
  function tool(name, description, properties = {}, required = []) {
    return {
      name, description, host: 'independent', output,
      parameters: { type: 'object', properties, required, additionalProperties: false },
      async execute(input, exec) {
        try {
          const run = (action, params) => {
            exec.signal.throwIfAborted()
            check(allowed(exec.agent), '仅开发兔能编辑插件副本。')
            return access(exec, action, params)
          }
          if (name === 'plugin_version') {
            const info = await run('plugin_copy')
            // Release the copy lock during the question. Re-check ownership and version afterwards.
            const choice = await selectVersion(ctx, exec, info)
            return { ok: true, ...(choice ? await run(name, choice) : info) }
          }
          return { ok: true, ...await run(name, input) }
        } catch (err) {
          exec.signal.throwIfAborted()
          return { ok: false, error: err instanceof CopyError ? err.message : '副本操作失败，请检查文件和会话后重试。' }
        }
      },
    }
  }
  const tools = [
    tool('plugin_copy', '核对当前会话绑定的插件、版本和可用文件。fresh 为 true 表示从零新建，沿用初始版本。开始或继续时先调用。'),
    tool('plugin_read', '读取副本内的文本文件，以字符 offset 分页。', { path: string, offset: { type: 'integer', minimum: 0 } }, ['path']),
    tool('plugin_version', '请用户为这份副本选择新版本并保存。仅在需要修改且 needsVersion 为真时调用。'),
    tool('plugin_edit', '将文件中的唯一一处 oldText 替换为 newText。新建文件时省略 oldText。请尽量只替换必要的片段，不能直接修改版本号。',
      { path: string, oldText: string, newText: string }, ['path', 'newText']),
  ]
  const getAll = scope => allowed(scope) ? tools : []
  return { getAll, get: (name, scope) => getAll(scope).find(tool => tool.name === name) }
}
