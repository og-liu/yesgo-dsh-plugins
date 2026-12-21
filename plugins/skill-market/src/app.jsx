import { cardActions, cardStatus, matchesStatus, statusOptions } from './card.js'
import { id, local } from './market.js'
import { bulkTargets, createOperations } from './operations.js'
import { createStore, interval } from './store.js'
import { Import, Delivery } from './develop.jsx'
import { Create, downloadSource } from './create.jsx'
import { Icon } from './icons.jsx'
import { StatusFilter } from './status-filter.jsx'
import css from './style.css'

const { useState, useEffect, useRef } = React
const tabs = { staff: '数字员工', plugin: '功能插件', mine: '我的插件', data: '数据底座' }
const empty = {
  staff: '暂无上架的数字员工',
  plugin: '暂无上架的功能插件',
  mine: '暂无开发副本',
  data: '暂无上架的数据底座',
}
const pageSize = 12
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
function Summary({ modal, close, execute, blocked }) {
  const { updates, added, failed } = modal
  return (
    <Modal title="技能更新" close={close}>
      {!updates.length && !failed.length && !modal.blockedRows.length && <strong>全部技能都是最新版</strong>}
      <p>
        新增 {added.length} 项 · 可更新 {updates.length} 项 · 未能确认 {failed.length} 项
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
      {updates.map((r) => (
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
      {updates.length > 0 && <p>更新会替换当前 DSH 中的插件代码，可能需要重启。</p>}
      <footer>
        <button onClick={close}>关闭</button>
        {updates.length > 0 && (
          <button
            disabled={blocked}
            className="primary"
            onClick={() => execute(updates.map((row) => ({ row, action: '更新' })))}
          >
            全部更新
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
          className={action === '更新' && rows.length ? 'primary' : ''}
          disabled={blocked || !rows.length}
          title={rows.length ? action + '本栏全部符合条件的 ' + rows.length + ' 项，不受筛选和分页影响' : '本栏暂无可' + action + '的项目'}
          onClick={() => open({ type: 'bulk', action, rows })}
        >
          一键{action}{rows.length > 0 && '（' + rows.length + '）'}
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
  const { store, pageState, devCopies, operations } = session
  const [tab, setTab] = useState(pageState.tab)
  const [q, search] = useState(pageState.q)
  const [status, select] = useState(pageState.status)
  const [page, go] = useState(pageState.page)
  const [modal, open] = useState(null)
  const state = React.useSyncExternalStore(store.subscribe, store.read)
  const [copies, setCopies] = useState([...devCopies.values()])
  const notice = React.useSyncExternalStore(operations.subscribe, operations.read)
  const busy = Boolean(notice?.busy)
  const [note, report] = useState('')
  const [manual, setManual] = useState(false)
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
    reset()
    close()
    report('')
  }
  function edit(copy, replace = false) {
    if (!replace && devCopies.has(copy.name)) {
      open({ type: 'replace', copy })
      return
    }
    switchTo('mine')
    devCopies.set(copy.name, copy)
    setCopies([...devCopies.values()])
    report(
      copy.fresh || (copy.base && !copy.changes)
        ? '已创建副本。请下载源码到本机保存，关闭 DSH 后会话副本将清空。'
        : '已读取 ' + copy.name + '。仅保留在本次会话，原目录不会被修改。',
    )
  }
  async function checkUpdates() {
    if (manual || operations.read()?.busy) return
    close()
    report('')
    setManual(true)
    const result = await store.refresh('manual')
    if (!mounted.current) return
    setManual(false)
    if (result) open(result)
  }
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
  const blocked = busy || !state.verified || manual
  const justLocal = state.bundles.filter(
    (b) => b.installed && local(b) && b.name.startsWith('@yesgo-dsh/') && b.name !== id,
  )
  const drafts = justLocal.map((b) => ({
    name: b.name,
    title: b.name.slice('@yesgo-dsh/'.length),
    current: b.version,
    status: '本地链接',
    description: '本地链接的开发副本，不参与正式更新。',
    isLink: true,
  }))
  for (const copy of copies) {
    const entry = {
      name: copy.name,
      title:
        state.items.find((i) => i.name === copy.name)?.title ||
        copy.title ||
        copy.name.slice('@yesgo-dsh/'.length),
      current: copy.version,
      copy,
      status: copy.fresh
        ? '新建模板'
        : copy.changes
          ? '改动 ' + copy.changes.length + ' 项'
          : copy.base
            ? '开发副本'
            : '已选择',
      description:
        (copy.base ? '基于 v' + copy.base.version + ' · ' + copy.base.commit.slice(0, 7) + ' · ' : '') +
        Object.keys(copy.contents).length +
        ' 个文件' +
        (copy.base && state.items.some((i) => i.name === copy.name && i.version !== copy.base.version)
          ? '。目录版本已变化，交付前请核对差异。'
          : '。仅保留在本次会话。'),
    }
    drafts.push(entry)
  }
  const counts = (key) => (key === 'mine' ? drafts.length : state.rows.filter((r) => r.kind === key).length)
  const rows = tab === 'mine' ? drafts : state.rows.filter((r) => r.kind === tab)
  const filtered = rows.filter(
    (r) =>
      matchesStatus(r, status) &&
      [r.title, r.name, r.description].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    current = Math.min(page, pages)
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const updates = state.rows.filter((r) => r.action === '更新' || r.lastUpdate)
  const details = (row) => open({ type: 'detail', row })
  const confirm = (row, action) => open({ type: 'confirm', row, action })
  function execute(requests) {
    if (blocked || !store.read().verified || operations.read()?.busy) return
    close()
    operations.run(requests)
  }
  function buttons(row, detail = false) {
    if (row.copy)
      return (
        <>
          {detail && (
            <button
              onClick={() => {
                devCopies.delete(row.name)
                setCopies([...devCopies.values()])
                close()
              }}
            >
              移出列表
            </button>
          )}
          <button onClick={() => downloadSource(row.copy)}>下载源码</button>
          <button className="primary" onClick={() => open({ type: 'export', row })}>
            导出
          </button>
        </>
      )
    if (row.isLink) return null
    const pending = busy && notice.name === row.name ? notice.action : null
    const applying = pending && pending !== '卸载'
    const { primary, canApply, canRemove, canEdit } = cardActions(row, blocked || !state.rows.includes(row))
    return (
      <>
        <button
          disabled={!canApply}
          aria-busy={Boolean(applying)}
          className={canApply || applying ? 'primary' : ''}
          onClick={() => confirm(row, primary)}
        >
          {applying ? pending + '中' : primary}
        </button>
        {detail && row.canEnable && row.action === '更新' && (
          <button disabled={!canApply} onClick={() => confirm(row, '启用')}>启用</button>
        )}
        <button disabled={!canRemove} aria-busy={pending === '卸载'} onClick={() => confirm(row, '卸载')}>
          {pending === '卸载' ? '卸载中' : '卸载'}
        </button>
        <button
          disabled={!canEdit}
          title={!row.withdrawn && !row.sources ? '暂无可编辑的源码' : undefined}
          onClick={() => open({ type: 'create', row })}
        >
          编辑
        </button>
      </>
    )
  }
  const row =
    modal?.type === 'detail' && !modal.row.copy && !modal.row.isLink
      ? (state.rows.find((x) => x.name === modal.row.name) ?? modal.row)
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
        <div className="ym-updates">
          <button className="primary" onClick={checkUpdates} disabled={busy || manual} aria-busy={manual}>
            {manual ? '检查中…' : '技能更新'}
            {updates.length > 0 && <b>{updates.length}</b>}
          </button>
          {updates.length > 0 && !modal && (
            <div className="ym-hover">
              <section>
                <strong>有 {updates.length} 个插件可更新</strong>
                {updates.map((r) => (
                  <div key={r.name} className="ym-version">
                    <span>{r.title}</span>
                    <small>
                      {r.current} → {r.version}
                    </small>
                  </div>
                ))}
                <p>
                  {state.error || updates.some((r) => r.lastUpdate) || !state.verified
                    ? '上次检查结果，请重试'
                    : '点击「技能更新」后选择「更新」或「全部更新」'}
                </p>
              </section>
            </div>
          )}
        </div>
      </header>
      <nav>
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
          <label>
            <Icon name="search" />
            <input
              aria-label="搜索"
              type="search"
              value={q}
              onChange={(e) => navigate(e.target.value, search)}
              placeholder={'搜索' + tabs[tab] + '名称、描述或包名'}
            />
          </label>
          <StatusFilter
            value={status}
            options={statusOptions(tab, rows)}
            onSelect={(value) => navigate(value, select)}
          />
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
              {state.verified && <Import items={state.items} onRead={edit} report={report} />}
            </>
          )}
        </div>
      )}
      {(state.error || note) && (
        <div className="ym-note" role="status">
          {state.error || note}
          {state.error ? (
            <button disabled={busy || manual} onClick={checkUpdates}>
              重试
            </button>
          ) : (
            <button aria-label="关闭提示" onClick={() => report('')}>
              <Icon name="close" />
            </button>
          )}
        </div>
      )}
      {notice && !modal && <OperationNotice notice={notice} dismiss={operations.dismiss} />}
      <main ref={body}>
        {filtered.length > 0 ? (
          <div className="ym-grid">
            {visible.map((r) => (
              <article key={r.name + Boolean(r.copy)}>
                <button className="ym-face" onClick={() => details(r)} aria-label={'查看' + r.title + '详情'}>
                  <span className="ym-icon">
                    <Icon name={r.name === '@yesgo-dsh/brand' ? 'brand' : tab} size={22} />
                  </span>
                  <span className="ym-name">
                    <strong title={r.title}>{r.title}</strong>
                    <small>v{r.current || r.version}</small>
                  </span>
                  <span className="ym-state" data-status={cardStatus(r)}>{cardStatus(r)}</span>
                </button>
                <p>{r.description}</p>
                <footer className="ym-actions">
                  {buttons(r)}
                  <button onClick={() => details(r)}>详情</button>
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
              <p>新建插件，或从「功能插件」选择「编辑」。下载源码并在本机修改后，选择源码目录导出交付包。</p>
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
          <p>{row.description}</p>
          <code>{row.name}</code>
          <p>
            {row.status}　{row.current && '本机 v' + row.current}　
            {row.version && !row.withdrawn && '目录 v' + row.version}
          </p>
          {row.canEnable && <p>当前插件已停用，启用后即可使用，无需重新安装。</p>}
          {row.status === '旧包冲突' && <p>先备份品牌配置，在 DSH 中卸载旧包后再安装。</p>}
          {!row.isLink && <footer>{buttons(row, true)}</footer>}
        </Modal>
      )}
      {modal?.type === 'create' && (
        <Modal title={row ? '编辑 · ' + row.title : '新建插件'} close={close}>
          <Create row={row} items={state.items} bundles={state.bundles} onRead={edit} />
        </Modal>
      )}
      {modal?.type === 'replace' && (
        <Modal title="替换同名开发副本？" close={close}>
          <code>{modal.copy.name}</code>
          <p>当前列表已有同名副本。替换后无法恢复原会话副本，请先下载保存。本机文件和已安装插件不会改变。</p>
          <footer>
            <button onClick={close}>取消</button>
            <button className="primary" onClick={() => edit(modal.copy, true)}>
              确认替换
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'export' && (
        <Modal title={'导出 ' + row.name} close={close}>
          <Delivery copy={row.copy} close={close} />
        </Modal>
      )}
      {modal?.type === 'confirm' && (
        <Modal title={'确认' + modal.action + '「' + row.title + '」'} close={close}>
          <code>{row.name}</code>
          <p>
            {modal.action === '卸载'
              ? '将从当前 DSH 配置中移除 v' + row.current
              : modal.action === '启用'
                ? '将启用已安装的 v' + row.current + '，插件可以在本机运行代码。'
                : '目标版本 v' + row.version + '，插件可以在本机运行代码。'}
          </p>
          <footer>
            <button onClick={close}>取消</button>
            <button className="primary" disabled={blocked} onClick={() => execute([modal])}>
              确认{modal.action}
            </button>
          </footer>
        </Modal>
      )}
      {modal?.type === 'summary' && (
        <Summary modal={modal} close={close} execute={execute} blocked={blocked} />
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
    operations: createOperations(ctx.remote.pluginManager, store),
    pageState: {
      tab: 'plugin',
      q: '',
      status: '',
      page: 1,
      scroll: 0,
    },
    devCopies: new Map(),
  }
  ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: id }, () => <Page ctx={ctx} session={session} />),
  )
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id, order: 5, label: () => '技能市场' }, Icon),
  )
}
plugin = { inject: ['slots', 'layout', 'remote', 'remote.pluginManager'], apply }
