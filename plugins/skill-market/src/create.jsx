import { starter, fromRelease, sourceFiles } from './drafts.js'
import { zipSync } from 'fflate'
import { id } from './market.js'
const cache = __CACHE__

export function saveZip(filename, files) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([zipSync(files, { level: 1 })], { type: 'application/zip' }))
  link.download = filename + '.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
export function downloadSource(copy) {
  saveZip(copy.name.split('/')[1] + '-' + copy.version + '-source', sourceFiles(copy))
}
export function Create({ row, items, bundles, onRead }) {
  const [title, setTitle] = React.useState('')
  const [slug, setSlug] = React.useState('')
  const [error, report] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [version, select] = React.useState(
    row?.sources?.[row.current] ? row.current : row?.history.findLast((v) => row.sources[v]),
  )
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
      if (row) copy = await fromRelease(row, version, cache)
      else {
        copy = starter(
          slug,
          title,
          Uint8Array.from(atob(cache[__LOGO__]), (c) => c.charCodeAt(0)),
        )
        if (copy.name === id || [...items, ...bundles].some((x) => x.name === copy.name))
          throw Error('同名插件已存在，请从插件详情创建副本或换一个名称')
      }
      if (active.current) onRead(copy)
    } catch (e) {
      if (active.current) report(e.message)
    } finally {
      if (active.current) setBusy(false)
    }
  }
  return (
    <>
      {row ? (
        <>
          <p>{row.name} · 选择已发布的源码版本。创建副本不会替换当前安装。</p>
          <label>
            基础版本　
            <select value={version} onChange={(e) => select(e.target.value)} disabled={busy}>
              {row.history
                .filter((v) => row.sources[v])
                .map((v) => (
                  <option key={v} value={v}>
                    v{v}
                    {v === row.current ? '（本机）' : ''}
                    {v === row.version ? '（目录）' : ''}
                  </option>
                ))}
            </select>
          </label>
          <code>提交 {row.sources[version].commit.slice(0, 12)}</code>
        </>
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
        </>
      )}
      <p>在「我的插件」下载源码，解压并编辑，再选择修改后的目录交付。</p>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={create}>
        {busy ? '正在校验源码…' : row ? '创建开发副本' : '生成模板'}
      </button>
    </>
  )
}
