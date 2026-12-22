import { cardActions, cardStatus, editLabel, guardInstall, openingPrompt, previewCopies, previewRow, matchesStatus, statusOptions } from './card.js'
import { editRestriction, releaseName, validDirectory } from './drafts.js'
import { id, local } from './market.js'
import { bulkTargets, createOperations } from './operations.js'
import { createStore, interval, updateGroups } from './store.js'
import { Import, workspace, saveCopy, prepareExport, exportCopy } from './develop.jsx'
import { Create } from './create.jsx'
import { Icon } from './icons.jsx'
import { StatusFilter } from './status-filter.jsx'
import { PreviewDock } from './preview-dock.jsx'
import css from './style.css'

const { useState, useEffect, useRef } = React
const tabs = { staff: '数字员工', plugin: '功能插件', mine: '我的插件', data: '数据底座' }
const previewLabels = { start: '预览', stop: '停止预览', install: '安装' }
const previewHint = '预览不会自动刷新，以免开发兔还没写完的代码导致插件报错。改好后，点对话里的「更新预览」看最新效果。没有卡片时，可以先点「停止预览」，再点「预览」。'
const bulkIcons = { 更新: 'sync', 安装: 'download', 卸载: 'remove' }
const cardIcons = {
  '@yesgo-dsh/alliance-purchase': 'bag',
  '@yesgo-dsh/brand': 'brand',
  '@yesgo-dsh/knowledge-doc': 'book',
  '@yesgo-dsh/doc-expert': 'document',
}
const empty = {
  staff: '暂无上架的数字员工',
  plugin: '暂无上架的功能插件',
  mine: '还没有自己的插件',
  data: '暂无上架的数据底座',
}
const pageSize = 12
const copyWarnings = {
  changed: '有修改还没导出。需要保留的话，请先取消并导出。',
  skipped: '文件夹里有不会打包的文件。请先备份需要保留的内容。',
  unknown: '无法确认修改是否已导出，请先备份需要保留的文件。',
  exported: '已生成过当前版本的压缩包，请确认已保存。',
}
function Modal({ title, close, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <header>
          <strong>{title}</strong>
          <button aria-label="关闭" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  )
}
function releaseAction(row) {
  return row.officialUpdate ? '更新' : row.firstRelease ? '安装正式版' : '安装'
}
function versionText(row) {
  if (row.officialUpdate) return 'v' + row.officialVersion + ' → v' + row.version
  return 'v' + (row.current || row.version) + (row.action === '更新' && row.current ? ' → v' + row.version : '')
}
function Summary({ modal, close, execute, blocked, switchRelease }) {
  const { updates, published, failed } = modal
  const added = modal.added.filter(r => !published.some(p => p.name === r.name))
  const batch = updates.filter(r => !r.preview)
  const individual = [...updates.filter(r => r.preview), ...published]
  return (
    <Modal title="技能更新" close={close}>
      {!updates.length && !published.length && !failed.length && !modal.blockedRows.length && <strong>全部技能都是最新版</strong>}
      <p>
        新增 {added.length} 项 · 可更新 {updates.length} 项 · 未能确认 {failed.length} 项
        {published.length > 0 && ' · 正式版已上线 ' + published.length + ' 项'}
      </p>
      {modal.blockedRows.map((r) => (
        <p key={r.name}>
          {r.title} · {r.status}，跳过更新
        </p>
      ))}
      {added.map((r) => (
        <p key={'add' + r.name}>新增 · {r.title}</p>
      ))}
      {failed.map((r) => (
        <p key={r.name}>
          {r.title} · {r.status}
        </p>
      ))}
      {individual.map(r => (
        <div className="ym-version ym-release" key={r.name}>
          <span>{r.title} · {r.status}
            <small>{r.firstRelease ? '正式版已上线' : '正式版可更新'}　{versionText(r)}</small>
          </span>
          <button className="primary" disabled={blocked} onClick={() => switchRelease(r)}>
            {releaseAction(r)}
          </button>
        </div>
      ))}
      {individual.length > 0 && <p>切换到正式版会停止对应预览，保留副本和对话。请逐项确认，批量更新会跳过这些插件。</p>}
      {batch.map((r) => (
        <div className="ym-version" key={r.name}>
          <span>{r.title}</span>
          <small>
            {r.current} → {r.version}
          </small>
          <button disabled={blocked} onClick={() => execute([{ row: r, action: '更新' }])}>
            更新
          </button>
        </div>
      ))}
      {batch.length > 0 && <p>更新会替换当前 DSH 中的插件代码，可能需要重启。</p>}
      <footer>
        <button onClick={close}>关闭</button>
        {batch.length > 0 && (
          <button
            disabled={blocked}
            className="primary"
            onClick={() => execute(batch.map((row) => ({ row, action: '更新' })))}
          >
            {individual.length ? '更新其余 ' + batch.length + ' 项' : '全部更新'}
          </button>
        )}
      </footer>
    </Modal>
  )
}

