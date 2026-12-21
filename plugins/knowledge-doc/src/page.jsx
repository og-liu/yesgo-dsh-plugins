import { rpc, report, token, size, feedback } from './api.js'
import { Dialog, Action, Icon, Picker, Folder } from './ui.jsx'
import { Editor, Compose } from './editor.jsx'
import { extension, visible, toggle, types } from '../shared/document.js'
import { prepare, download } from './files.js'
import css from './style.css'
export { Icon }
const { useState, useRef, useEffect } = React

function Upload({ ui }) {
  const [files, select] = useState(ui.modal.files ?? [])
  const [folder, move] = useState(ui.folder ?? '')
  const [fails, errors] = useState([])
  const send = () =>
    ui.run('正在上传', async () => {
      const failed = [],
        reasons = []
      for (const file of files) {
        try {
          await rpc('upload', await prepare(file, folder))
        } catch (e) {
          failed.push(file)
          reasons.push(file.name + '　' + e.message)
        }
      }
      if (failed.length) {
        errors(reasons)
        select(failed)
        await ui.refresh()
      } else await ui.done('已上传 ' + files.length + ' 篇文档')
    })
  const choose = (list) => {
    select(Array.from(list))
    errors([])
  }
  return (
    <Dialog
      title="上传文档"
      ui={ui}
      footer={
        <button className="primary" disabled={!!ui.busy || !files.length} onClick={send}>
          上传{files.length ? ' ' + files.length + ' 个文件' : ''}
        </button>
      }
    >
      <label
        className="kd-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (!ui.busy) choose(e.dataTransfer.files)
        }}
      >
        <Icon name="upload" size={24} />
        <strong>点击选择或拖入文件</strong>
        <small>支持多选，每个文件最多 32 MB</small>
        <input
          type="file"
          multiple
          accept={types.map((t) => '.' + t).join(',')}
          onChange={(e) => choose(e.target.files)}
        />
      </label>
      <small>
        Word、Excel、PPT、PDF、图片、Markdown、TXT、CSV。PDF、图片、DOC 和 PPT 需手动补充可引用正文。
      </small>
      {!!files.length && (
        <div className="kd-files">
          {files.map((f, i) => (
            <div className="kd-bar" key={i}>
              <span>{f.name}</span>
              <small>{size(f.size)}</small>
              <Action label="移除" icon="close" onClick={() => select(files.filter((_, j) => j !== i))} />
            </div>
          ))}
        </div>
      )}
      {!!fails.length && (
        <div className="kd-alert" role="alert">
          仅保留上传失败的文件，其他文件已入库。
          {fails.map((msg, i) => (
            <div key={i}>{msg}</div>
          ))}
        </div>
      )}
      <Folder value={folder} set={move} folders={ui.folders} />
    </Dialog>
  )
}

