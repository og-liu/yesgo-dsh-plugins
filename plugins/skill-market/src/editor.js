// DSH host only. Never accept a session, a working directory or a write target from the model.
import { validDirectory } from './drafts.js'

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

async function selectName(ctx, exec, info, options) {
  check(Array.isArray(options) && options.length >= 2 && options.length <= 3 &&
    options.every(item => validDirectory(item?.name) && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(item.name) &&
      typeof item.meaning === 'string' && /[\u3400-\u9fff]/.test(item.meaning) &&
      !/[\x00-\x1f]/.test(item.meaning) && item.meaning.length <= 40) &&
    new Set(options.map(item => item.name)).size === options.length,
    '请按插件用途提供两到三个不同的英文名，每个名字配一句简短的中文解释。')
  const labels = options.map(({ name, meaning }, i) =>
    meaning.trim() + ' · ' + name + (i === 0 ? '（推荐）' : ''))
  const { answers } = await ctx.userQuestions.ask({
    agent: exec.agent, signal: exec.signal,
    questions: [{
      id: 'directory', header: '选择插件英文名',
      question: '给「' + info.title + '」选一个英文名，用在导出文件和代码目录里。插件显示的中文名保持不变。',
      options: [...labels, '换一组'].map(label => ({ label })),
    }],
  })
  const answer = answers?.find(a => a.id === 'directory')
  check(answer?.selected?.length === 1 && !answer.custom, '未选定英文名。请先和用户确认，不要自行命名。')
  if (answer.selected[0] === '换一组') return null
  const choice = options[labels.indexOf(answer.selected[0])]
  check(choice, '未选定英文名。')
  return choice.name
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
          if (name === 'plugin_name') {
            const info = await run('plugin_copy')
            if (!info.needsName) return { ok: true, ...info }
            // Release the copy lock while waiting. Only pass on the user's selection.
            const directory = await selectName(ctx, exec, info, input.options)
            if (!directory) return { ok: true, needsName: true, suggestAgain: true }
            return { ok: true, ...await run(name, { directory }) }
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
    tool('plugin_copy', '核对当前会话绑定的插件、英文名、版本和文件。新草稿 needsName 为真时用 plugin_name 请用户选英文名。已有插件沿用原名。开始或继续时先调用。'),
    tool('plugin_name', '仅给 needsName 为真的新插件提供 2～3 个英文名供用户选择。name 用小写英文和短横线，meaning 用中文解释，最推荐的放首位。suggestAgain 为真时换一组。',
      { options: { type: 'array', minItems: 2, maxItems: 3, items: {
        type: 'object', properties: { name: string, meaning: string }, required: ['name', 'meaning'], additionalProperties: false,
      } } }, ['options']),
    tool('plugin_read', '读取副本内的文本文件，以字符 offset 分页。', { path: string, offset: { type: 'integer', minimum: 0 } }, ['path']),
    tool('plugin_version', '请用户为这份副本选择新版本并保存。仅在需要修改且 needsVersion 为真时调用。'),
    tool('plugin_edit', '将文件中的唯一一处 oldText 替换为 newText。新建文件时省略 oldText。请尽量只替换必要的片段，不能直接修改版本号。',
      { path: string, oldText: string, newText: string }, ['path', 'newText']),
  ]
  const getAll = scope => allowed(scope) ? tools : []
  return { getAll, get: (name, scope) => getAll(scope).find(tool => tool.name === name) }
}
