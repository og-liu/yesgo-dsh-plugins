import { strToU8, zipSync } from 'fflate'
import { Icon } from './icons.jsx'
import { draft, exportDirectory, exportSuffix, fileChanges, releaseName, safePath, sourceFiles, validDirectory } from './drafts.js'

export async function workspace(action, params = {}) {
  let response
  try {
    response = await fetch('/yesgo-skill-market/workspace', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-YesGo-Market': '1' },
      body: JSON.stringify({ action, params }),
    })
  } catch {
    throw Error('与本机 DSH 的连接中断，请刷新页面后重试。')
  }
  if (response.status === 401) throw Error('登录已失效，请重新打开本机 DSH。')
  if (response.status === 403) throw Error('请在这台电脑的 DSH 中操作插件副本。')
  if ([404, 405].includes(response.status) || response.headers.get('content-type')?.includes('text/html'))
    throw Error('DSH 还没有加载新版技能市场，请重启 DSH 后再试。')
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.result === undefined)
    throw Error(body?.error || '无法读取本机副本，请刷新页面后重试。')
  return body.result
}

function encode(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}

export function saveCopy(copy, title) {
  const files = Object.fromEntries(Object.entries(copy.contents).map(([path, bytes]) => [path, encode(bytes)]))
  return workspace('create', { name: copy.name, title, base: copy.base, fresh: copy.fresh, idea: copy.idea, files })
}

export async function prepareExport(copy, items) {
  // Confirm and download the same snapshot, even if the editor keeps working.
  const { files, skipped, revision, exportDirectory: saved } = await workspace('export', { id: copy.id })
  const contents = Object.create(null)
  for (const [path, data] of Object.entries(files)) {
    if (!safePath(path)) throw Error('文件名不受支持，请检查副本文件夹。')
    contents[path] = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  }
  const pkg = JSON.parse(new TextDecoder().decode(contents['package.json']))
  const base = copy.base
  const item = items.find((item) => item.name === copy.name)
  const directory = exportDirectory(pkg, item, { ...copy, exportDirectory: saved || copy.exportDirectory })
  const original = base && item?.sources?.[base.version]
  const changes = original && original.commit === base.commit ? await fileChanges(contents, original) : undefined
  const meta = {
    name: copy.name, version: pkg.version, base: base?.version, commit: base?.commit,
    ...(copy.fresh ? { kind: 'new', title: copy.title } : {}),
    changes,
  }
  return { contents, meta, directory, suffix: exportSuffix(pkg.version), revision, skipped }
}

export async function exportCopy(copy, info, directory) {
  const { contents, meta, revision } = info
  if (info.directory ? directory !== info.directory : !copy.fresh || !validDirectory(directory))
    throw Error('请检查插件英文名。')
  const filename = directory + info.suffix
  const bundle = sourceFiles({ contents, base: copy.base })
  const release = copy.fresh ? { releaseName: releaseName({ ...copy, exportDirectory: directory }) } : {}
  bundle['yesgo-delivery.json'] = strToU8(JSON.stringify({ ...meta, ...release, directory, exportedAt: new Date().toISOString() }, null, 2))
  if (!info.directory) await workspace('name', { id: copy.id, directory })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([zipSync(bundle, { level: 1 })], { type: 'application/zip' }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  // A generated ZIP is not proof that the user kept the download.
  await workspace('exported', { id: copy.id, revision }).catch(() => {})
  return filename
}

export function Import({ onRead, report, items }) {
  return (
    <label className="ym-btn">
      <Icon name="folder" />
      导入已有插件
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
            await onRead(await draft(files, items))
          } catch (err) {
            report(err.message)
          }
        }}
      />
    </label>
  )
}