function Manage({ ui }) {
  const { type, doc } = ui.modal
  const [folder, move] = useState(doc.folder)
  const [ids, set] = useState(doc.agents)
  const [features, select] = useState(doc.features)
  const [tab, tabTo] = useState('agent')
  const [current, update] = useState(doc)
  const labels = { bind: '绑定智能体', delete: '删除文档', folder: '修改文件夹', ref: '激活引用' }
  const submit = () =>
    ui.run('正在保存', async () => {
      const args = {
        bind: { agents: ids, features: features.filter((id) => ui.features.some((f) => f.id === id)) },
        folder: { folder },
        delete: {},
        ref: { active: true },
      }
      const result = await rpc(type, { ...token(current), ...args[type] })
      const messages = {
        bind: result.active
          ? '绑定已更新'
          : result.agents?.length || result.features?.length
            ? '已绑定，需单独激活引用'
            : '已解除全部绑定',
        delete: '文档已删除',
        folder: '文件夹已更新',
        ref: '已激活引用',
      }
      await ui.done(feedback(result) || messages[type])
    })
  const redo = () =>
    ui.run('正在比对', async () => {
      const next = await rpc('dedup', token(current))
      update(next)
      await ui.refresh()
    })
  const reports = Object.fromEntries(
    Object.entries(current.reports).map(([id, r]) => [id, { ...r, text: report(r) }]),
  )
  return (
    <Dialog
      title={labels[type]}
      ui={ui}
      footer={
        <button className={type === 'delete' ? 'danger' : 'primary'} onClick={submit} disabled={!!ui.busy}>
          {type === 'delete' ? '确认删除' : type === 'ref' ? '激活引用' : '保存'}
        </button>
      }
    >
      <strong>{doc.name}</strong>
      {type === 'folder' && <Folder value={folder} set={move} folders={ui.folders} />}
      {type === 'delete' && (
        <p>将同时删除本机原件、可引用正文和绑定关系，智能体无法再加载这篇文档。此操作无法撤销。</p>
      )}
      {type === 'bind' && (
        <>
          <div className="kd-filter">
            <button aria-pressed={tab === 'agent'} onClick={() => tabTo('agent')}>
              绑给智能体 · {ids.length}
            </button>
            <button aria-pressed={tab === 'feature'} onClick={() => tabTo('feature')}>
              绑给插件功能 · {features.length}
            </button>
          </div>
          <p>两组选项独立保存。新增绑定后需重新激活引用，取消勾选会撤回访问。</p>
          {tab === 'agent' ? (
            <Picker ids={ids} set={(id) => set(toggle(ids, id))} agents={ui.agents} reports={reports} />
          ) : ui.features.length ? (
            <Picker ids={features} set={(id) => select(toggle(features, id))} agents={ui.features} />
          ) : (
            <p>本机还没有接入知识文档的功能插件。</p>
          )}
          {features.some((id) => !ui.features.some((f) => f.id === id)) && (
            <small>保存后会解除已停用功能的绑定。</small>
          )}
          {tab === 'agent' && !!doc.agents.length && (
            <div className="kd-bar">
              <small>与已绑定岗位的手册和设定比对，重复内容不推送。</small>
              <button onClick={redo}>
                <Icon name="refresh" />
                重新判重
              </button>
            </div>
          )}
        </>
      )}
      {type === 'ref' && (
        <>
          <p>
            激活后，以下岗位或功能可以检索和加载正文。摘要和被引用的原文可能随对话发送到配置的模型。暂停可阻止再次读取，无法撤回历史对话。
          </p>
          {features.map((id) => (
            <strong key={id}>功能 · {ui.name(id)}</strong>
          ))}
          {ids.map((id) => (
            <div key={id}>
              <strong>{ui.name(id)}</strong>
              <div className="kd-note">{report(current.reports[id])}</div>
            </div>
          ))}
        </>
      )}
    </Dialog>
  )
}
function List({ ui, docs }) {
  const ref = (doc) => {
    if (doc.active)
      return ui.run('正在暂停', async () => {
        await rpc('ref', { ...token(doc), active: false })
        await ui.done('已暂停引用')
      })
    if (!doc.agents.length && !doc.features.length) ui.open('bind', doc)
    else if (!doc.hasText) ui.read(doc)
    else ui.open('ref', doc)
  }
  return (
    <table className="kd-table">
      <thead>
        <tr>
          {['文档名称', '类型', '大小', '文件夹', '绑定智能体', '引用状态', '上传时间', '操作'].map((s) => (
            <th key={s}>{s}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {docs.map((d) => {
          const ext = extension(d.name)
          const labels = [...d.agents, ...d.features].map(ui.name)
          const blocked = d.agents.filter((id) => d.reports[id].status === 'duplicate')
          const title = d.active
            ? '暂停引用'
            : !labels.length
              ? '先绑定智能体'
              : !d.hasText
                ? '补充可引用正文'
                : '激活引用'
          return (
            <tr key={d.id}>
              <td>
                <button className="kd-link kd-name" onClick={() => ui.read(d)} title={d.name}>
                  <span className={'kd-file ' + ext}>
                    <Icon name="file" size={19} />
                  </span>
                  <span>{d.name}</span>
                </button>
              </td>
              <td>
                <small className="kd-type">{ext.toUpperCase()}</small>
              </td>
              <td>{size(d.size)}</td>
              <td>
                <button
                  className="kd-link"
                  onClick={() => ui.open('folder', d)}
                  title={d.folder || '修改文件夹'}
                >
                  <Icon name="folder" />
                  <span>{d.folder || '未分类'}</span>
                </button>
              </td>
              <td>
                <button
                  className="kd-link"
                  onClick={() => ui.open('bind', d)}
                  title={labels.join('、') || '绑定智能体'}
                >
                  <Icon name="user" />
                  <span>
                    {labels.length
                      ? labels.slice(0, 2).join('、') + (labels.length > 2 ? ' +' + (labels.length - 2) : '')
                      : '绑定智能体'}
                  </span>
                </button>
                {!!blocked.length && <small className="kd-warn">已跳过 {blocked.length} 个重复项</small>}
              </td>
              <td>
                <button
                  className={'kd-state' + (d.active ? ' active' : '')}
                  onClick={() => ref(d)}
                  title={title}
                  aria-label={title}
                >
                  <i />
                  {d.active ? '已引用' : '未引用'}
                  <Icon name={d.active ? 'pause' : 'start'} size={13} />
                </button>
              </td>
              <td>
                <time title={new Date(d.created).toLocaleString()}>
                  {new Date(d.created).toLocaleDateString('zh-CN')}
                </time>
              </td>
              <td>
                <div className="kd-actions">
                  <Action label="查看 / 编辑" icon="eye" onClick={() => ui.read(d)} />
                  <Action
                    label="下载原件"
                    icon="download"
                    onClick={() => ui.run('正在下载', async () => download(await rpc('read', { id: d.id })))}
                  />
                  <Action label="删除文档" icon="trash" onClick={() => ui.open('delete', d)} />
                </div>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function Page({ ctx, cache }) {
  const [data, show] = useState(cache.list)
  const [q, search] = useState('')
  const [folder, move] = useState(null)
  const [filter, choose] = useState('all')
  const [busy, wait] = useState('')
  const [modal, display] = useState(null)
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const [limit, more] = useState(80)
  const pending = useRef(),
    lock = useRef(false)
  const agents = data?.agents ?? []
  const features = data?.features ?? []
  const docs = visible(data?.docs ?? [], filter, folder)
  const folders = [
    ...new Set((cache.list?.docs ?? data?.docs ?? []).map((d) => d.folder).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, 'zh'))
  async function refresh(keyword = q) {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    try {
      const result = await rpc('list', { q: keyword }, request.signal)
      if (!request.signal.aborted) {
        if (!keyword) cache.list = result
        show(result)
      }
    } catch (e) {
      if (!request.signal.aborted) fail(e.message)
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => refresh(), q ? 180 : 0)
    more(80)
    return () => {
      clearTimeout(timer)
      pending.current?.abort()
    }
  }, [q])
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(''), 4000)
      return () => clearTimeout(t)
    }
  }, [notice])
  const clear = () => {
    search('')
    move(null)
    choose('all')
  }
  const close = () => {
    display(null)
    fail('')
  }
  const open = (type, doc, files) => {
    if (!lock.current) {
      fail('')
      display({ type, doc, files })
    }
  }
  async function run(label, operation) {
    if (lock.current) return
    lock.current = true
    wait(label)
    fail('')
    notify('')
    try {
      await operation()
    } catch (e) {
      fail(e.message)
    } finally {
      wait('')
      lock.current = false
    }
  }
  async function done(message) {
    close()
    notify(message)
    cache.list = undefined
    if (q) {
      await refresh('')
      await refresh()
    } else await refresh()
  }
  const read = (doc) =>
    run('正在读取', async () => display({ type: 'read', doc: await rpc('read', { id: doc.id }) }))
  const ui = {
    modal,
    open,
    close,
    run,
    done,
    error,
    busy,
    refresh,
    folder,
    folders,
    agents,
    features,
    read,
    name: (id) => [...agents, ...features].find((a) => a.id === id)?.name ?? id,
    start: (agentPreset, brief) => {
      ctx.uiWorkspace.startSession(undefined, {
        agentPreset,
        whenDraftExists: 'keep',
        prompt: '请协助整理以下企业知识文档，先交草稿供我审核。\n' + brief,
      })
      close()
    },
  }
  const upload = () => open('upload')
  return (
    <section
      className="kd"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (!modal && e.dataTransfer.files.length) open('upload', null, Array.from(e.dataTransfer.files))
      }}
    >
      <style>{css}</style>
      <header className="kd-head">
        <div className="kd-brand">
          <Icon name="book" size={24} />
        </div>
        <div>
          <h2>知识文档</h2>
          <p>管理企业资料，绑定智能体后激活引用。</p>
        </div>
        <div className="kd-actions">
          <button disabled={!!busy} onClick={() => open('compose')}>
            <Icon name="star" />
            AI 写知识文档
          </button>
          <button disabled={!!busy} className="primary" onClick={upload}>
            <Icon name="upload" />
            上传文档
          </button>
        </div>
      </header>
      <div className="kd-tools">
        <label className="kd-search">
          <Icon name="search" size={17} />
          <input
            type="search"
            aria-label="搜索文档"
            placeholder="搜索文档、正文、文件夹或智能体"
            maxLength={150}
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select
          value={folder === null ? '*' : 'f' + folder}
          aria-label="文件夹筛选"
          onChange={(e) => move(e.target.value === '*' ? null : e.target.value.slice(1))}
        >
          <option value="*">全部文件夹</option>
          <option value="f">未分类</option>
          {folders.map((f) => (
            <option key={f} value={'f' + f}>
              {f}
            </option>
          ))}
        </select>
        <div className="kd-filter" role="group" aria-label="引用状态">
          {[
            ['all', '全部'],
            ['on', '已引用'],
            ['off', '未引用'],
          ].map(([id, label]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => choose(id)}>
              {label}
            </button>
          ))}
        </div>
        <small aria-live="polite">{busy || '共 ' + docs.length + ' 篇'}</small>
        <Action label="刷新" icon="refresh" onClick={() => run('正在刷新', () => refresh())} />
      </div>
      {error && !modal && (
        <div className="kd-alert" role="alert">
          {error}
          <button onClick={() => run('正在刷新', () => refresh())}>重试</button>
        </div>
      )}
      <div className="kd-view">
        {docs.length ? (
          <>
            <List ui={ui} docs={docs.slice(0, limit)} />
            {docs.length > limit && (
              <button className="kd-more" onClick={() => more(limit + 80)}>
                加载更多
              </button>
            )}
          </>
        ) : (
          <div className="kd-empty">
            <div className="kd-stack">
              <Icon name="file" size={35} />
            </div>
            {!data ? (
              <strong>{error ? '暂时无法加载知识库' : '正在读取知识库…'}</strong>
            ) : q || filter !== 'all' || folder !== null ? (
              <>
                <strong>没有匹配的文档</strong>
                <button onClick={clear}>清空筛选</button>
              </>
            ) : (
              <>
                <strong>还没有知识文档</strong>
                <p>拖入文件，或从一份制度、流程或话术开始。</p>
                <button onClick={upload}>
                  <Icon name="upload" />
                  选择文件
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {notice && (
        <div className="kd-toast" role="status">
          {notice}
        </div>
      )}
      {modal &&
        (modal.type === 'read' ? (
          <Editor doc={modal.doc} ui={ui} />
        ) : modal.type === 'compose' ? (
          <Compose ui={ui} />
        ) : modal.type === 'upload' ? (
          <Upload ui={ui} />
        ) : (
          <Manage ui={ui} />
        ))}
    </section>
  )
}
