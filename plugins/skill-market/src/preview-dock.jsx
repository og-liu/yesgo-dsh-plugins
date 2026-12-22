import { workspace } from './develop.jsx'
import { Icon } from './icons.jsx'
import css from './preview-dock.css'

const { useEffect, useRef, useState } = React

export function PreviewDock({ sessionId, useSession, useProjection, remote }) {
  const preset = useProjection('agentPreset')
  const running = useSession(s => s.running)
  if (preset !== 'dev-rabbit' || running || !sessionId) return null
  return <PreviewCard key={sessionId} sessionId={sessionId} remote={remote} />
}

function PreviewCard({ sessionId, remote }) {
  const [card, setCard] = useState(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const locked = useRef(false)
  useEffect(() => {
    let disposed = false
    let request = 0
    async function refresh() {
      if (locked.current) return
      const seq = ++request
      const next = await workspace('previewCard', { sessionId }).catch(() => null)
      if (!disposed && !locked.current && seq === request) setCard(next)
    }
    refresh()
    const off = remote.$on('plugin-manager/changed', refresh)
    return () => {
      disposed = true
      if (typeof off === 'function') off()
    }
  }, [sessionId, remote])

  if (!card) return null
  async function update() {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const { restart, interrupted } = await workspace('updatePreview', { sessionId, token: card.token })
      setResult(interrupted ? '请重启 DSH，再到「我的插件」点「预览」。'
        : restart ? '请重启 DSH，让新预览生效。' : '预览已更新，打开插件查看效果。')
    } catch (e) {
      setError(e.message)
      locked.current = false
    } finally {
      setBusy(false)
    }
  }
  const icon = error ? 'alert' : result ? 'check' : 'preview'
  return (
    <div className="ym-preview-dock">
      <style>{css}</style>
      <section aria-label="插件预览" aria-busy={busy}>
        <span className="ym-preview-icon" data-icon={icon}><Icon name={icon} size={20} /></span>
        <div className="ym-preview-copy" aria-live="polite">
          <div className="ym-preview-title">
            <strong title={card.title}>{card.title}</strong>
            <span>v{card.version}</span>
          </div>
          {error || result || (busy ? '正在加载最新改动…' : '有新改动，预览尚未更新')}
        </div>
        {!result && <button type="button" className="ym-preview-update" disabled={busy} onClick={update}>
          <Icon name="sync" size={15} />{busy ? '更新中…' : '更新预览'}
        </button>}
        <button type="button" className="ym-preview-close" aria-label="关闭预览提示" disabled={busy} onClick={() => {
          locked.current = true
          setCard(null)
        }}><Icon name="close" size={16} /></button>
      </section>
    </div>
  )
}
