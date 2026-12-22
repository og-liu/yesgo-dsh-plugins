import { starter, fromRelease, releaseName, validDirectory } from './drafts.js'
import { id } from './market.js'
import { Icon } from './icons.jsx'
const cache = __CACHE__

export function Create({ row, store, copies, onRead, onUpdate }) {
  const [title, setTitle] = React.useState('')
  const [idea, setIdea] = React.useState('')
  const [slug, setSlug] = React.useState('')
  const [error, report] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const active = React.useRef(true)
  React.useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  async function create(start = false) {
    if (busy) return
    setBusy(true)
    report('')
    try {
      let copy
      if (row) {
        // The dialog may have been open while a new release was published.
        const refreshed = await store.refresh('manual')
        if (!active.current) return
        if (!refreshed) throw Error('暂时查不到最新版，请检查网络后重试。')
        const latest = store.read().rows.find((item) => item.name === row.name)
        if (!latest || latest.withdrawn) throw Error('这个插件已下架，暂时无法复制。')
        if (latest.action === '更新') return onUpdate(latest)
        copy = await fromRelease(latest, cache)
      } else {
        const { items, bundles } = store.read()
        if (slug.trim() && !validDirectory(slug.trim())) throw Error('请换一个有效的插件英文名，或留到导出时填写。')
        const suffix = slug.trim() || 'plugin-' + crypto.getRandomValues(new Uint32Array(2)).join('-')
        copy = starter(suffix, title, Uint8Array.from(atob(cache[__LOGO__]), (c) => c.charCodeAt(0)), idea)
        if (copy.name === id || [...items, ...bundles, ...copies].some(x => releaseName(x) === copy.name))
          throw Error('这个插件英文名已经在用，请换一个。')
      }
      if (active.current) await onRead(copy, start)
    } catch (e) {
      if (active.current) report(row && (e instanceof TypeError || e.name === 'TimeoutError')
        ? '复制没有完成，请检查网络后重试。'
        : e.message)
    } finally {
      if (active.current) setBusy(false)
    }
  }
  if (row) return (
    <>
      <p className="ym-copy-intro">
        确认后，最新版会自动复制到「我的插件」，不会影响正在使用的插件。
        点「开始编辑」，告诉开发兔你想改什么。改好后点「导出」，把压缩包交给负责人审核。
      </p>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy} aria-busy={busy} onClick={() => create()}>
        <Icon name="copy" size={16} />
        {busy ? '正在复制最新版…' : '复制到「我的插件」'}
      </button>
    </>
  )
  return (
    <form className="ym-new" onSubmit={event => { event.preventDefault(); create(true) }}>
      <p>先给插件起个名字。开发兔会和你商量第一版做什么，等你确认后再动手。</p>
      <label>
        插件名称
        <input required value={title} maxLength={60} onChange={e => setTitle(e.target.value)}
          placeholder="例如 客户回访助手" />
      </label>
      <label>
        想让它做什么？<small>选填</small>
        <textarea value={idea} maxLength={300} rows={3} onChange={e => setIdea(e.target.value)}
          placeholder="例如 每天列出需要回访的客户，点一下就能记下回访结果。" />
      </label>
      <details>
        <summary>插件英文名<small>选填，留空让开发兔帮你起名</small></summary>
        <label>
          <input aria-label="插件英文名" value={slug} maxLength={48} spellCheck={false}
            onChange={e => setSlug(e.target.value)} placeholder="例如 customer-followup" />
          <small>用作插件标识和仓库目录名，可用小写英文字母、数字和短横线。</small>
        </label>
      </details>
      <p className="ym-new-note">草稿保存在「我的插件」，初始版本为 v0.1.0。想法会填入对话框，发送前可以修改。请勿填写客户资料或密码。</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy || !title.trim()} onClick={() => create()}>仅保存草稿</button>
        <button type="submit" className="primary" disabled={busy || !title.trim()} aria-busy={busy}>
          <Icon name="mine" size={16} />创建并开始开发
        </button>
      </footer>
    </form>
  )
}
