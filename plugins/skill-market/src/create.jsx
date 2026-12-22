import { starter, fromRelease } from './drafts.js'
import { id } from './market.js'
import { Icon } from './icons.jsx'
const cache = __CACHE__

export function Create({ row, store, onRead, onUpdate }) {
  const [title, setTitle] = React.useState('')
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
  async function create() {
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
        copy = starter(
          slug,
          title,
          Uint8Array.from(atob(cache[__LOGO__]), (c) => c.charCodeAt(0)),
        )
        if (copy.name === id || [...items, ...bundles].some((x) => x.name === copy.name))
          throw Error('同名插件已存在，请从插件详情创建副本或换一个名称')
      }
      if (active.current) await onRead(copy)
    } catch (e) {
      if (active.current) report(row && (e instanceof TypeError || e.name === 'TimeoutError')
        ? '复制没有完成，请检查网络后再试。'
        : e.message)
    } finally {
      if (active.current) setBusy(false)
    }
  }
  return (
    <>
      {row ? (
        <p className="ym-copy-intro">
          确认后，最新版会自动复制到「我的插件」，不会影响正在使用的插件。
          点「开始编辑」，告诉开发兔你想改什么。改好后点「导出」，把压缩包交给负责人审核。
        </p>
      ) : (
        <>
          <label>
            插件名称
            <input
              value={title}
              maxLength={60}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如 客户助手"
            />
          </label>
          <label>
            包名后缀
            <input
              value={slug}
              maxLength={48}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="customer-helper"
            />
          </label>
          <code>@yesgo-dsh/{slug || '…'}</code>
          <p>生成带 YesGo 图标的基础插件模板，不会注册包名、安装或发布。</p>
          <p>在「我的插件」点「开始编辑」，告诉开发兔你想做什么。</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy} aria-busy={busy} onClick={create}>
        {row && <Icon name="copy" size={16} />}
        {row ? (busy ? '正在复制最新版…' : '复制到「我的插件」') : '生成模板'}
      </button>
    </>
  )
}