function BulkActions({ targets, visible, blocked, open, pending, close, execute }) {
  if (!targets) return null
  if (pending) {
    const { action, rows } = pending
    const current = targets[action]
    const changed = current.length !== rows.length || current.some((row, i) =>
      row.name !== rows[i].name || row.current !== rows[i].current || row.version !== rows[i].version,
    )
    const hidden = rows.filter((row) => !visible.some((r) => r.name === row.name)).length
    return (
      <div className="ym-bulk ym-ask" role="group" aria-label={'确认一键' + action}>
        <span role="status">
          {changed ? '列表已变化，请重新选择' : (
            <>
              确定{action}本栏 {rows.length} 项？
              {hidden > 0 && <em>含未显示的 {hidden} 项</em>}
            </>
          )}
        </span>
        <button
          className="primary"
          disabled={blocked || changed}
          onClick={() => execute(rows.map((row) => ({ row, action })))}
        >
          确认{action}
        </button>
        <button onClick={close}>取消</button>
      </div>
    )
  }
  return (
    <div className="ym-bulk" role="group" aria-label="本栏批量操作">
      {Object.entries(targets).map(([action, rows]) => (
        <button
          key={action}
          data-action={action}
          aria-label={'一键' + action + (rows.length ? '（' + rows.length + '）' : '')}
          disabled={blocked || !rows.length}
          title={rows.length ? action + '本栏全部符合条件的 ' + rows.length + ' 项，不受筛选和分页影响' : '本栏暂无可' + action + '的项目'}
          onClick={() => open({ type: 'bulk', action, rows })}
        >
          <Icon name={bulkIcons[action]} size={15} />
          一键{action}
          {rows.length > 0 && <b>{rows.length}</b>}
        </button>
      ))}
    </div>
  )
}

function OperationNotice({ notice, dismiss }) {
  useEffect(() => {
    if (notice.kind !== 'success') return
    const timer = setTimeout(() => dismiss(notice), 3000)
    return () => clearTimeout(timer)
  }, [notice, dismiss])
  return (
    <div className="ym-toast" data-kind={notice.kind} role={notice.kind === 'error' ? 'alert' : 'status'}>
      {notice.busy ? <span className="ym-spinner" /> : <Icon name={notice.kind === 'success' ? 'check' : 'alert'} size={18} />}
      <span>{notice.text}</span>
      {!notice.busy && (
        <button aria-label="关闭操作提示" onClick={() => dismiss(notice)}>
          <Icon name="close" size={15} />
        </button>
      )}
    </div>
  )
}

