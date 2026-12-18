import { zipSync, strToU8 } from 'fflate'
import { Icon } from './icons.jsx'
import { draft } from './drafts.js'

export function Import({ onRead, report }) {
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
            onRead(await draft(files))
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
  const [base, setBase] = React.useState('')
  const [checked, setChecked] = React.useState(false)
  const files = Object.keys(copy.contents)
  function download() {
    const meta = {
      name: copy.name,
      version: copy.version,
      base: base.trim(),
      notes: notes.trim(),
      exportedAt: new Date().toISOString(),
    }
    const extra = { 'yesgo-delivery.json': strToU8(JSON.stringify(meta, null, 2)) }
    const data = zipSync({ ...copy.contents, ...extra }, { level: 1 })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/zip' }))
    link.download = copy.name.split('/')[1] + '-' + Date.now() + '.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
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
      <label>
        基础版本或提交号
        <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="首次开发请填“新建”" />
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
