import { strToU8 } from 'fflate'
import { Icon } from './icons.jsx'
import { saveZip } from './create.jsx'
import { draft, sourceFiles } from './drafts.js'

export function Import({ onRead, report, items }) {
  return (
    <label className="ym-btn">
      <Icon name="plus" />
      选择源码目录
      <input
        type="file"
        ref={(el) => {
          if (el) el.webkitdirectory = true
        }}
        multiple
        onChange={async (e) => {
          const files = [...e.target.files]
          e.target.value = ''
          if (!files.length) return
          try {
            onRead(await draft(files, items))
          } catch (err) {
            report(err.message)
          }
        }}
      />
    </label>
  )
}
export function Delivery({ copy, close }) {
  const [notes, setNotes] = React.useState('')
  const [base, setBase] = React.useState(copy.base?.version ?? (copy.fresh ? '新建' : ''))
  const [checked, setChecked] = React.useState(false)
  const files = Object.keys(copy.contents)
  function download() {
    const meta = {
      name: copy.name,
      version: copy.version,
      base: base.trim(),
      commit: copy.base?.commit,
      changes: copy.changes,
      notes: notes.trim(),
      exportedAt: new Date().toISOString(),
    }
    const extra = { 'yesgo-delivery.json': strToU8(JSON.stringify(meta, null, 2)) }
    saveZip(copy.name.split('/')[1] + '-delivery-' + Date.now(), { ...sourceFiles(copy), ...extra })
    close()
  }
  return (
    <>
      <p>从已选择的文件导出，修改源码后请重新选择目录。压缩包另附交付说明。</p>
      <details>
        <summary>
          查看 {files.length} 个文件 · 已跳过 {copy.skipped} 个文件
        </summary>
        <pre>{files.join('\n')}</pre>
      </details>
      {copy.base && <code>基础提交 {copy.base.commit.slice(0, 12)}</code>}
      {copy.changes && (
        <details open>
          <summary>文件变化 · {copy.changes.length}</summary>
          <pre>{copy.changes.join('\n') || '与基础版本一致'}</pre>
        </details>
      )}
      <label>
        基础版本或提交号
        <input
          readOnly={!!copy.base}
          value={base}
          onChange={(e) => setBase(e.target.value)}
          placeholder="首次开发请填“新建”"
        />
      </label>
      <label>
        修改说明与测试结果
        <textarea rows="3" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />{' '}
        已检查文件内容，确认不包含密钥或业务数据
      </label>
      <button className="primary" disabled={!checked || !base.trim() || !notes.trim()} onClick={download}>
        导出源码 ZIP
      </button>
    </>
  )
}