function Page({ ctx, session }) {
  const { store, pageState, operations } = session
  const [tab, setTab] = useState(pageState.tab)
  const [q, search] = useState(pageState.q)
  const [status, select] = useState(pageState.status)
  const [page, go] = useState(pageState.page)
  const [modal, open] = useState(null)
  const state = React.useSyncExternalStore(store.subscribe, store.read)
  const [copies, setCopies] = useState([])
  const [copyBusy, setCopyBusy] = useState(null)
  const [copyError, setCopyError] = useState('')
  const [revision, reloadCopies] = useState(0)
  useEffect(() => {
    let current = true
    workspace('list').then((entries) => {
      if (!current) return
      setCopies(entries)
      setCopyError('')
    }).catch((error) => { if (current) setCopyError(error.message) })
    return () => { current = false }
  }, [revision, state.bundles])
  const notice = React.useSyncExternalStore(operations.subscribe, operations.read)
  const busy = Boolean(notice?.busy)
  const { notify } = operations
  const [manual, setManual] = useState(null)
  const [refreshed, setRefreshed] = useState(false)
  const retryMode = useRef('updates')
  const refreshing = manual === 'refresh'
  const checking = manual === 'updates'
  const headerBusy = busy || refreshing || checking
  const body = useRef()
  const mounted = useRef(false)
  const close = () => open(null)
  function reset() {
    search('')
    select('')
    go(1)
  }
  function switchTo(key) {
    body.current.scrollTop = 0
    setTab(key)
    if (key === 'mine') reloadCopies((n) => n + 1)
    reset()
    close()
  }
  function copyTitle(copy) {
    if (copy.fresh && copy.title) return copy.title
    return state.items.find((item) => item.name === copy.name)?.title || copy.title || copy.name.slice('@yesgo-dsh/'.length)
  }
  function updateBeforeEdit(row) {
    open({ type: 'confirm', row, action: '更新', beforeEdit: true })
  }
  async function edit(copy, start = false) {
    if (copy.base && !copy.changes) {
      const snapshot = store.read()
      const latest = snapshot.rows.find((item) => item.name === copy.name)
      if (!snapshot.verified || snapshot.refreshing || !latest || latest.withdrawn)
        throw Error('复制期间插件有变化，请刷新后重新点「编辑」。')
      if (latest.action === '更新') return updateBeforeEdit(latest)
      const restriction = editRestriction(latest)
      if (restriction) throw Error(restriction)
      if (latest.version !== copy.base.version || latest.commit !== copy.base.commit)
        throw Error('复制期间发布了新版，请重新点「编辑」。')
    }
    const saved = await saveCopy(copy, copyTitle(copy))
    if (!mounted.current) return
    setCopies((list) => [saved, ...list.filter((entry) => entry.id !== saved.id)])
    switchTo('mine')
    if (copy.fresh && start) return useCopy(saved, 'edit')
    const action = copy.fresh ? '已保存草稿，点「开始开发」和开发兔聊聊' : copy.base && !copy.changes ? '已复制到「我的插件」' : '已导入'
    notify(saved.title + ' · ' + action)
  }
  async function preview(copy, mode, row) {
    if (copyBusy || operations.read()?.busy) return
    setCopyBusy(copy.id)
    try {
      const info = await workspace('previewPlan', { id: copy.id, mode, version: row?.version, targetName: row?.name })
      if (!info?.confirmation || info.mode !== mode) throw Error('请重启 DSH 加载新版技能市场。')
      if (row && (info.officialName || copy.name) !== row.name) throw Error('正式版有变化，请刷新后重新确认。')
      if (mounted.current) open({ type: 'preview', copy, info, title: row?.title || copyTitle(copy),
        label: row ? releaseAction(row) : previewLabels[mode] })
    } catch (error) {
      close()
      notify(error.message, 'error')
      store.refresh('changed')
    } finally {
      setCopyBusy(null)
    }
  }
  function switchPreview({ copy, info, title }) {
    close()
    if (info.mode === 'install' && (!state.verified ||
      !marketRows.some(r => r.name === (info.officialName || copy.name) && r.preview?.id === copy.id &&
        !r.withdrawn && r.version === info.version))) {
      notify('正式版有变化，请刷新后重新确认。', 'warning')
      return
    }
    operations.preview(title, previewLabels[info.mode], () =>
      workspace('previewApply', { id: copy.id, confirmation: info.confirmation }))
  }
  async function useCopy(copy, action) {
    if (copyBusy) return
    const naming = action === 'name' || (action === 'replace' && modal.naming)
    setCopyBusy(copy.id)
    try {
      if (action === 'edit' || action === 'replace' || naming) {
        const result = await workspace('edit', { id: copy.id, replace: action === 'replace' ? modal.previous : undefined })
        if (!mounted.current) return
        if (result.reason) {
          open({ type: 'recover', copy, naming, ...result })
          return
        }
        setCopies(list => list.map(entry => entry.id === copy.id ? { ...entry, sessionId: result.sessionId } : entry))
        ctx.uiWorkspace.openSession(result.sessionId)
        if (result.created || naming) {
          const binding = ctx.sessions.binding(result.sessionId)
          if (binding) ctx.get('conversation')?.input.requestDraftInitialization(binding, {
            prompt: naming ? '请根据「' + copyTitle(copy) + '」的用途，给我几个带中文解释的英文名供选择。只确定导出名称，不改功能。'
              : openingPrompt(copy, copyTitle(copy)),
            whenDraftExists: 'keep',
          })
        }
      } else if (action === 'inspect') {
        const info = await workspace('inspect', { id: copy.id })
        if (!info.confirmation) throw Error('请重启 DSH 加载新版技能市场，再删除副本。')
        open({ type: 'delete', copy, info })
        return
      } else if (action === 'delete') {
        const { state, revision, trash, confirmation, removeSession } = modal.info
        const result = await workspace('delete', { id: copy.id, state, revision, confirmation, removeSession })
        setCopies((list) => list.filter((entry) => entry.id !== copy.id))
        reloadCopies((n) => n + 1)
        if (result.warning) notify('已移除，部分关联数据未清理，请刷新后查看。', 'warning')
        else if (result.removedSession) notify(copyTitle(copy) + ' · 已删除文件和开发兔对话')
        else notify(copyTitle(copy) + (state === 'missing' ? ' · 已移除记录' : ' · 已移到' + trash))
      } else if (action === 'export') {
        const info = await prepareExport(copy, state.items)
        if (mounted.current) open({ type: 'export', copy, info, directory: info.directory })
        return
      } else if (action === 'confirmExport') {
        const { info, directory } = modal
        const filename = await exportCopy(copy, info, directory)
        if (!info.directory) reloadCopies(n => n + 1)
        if (info.skipped) notify('已生成 ' + filename + '，跳过了 ' + info.skipped + ' 个文件或文件夹。请检查后再交付。', 'warning')
        else notify('已生成 ' + filename + '，请交给负责人审核')
      }
      close()
    } catch (error) {
      if (copy.fresh && (action === 'edit' || action === 'replace')) {
        open({ type: 'draft-saved', copy, error: error.message })
        return
      }
      notify(error.message, 'error')
      close()
    } finally {
      setCopyBusy(null)
    }
  }
  async function refreshMarket(mode) {
    if (manual || operations.read()?.busy) return
    close()
    setRefreshed(false)
    setManual(mode)
    const result = await store.refresh('manual')
    if (!mounted.current) return
    setManual(null)
    if (!result) {
      retryMode.current = mode
      return
    }
    if (mode === 'updates') open(result)
    else setRefreshed(true)
  }
  useEffect(() => {
    if (!refreshed) return
    const timer = setTimeout(() => setRefreshed(false), 1600)
    return () => clearTimeout(timer)
  }, [refreshed])
  useEffect(() => {
    mounted.current = true
    let timer,
      pollTimer,
      stopped = false
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!operations.read()?.busy) store.refresh('changed')
      }, 300)
    }
    const off = ctx.remote.$on('plugin-manager/changed', schedule)
    window.addEventListener('focus', schedule)
    async function poll() {
      if (!operations.read()?.busy) await store.refresh()
      if (!stopped) pollTimer = setTimeout(poll, store.untilNext() || interval)
    }
    poll()
    return () => {
      stopped = true
      mounted.current = false
      clearTimeout(pollTimer)
      clearTimeout(timer)
      window.removeEventListener('focus', schedule)
      if (typeof off === 'function') off()
    }
  }, [store])
  React.useLayoutEffect(() => {
    const el = body.current
    Object.assign(pageState, { q, status, page, tab })
    el.scrollTop = pageState.scroll
    return () => {
      pageState.scroll = el.scrollTop
    }
  }, [pageState, q, status, page, tab])
  useEffect(() => {
    if (tab === 'mine' && state.verified && status && !rows.some((r) => matchesStatus(r, status))) select('')
  }, [tab, status, state.rows, copies, state.verified])
  function navigate(value, update) {
    close()
    if (update !== go) go(1)
    body.current.scrollTop = 0
    update(value)
  }
  const blocked = headerBusy || !state.verified
  const previews = previewCopies(state.bundles, copies)
  const justLocal = state.bundles.filter(
    (b) => b.installed && local(b) && b.name.startsWith('@yesgo-dsh/') && b.name !== id && previews.get(b.name)?.name !== b.name,
  )
  // A locally linked developer preset is a staff member, never an editable source copy.
  const developer = justLocal.find(b => b.name === '@yesgo-dsh/dev-rabbit')
  const developerIntro = '把你的想法做成新插件，或修改已有插件的副本。先聊方案，做好后导出交给负责人审核。'
  const descriptionOf = row => developer && !row.copy && row.name === developer.name ? developerIntro : row.description
  const marketRows = state.rows.map(row => previewRow(row, previews))
  if (developer && !marketRows.some(row => row.name === developer.name)) {
    marketRows.push({
      name: developer.name, title: '开发兔', current: developer.version, kind: 'staff', isLink: true,
      status: developer.enabled ? '已安装' : '已停用',
      description: developerIntro,
    })
  }
  const links = justLocal.filter(b => b !== developer).map((b) => ({
    name: b.name,
    title: b.name.slice('@yesgo-dsh/'.length),
    current: b.version,
    status: '本地链接',
    description: '本地链接的开发副本，不参与正式更新。',
    isLink: true,
  }))
  const drafts = copies.map((copy) => {
    const active = previews.get(copy.name) || previews.get(releaseName(copy))
    const own = active?.id === copy.id
    const release = own && marketRows.find(r => r.preview?.id === copy.id && (r.officialUpdate || r.firstRelease))
    const newer = copy.base && state.items.some((i) => i.name === copy.name && i.version !== copy.base.version)
    return {
      name: copy.name,
      title: copyTitle(copy),
      current: copy.version,
      copy,
      previewing: own, otherPreview: !!active && !own, release,
      status: own ? (active.active ? '预览中' : '预览已停用') : copy.fresh ? '新插件' : copy.base ? '本机副本' : '已导入',
      previewVersion: own ? active.previewVersion : undefined,
      description: release ? '正式版 v' + release.version + (release.firstRelease ? ' 已上线' : ' 可更新') + '。点「技能更新」切换到正式版，副本和对话会保留。'
        : own ? '为避免代码没写完就运行报错，预览不会自动刷新。改好后点对话里的「更新预览」。' : copy.fresh
        ? copy.idea || (copy.sessionId ? '接着和开发兔完善第一版，做好后导出交给负责人审核。' : '点「开始开发」，告诉开发兔你想做什么。')
        : (newer ? '市场已有新版，当前副本保留原来的修改。' : '') +
          '创建于 ' + new Date(copy.created).toLocaleString('zh-CN') +
          '。' + (newer ? '' : copy.sessionId ? '继续上次的对话，改好后可导出。' : '告诉开发兔你想改什么。'),
    }
  }).concat(links)
  const counts = (key) => (key === 'mine' ? drafts.length : marketRows.filter((r) => r.kind === key).length)
  const rows = tab === 'mine' ? drafts : marketRows.filter((r) => r.kind === tab)
  const filtered = rows.filter(
    (r) =>
      matchesStatus(r, status) &&
      [r.title, r.name, descriptionOf(r)].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    current = Math.min(page, pages)
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const groups = updateGroups(marketRows)
  const updates = [...groups.updates, ...groups.published, ...marketRows.filter(r => r.lastUpdate)]
  const switchRelease = row => preview(row.preview, 'install', row)
  const details = (row) => open({ type: 'detail', row })
  const confirm = (row, action) => open({ type: 'confirm', row, action })
  function execute(requests) {
    if (blocked || !store.read().verified || operations.read()?.busy) return
    close()
    operations.run(requests)
  }
  function buttons(row, detail = false) {
    if (row.copy) {
      const run = (action) => () => useCopy(row.copy, action)
      return (
        <>
          <button className="ym-remove" disabled={!!copyBusy || busy || row.previewing}
            title={row.previewing ? '请先停止预览' : undefined} onClick={run('inspect')}>
            <Icon name="remove" size={14} />删除
          </button>
          <button disabled={!!copyBusy} onClick={run('export')}>导出</button>
          <button className="ym-preview" disabled={headerBusy || !!copyBusy || row.otherPreview}
            title={row.otherPreview ? '请先停止另一份同名副本的预览' : undefined}
            onClick={() => preview(row.copy, row.previewing ? 'stop' : 'start')}>
            {row.previewing ? '停止预览' : '预览'}
          </button>
          <button className="primary" disabled={!!copyBusy} onClick={run('edit')}>
            <Icon name="edit" size={14} />{editLabel(row.copy)}
          </button>
        </>
      )
    }
    if (row.isLink) return null
    if (row.preview) return (
      <>
        <button disabled={headerBusy || !!copyBusy} onClick={() => preview(row.preview, 'stop')}>停止预览</button>
        {!row.withdrawn && <button className="primary" disabled={blocked || !!copyBusy}
          onClick={() => switchRelease(row)}>{releaseAction(row)}</button>}
      </>
    )
    const pending = busy && notice.name === row.name ? notice.action : null
    const applying = pending && pending !== '卸载'
    const { primary, canApply, canRemove, canEdit } = cardActions(row, blocked || !state.rows.includes(row))
    const needsUpdate = canApply && row.action === '更新'
    return (
      <>
        <button
          disabled={!canEdit && !needsUpdate}
          title={editRestriction(row) || (row.withdrawn || !row.sources?.[row.version] ? '最新版暂时无法复制，请稍后刷新再试' : undefined)}
          onClick={() => needsUpdate ? updateBeforeEdit(row) : open({ type: 'create', row })}
        >
          {!detail && <Icon name="edit" size={14} />}
          编辑
        </button>
        {(row.removable || pending === '卸载') && (
          <button
            className="ym-remove"
            disabled={!canRemove}
            aria-busy={pending === '卸载'}
            onClick={() => confirm(row, '卸载')}
          >
            {!detail && <Icon name="remove" size={14} />}
            {pending === '卸载' ? '卸载中' : '卸载'}
          </button>
        )}
        {detail && row.canEnable && row.action === '更新' && (
          <button disabled={!canApply} onClick={() => confirm(row, '启用')}>启用</button>
        )}
        {(primary !== '已安装' || applying) && (
          <button
            disabled={!canApply}
            aria-busy={Boolean(applying)}
            className={canApply || applying ? 'primary' : ''}
            onClick={() => confirm(row, primary)}
          >
            {applying ? pending + '中' : primary}
          </button>
        )}
      </>
    )
  }
  const row =
    modal?.type === 'detail'
      ? (modal.row.copy ? drafts.find(x => x.copy?.id === modal.row.copy.id)
          : marketRows.find(x => x.name === modal.row.name)) ?? modal.row
      : modal?.row
  const noResults = q || status
  return (
    <div className="ym-root">
      <style>{css}</style>
      <header className="ym-head">
        <span className="ym-logo">
          <Icon size={23} />
        </span>
        <div>
          <h1>技能市场</h1>
          <p>增强企业 AI 能力，从技能市场开始</p>
        </div>
        <div className="ym-head-actions" role="group" aria-label="技能市场操作">
          <button
            className="ym-refresh"
            data-refreshed={refreshed}
            onClick={() => refreshMarket('refresh')}
            disabled={headerBusy}
            aria-busy={refreshing}
            title="刷新市场列表和本机安装状态"
          >
            <Icon name={refreshed ? 'check' : 'refresh'} size={16} />
            <span aria-live="polite">{refreshing ? '刷新中' : refreshed ? '已刷新' : '刷新'}</span>
          </button>
          <div className="ym-updates">
            <button
              className="primary"
              onClick={() => refreshMarket('updates')}
              disabled={headerBusy}
              aria-busy={checking}
            >
              <Icon name="sync" size={16} />
              <span>{checking ? '检查中…' : '技能更新'}</span>
              {updates.length > 0 && <b>{updates.length > 99 ? '99+' : updates.length}</b>}
            </button>
            {updates.length > 0 && !modal && !manual && (
              <div className="ym-hover">
                <section>
                  <strong>{groups.published.length ? '正式版动态（' + updates.length + '）' : '有 ' + updates.length + ' 个插件可更新'}</strong>
                  {updates.map((r) => (
                    <div key={r.name} className="ym-version">
                      <span>{r.title}{r.preview && ' · ' + r.status}</span>
                      <small>
                        {r.firstRelease ? '正式版已上线' : r.preview ? versionText(r) : r.current + ' → ' + r.version}
                      </small>
                    </div>
                  ))}
                  <p>
                    {state.error || updates.some((r) => r.lastUpdate) || !state.verified
                      ? '上次检查结果，请重试'
                      : updates.some(r => r.preview) ? '预览中的插件请点「技能更新」逐项确认' : '点击「技能更新」后选择「更新」或「全部更新」'}
                  </p>
                </section>
              </div>
            )}
          </div>
        </div>
      </header>
      <nav aria-label="技能分类">
        {Object.entries(tabs).map(([key, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => switchTo(key)}>
            <Icon name={key} />
            {label}
            <b>{counts(key)}</b>
          </button>
        ))}
      </nav>
      {tab !== 'data' && (
        <div className="ym-bar">
          <div className="ym-query" data-filtered={Boolean(status)}>
            <label>
              <Icon name="search" />
              <input
                aria-label="搜索"
                type="search"
                value={q}
                onChange={(e) => navigate(e.target.value, search)}
                placeholder="搜索名称、描述或包名"
              />
            </label>
            <StatusFilter
              value={status}
              options={statusOptions(tab, rows)}
              onSelect={(value) => navigate(value, select)}
            />
          </div>
          <BulkActions
            targets={bulkTargets(tab, state.verified ? rows : [])}
            visible={visible}
            blocked={blocked || state.refreshing}
            open={open}
            pending={modal?.type === 'bulk' ? modal : null}
            close={close}
            execute={execute}
          />
          {tab === 'mine' && (
            <>
              <button disabled={!state.verified} className="primary" onClick={() => open({ type: 'create' })}>
                <Icon name="plus" />
                新建插件
              </button>
              {state.verified && <Import items={state.items} onRead={edit} report={(text) => notify(text, 'error')} />}
            </>
          )}
        </div>
      )}
      {tab === 'mine' && copyError && (
        <div className="ym-note" role="alert">
          {copyError}<button onClick={() => reloadCopies((n) => n + 1)}>重试</button>
        </div>
      )}
      {state.error && (
        <div className="ym-note" role="alert">
          {state.error}
          <button disabled={headerBusy} onClick={() => refreshMarket(retryMode.current)}>
            重试
          </button>
        </div>
      )}
      {notice && !modal && <OperationNotice notice={notice} dismiss={operations.dismiss} />}
      <main ref={body}>
        {filtered.length > 0 ? (
          <div className="ym-grid">
            {visible.map((r) => (
              <article key={r.copy?.id || r.name}>
                <button
                  className="ym-face"
                  onClick={() => details(r)}
                  aria-label={'查看' + r.title + '详情'}
                  aria-description={cardStatus(r) + '，' + versionText(r) + (r.preview ? '，' + r.status : '')}
                >
                  <span className="ym-icon">
                    <Icon name={cardIcons[r.name] || tab} size={22} />
                  </span>
                  <span className="ym-name">
                    <strong title={r.title}>{r.title}</strong>
                    <small title={versionText(r)}>{versionText(r)}</small>
                  </span>
                  <span className="ym-badges">
                    <span className="ym-state" data-status={cardStatus(r)}>{cardStatus(r)}</span>
                    {(r.officialUpdate || r.firstRelease) && <small>{r.status}</small>}
                  </span>
                </button>
                <p>{descriptionOf(r)}</p>
                <footer className="ym-actions" data-copy={!!r.copy}>
                  <button className="ym-details" onClick={() => details(r)}>
                    详情<Icon name="right" size={14} />
                  </button>
                  {buttons(r)}
                </footer>
              </article>
            ))}
          </div>
        ) : (
          <div className="ym-empty">
            <span>
              <Icon name={noResults ? 'search' : tab} size={31} />
            </span>
            <strong>
              {state.loading
                ? '正在读取插件…'
                : noResults
                  ? '没有匹配的结果'
                  : state.error && tab !== 'mine'
                    ? '暂时无法读取插件'
                    : empty[tab]}
            </strong>
            {noResults ? (
              <button onClick={() => navigate('', reset)}>清空筛选</button>
            ) : tab === 'mine' ? (
              <p>点「新建插件」和开发兔一起从零开始。想改已有插件，可以在它的卡片上点「编辑」。</p>
            ) : (
              <p>
                {tab === 'data' ? '数据连接与配置由数据底座插件提供。' : '发布后的插件会显示在这里。'}
              </p>
            )}
          </div>
        )}
        {pages > 1 && (
          <div className="ym-pages">
            <button disabled={current <= 1} onClick={() => navigate(current - 1, go)}>
              上一页
            </button>
            {current} / {pages}
            <button disabled={current >= pages} onClick={() => navigate(current + 1, go)}>
              下一页
            </button>
          </div>
        )}
      </main>
      <footer className="ym-foot">
        <span>{filtered.length} 项</span>
        {state.time && <span>上次读取 {state.time}</span>}
      </footer>
      {modal?.type === 'detail' && (
        <Modal title={row.title} close={close}>
          <p>{row.previewing ? previewHint : descriptionOf(row)}</p>
          {row.copy ? (
            <>
              {row.copy.fresh ? (
                <p>点「{editLabel(row.copy)}」和开发兔确认第一版怎么做。完成后点「导出」，把 ZIP 交给负责人审核。发布后刷新技能市场，在「功能插件」里安装。</p>
              ) : (
                <p>点「{editLabel(row.copy)}」进入开发兔对话，只修改这份副本。改好后点「导出」，把压缩包交给负责人审核。</p>
              )}
              {!row.previewing && <p>{row.otherPreview ? '请先停止另一份同名副本的预览。' :
                '点「预览」可以在 DSH 里使用这份副本。同名正式版会先卸下，停止预览后需要手动安装。'}</p>}
              <code className="ym-path">{row.copy.path}</code>
            </>
          ) : <code>{row.name}</code>}
          <p>
            {row.status}　{row.current && (row.copy?.fresh ? '草稿 v' : row.copy ? '副本 v' : '本机 v') + row.current}　
            {row.previewVersion && '预览 v' + row.previewVersion}
            {row.preview && '预览 v' + row.preview.previewVersion + '　'}
            {row.version && !row.withdrawn && '目录 v' + row.version}
          </p>
          {row.release && <p>{descriptionOf(row)}</p>}
          {row.preview && !row.withdrawn && <p>
            {row.officialVersion && (row.legacy ? '副本基于正式版 v' : '上次安装的正式版是 v') + row.officialVersion + '。'}
            点「{releaseAction(row)}」会先停止预览，再安装正式版。
          </p>}
          {row.canEnable && <p>当前插件已停用，启用后即可使用，无需重新安装。</p>}
          {row.status === '旧包冲突' && <p>先备份品牌配置，在 DSH 中卸载旧包后再安装。</p>}
          {!row.isLink && (
            <footer className={row.copy ? 'ym-copy-actions' : undefined}>{buttons(row, true)}</footer>
          )}
        </Modal>
      )}
      {modal?.type === 'preview' && (
        <Modal title={modal.label + '「' + modal.title + '」？'} close={close}>
          {modal.info.mode === 'start' ? (
            <>
              <p>{modal.info.previous ? '会先卸下正式版 ' + (modal.info.officialName || modal.copy.name) + ' v' + modal.info.previous + '，再' : '将在当前 DSH 中'}
                运行这份副本（v{modal.info.version}）。</p>
              <p>{previewHint}</p>
              <p>停止预览后会保留副本和对话。{(modal.info.previous || !modal.copy.fresh) && '如需正式版，请手动安装。'}</p>
              <p className="ym-copy-warning"><Icon name="alert" size={16} />副本会在本机运行，可能读写真实数据。只预览你信任的代码。</p>
            </>
          ) : modal.info.mode === 'install' ? (
            <p>会先停止「{copyTitle(modal.copy)}」的预览，再安装正式版 {modal.info.officialName || modal.copy.name} v{modal.info.version}。副本和开发兔对话都会保留。</p>
          ) : (
            <p>只卸下当前预览的副本，保留文件和开发兔对话。{!modal.copy.fresh && '如需正式版，请回到市场卡片点「安装」。'}</p>
          )}
          <footer>
            <button onClick={close}>取消</button>
            <button className="primary" disabled={busy || !!copyBusy} onClick={() => switchPreview(modal)}>
              {modal.label}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'create' && (
        <Modal title={row ? '编辑「' + row.title + '」' : '新建插件'} close={close}>
          <Create row={row} store={store} copies={copies} onRead={edit} onUpdate={updateBeforeEdit} />
        </Modal>
      )}
      {modal?.type === 'draft-saved' && (
        <Modal title={'「' + copyTitle(modal.copy) + '」草稿已保留'} close={close}>
          <p>{modal.error}</p>
          <p>无需重新创建。准备好后回到「我的插件」，点「{editLabel(modal.copy)}」。</p>
          <footer>
            <button onClick={close}>返回我的插件</button>
            <button className="primary" onClick={() => { switchTo('staff'); search('开发兔') }}>查看开发兔</button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'recover' && (
        <Modal title={'为「' + copyTitle(modal.copy) + '」新建对话？'} close={close}>
          <p>{modal.reason}</p>
          <p>已有的文件和修改都会保留。新对话不会带入之前的聊天记录，原来的对话将失去修改权限。</p>
          <footer>
            <button disabled={!!copyBusy} onClick={close}>取消</button>
            <button className="primary" disabled={!!copyBusy} onClick={() => useCopy(modal.copy, 'replace')}>新建对话</button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'export' && (
        <Modal title={'导出「' + copyTitle(modal.copy) + '」？'} close={close}>
          {!modal.info.directory && (
            <>
              <p>这份草稿还没有英文名。点「请开发兔起名」后发送消息，看中文解释选一个名字，再回来导出。</p>
              <button disabled={!!copyBusy} onClick={() => useCopy(modal.copy, 'name')}>
                <Icon name="mine" size={16} />请开发兔起名
              </button>
              <label className="ym-export-name">
                也可以自己填写英文名
                <input value={modal.directory} placeholder="例如 customer-followup" maxLength={64}
                  spellCheck={false} autoCapitalize="none" disabled={!!copyBusy}
                  onChange={e => open({ ...modal, directory: e.target.value.trim() })} />
                <small>用作仓库目录名，可用小写英文字母、数字和短横线。</small>
              </label>
            </>
          )}
          {(modal.info.directory || modal.directory) && <div className="ym-export-file">
            <Icon name="document" size={20} />
            {modal.info.directory || validDirectory(modal.directory) ? modal.directory + modal.info.suffix : '请换一个有效的英文名'}
          </div>}
          <p>将副本已保存的源码和交付说明下载到本机，不会自动上传或发布。交付前请检查是否包含密码、密钥或客户资料。</p>
          {previews.get(modal.copy.name)?.id === modal.copy.id && (
            <p className="ym-copy-intro">不用停止预览。即使还没更新预览，已保存的修改也会一并导出。</p>
          )}
          {modal.info.skipped > 0 && <p className="ym-copy-warning"><Icon name="alert" size={16} />
            有 {modal.info.skipped} 个文件或文件夹不会打包，请在交付前检查压缩包。</p>}
          <footer>
            <button disabled={!!copyBusy} onClick={close}>取消</button>
            <button className="primary" disabled={!!copyBusy || (!modal.info.directory && !validDirectory(modal.directory))}
              onClick={() => useCopy(modal.copy, 'confirmExport')}>
              <Icon name="download" size={15} />{copyBusy ? '正在导出…' : '确认导出'}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'delete' && (
        <Modal title={'删除「' + copyTitle(modal.copy) + (modal.copy.fresh ? '」草稿？' : '」副本？')} close={close}>
          <p>v{modal.copy.version} · 创建于 {new Date(modal.copy.created).toLocaleString('zh-CN')}</p>
          <p className="ym-copy-intro">
            {modal.info.state === 'missing'
              ? '原来的文件夹已找不到，将从「我的插件」移除这条记录。'
              : '整个文件夹会移到' + modal.info.trash + '。正在使用的插件和其他副本不受影响。'}
            {modal.info.removeFolder ? '同时移除专属工作区。' : modal.copy.workspaceId ? '其他对话和共享工作区会保留。' : ''}
          </p>
          {modal.info.removeSession && (
            <p className="ym-copy-warning"><Icon name="alert" size={16} />当前关联的开发兔对话将被永久删除，聊天记录无法恢复。</p>
          )}
          {modal.info.retained && <p className="ym-copy-intro">{modal.info.retained}</p>}
          {copyWarnings[modal.info.state] && (
            <p className="ym-copy-warning"><Icon name="alert" size={16} />{copyWarnings[modal.info.state]}</p>
          )}
          <footer>
            <button disabled={!!copyBusy} onClick={close}>取消</button>
            <button className="primary ym-delete" disabled={!!copyBusy} onClick={() => useCopy(modal.copy, 'delete')}>
              {copyBusy ? '正在删除…' : modal.info.removeSession ? (modal.copy.fresh ? '删除草稿和对话' : '删除副本和对话') : '确认删除'}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'confirm' && (
        <Modal title={modal.beforeEdit ? '编辑前请先更新「' + row.title + '」' : '确认' + modal.action + '「' + row.title + '」'} close={close}>
          {modal.beforeEdit ? (
            <p>本机是 v{row.current}，最新版是 v{row.version}。更新会替换本机的插件。更新完成后，再点「编辑」复制最新版。</p>
          ) : (
            <>
              <code>{row.name}</code>
              <p>
                {modal.action === '卸载'
                  ? '将从当前 DSH 配置中移除 v' + row.current
                  : modal.action === '启用'
                    ? '将启用已安装的 v' + row.current + '，插件可以在本机运行代码。'
                    : '目标版本 v' + row.version + '，插件可以在本机运行代码。'}
              </p>
            </>
          )}
          <footer>
            <button onClick={close}>取消</button>
            <button className="primary" disabled={blocked} onClick={() => execute([modal])}>
              确认{modal.action}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'summary' && (
        <Summary modal={{ ...modal, ...groups }} close={close} execute={execute}
          blocked={blocked || !!copyBusy} switchRelease={switchRelease} />
      )}
    </div>
  )
}
function apply(ctx) {
  let storage
  try {
    storage = window.localStorage
  } catch {
    /* memory only */
  }
  const store = createStore(ctx.remote.pluginManager, __CATALOG__, { storage })
  const session = {
    store,
    operations: createOperations(ctx.remote.pluginManager, store, (name, bundles) =>
      guardInstall(name, bundles, () => workspace('list'))),
    pageState: {
      tab: 'plugin',
      q: '',
      status: '',
      page: 1,
      scroll: 0,
    },
  }
  ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: id }, () => <Page ctx={ctx} session={session} />),
  )
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({ name: 'conversation.input.dock', id: 'yesgo-preview', order: 30 },
      props => <PreviewDock {...props} remote={ctx.remote} />),
  )
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id, order: 5, label: () => '技能市场' }, Icon),
  )
}
plugin = { inject: ['slots', 'layout', 'uiWorkspace', 'sessions', 'remote', 'remote.pluginManager'], apply }
