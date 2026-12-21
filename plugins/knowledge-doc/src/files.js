import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { legacySheet } from './legacy.js'
import { extension, office, mime, maxBytes, maxText } from '../shared/document.js'

export function encode(bytes) {
  let data = ''
  for (let i = 0; i < bytes.length; i += 32768) data += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(data)
}
export const decode = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
export const fileURL = (doc) =>
  URL.createObjectURL(
    new Blob([decode(doc.base64)], { type: mime[extension(doc.name)] || 'application/octet-stream' }),
  )
export function download(doc) {
  const a = document.createElement('a')
  a.href = fileURL(doc)
  a.download = doc.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
function xml(bytes) {
  const text = strFromU8(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('不能加载含外部声明的文档')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw Error('无法解析 Office 文档')
  return doc
}
const find = (node, name) => Array.from(node.getElementsByTagNameNS('*', name))
const joined = (node) =>
  find(node, 't')
    .map((t) => t.textContent)
    .join('')
function sheets(zip) {
  if (!zip['xl/workbook.xml']) return []
  const book = xml(zip['xl/workbook.xml'])
  const rels = zip['xl/_rels/workbook.xml.rels']
  const links = new Map(
    rels ? find(xml(rels), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]) : [],
  )
  return find(book, 'sheet')
    .map((s, i) => {
      const rel = s.getAttribute('r:id') ?? Array.from(s.attributes).find((a) => a.localName === 'id')?.value
      const path = links.get(rel)
      return {
        path: path
          ? path.startsWith('/')
            ? path.slice(1)
            : 'xl/' + path
          : 'xl/worksheets/sheet' + (i + 1) + '.xml',
        title: s.getAttribute('name'),
        hidden: ['hidden', 'veryHidden'].includes(s.getAttribute('state')),
      }
    })
    .filter((s) => !s.hidden)
}
function asCell(node, strings) {
  const kind = node.getAttribute('t')
  const val = find(node, 'v')[0]?.textContent ?? ''
  const value = kind === 's' ? (strings[Number(val)] ?? '') : kind === 'inlineStr' ? joined(node) : val
  const formula = !!find(node, 'f').length
  return {
    label: node.getAttribute('r') || '单元格',
    value,
    readonly: formula,
    set(text) {
      if (formula) throw Error('公式单元格只读')
      const make = (tag) => node.ownerDocument.createElementNS(node.namespaceURI, tag)
      if ((!kind || kind === 'n') && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(text) && text.length <= 15) {
        const v = make('v')
        v.textContent = text
        node.replaceChildren(v)
        node.setAttribute('t', 'n')
      } else {
        const container = make('is'),
          t = make('t')
        t.textContent = text
        t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
        container.appendChild(t)
        node.replaceChildren(container)
        node.setAttribute('t', 'inlineStr')
      }
    },
  }
}
function asParagraph(node, i) {
  const runs = find(node, 't')
  return {
    label: String(i + 1),
    value: joined(node),
    set(text) {
      // Keep the original runs and their formatting. Split edited text at the old run boundaries.
      let pos = 0
      runs.forEach((t, j) => {
        const end = j === runs.length - 1 ? text.length : pos + t.textContent.length
        t.textContent = text.slice(pos, end)
        t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
        pos = end
      })
    },
  }
}
export function openOffice(bytes, ext) {
  if (ext === 'xls') {
    const sheet = legacySheet(bytes)
    return {
      ...sheet,
      save(edits) {
        const { file, body } = sheet.save(edits)
        return { base64: encode(file), body }
      },
    }
  }
  let expanded = 0,
    count = 0
  const zip = unzipSync(bytes, {
    filter: (f) => {
      expanded += f.originalSize
      if (
        expanded > 48 * 1024 * 1024 ||
        ++count > 4000 ||
        /^(\/|[a-z]:)|\\|(^|\/)(\.{1,2}|__proto__)(\/|$)/i.test(f.name)
      )
        throw Error('压缩包结构异常或解压后超过 48 MB')
      return true
    },
  })
  const excel = ext === 'xlsx'
  const strings =
    excel && zip['xl/sharedStrings.xml'] ? find(xml(zip['xl/sharedStrings.xml']), 'si').map(joined) : []
  const plans = excel
    ? sheets(zip)
    : ext === 'docx'
      ? [{ title: '正文', path: 'word/document.xml' }]
      : Object.keys(zip)
          .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
          .map((path, i) => ({ path, title: '第 ' + (i + 1) + ' 页' }))
  if (!plans.length) throw Error('未找到可预览的页面或工作表')
  const pages = plans.map(({ title, path }) => {
    if (!zip[path]) throw Error('Office 文件缺少正文，请重新导出')
    const doc = xml(zip[path])
    const hidden = (n) => ['1', 'true'].includes(n.getAttribute('hidden'))
    const hiddenCols = excel
      ? find(doc, 'col')
          .filter(hidden)
          .map((c) => [Number(c.getAttribute('min')), Number(c.getAttribute('max'))])
      : []
    const visible = (c) => {
      const letters = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0] ?? ''
      const index = [...letters].reduce((n, s) => 26 * n + s.charCodeAt(0) - 64, 0)
      return !hiddenCols.some(([start, end]) => start <= index && index <= end)
    }
    const rows = excel
      ? find(doc, 'row')
          .filter((r) => !hidden(r))
          .map((r) =>
            find(r, 'c')
              .filter(visible)
              .map((c) => asCell(c, strings)),
          )
      : find(doc, 'p')
          .filter((p) => find(p, 't').length)
          .map((p, i) => [asParagraph(p, i)])
    return { title, path, doc, rows: rows.filter((row) => row.length) }
  })
  const body = pages
    .map((p) => {
      const lines = p.rows
        .map((row) => row.map((c) => c.value).join('\t'))
        .join('\n')
        .trim()
      return lines && (excel || ext === 'pptx') ? '【' + p.title + '】\n' + lines : lines
    })
    .join('\n\n')
    .trim()
  if (body.length > maxText) throw Error('可引用正文过长，请拆分文档')
  return {
    pages,
    body,
    excel,
    save(edits) {
      const files = { ...zip }
      const dirty = new Set()
      for (const [cell, value] of edits) {
        if (cell.value === value) continue
        cell.set(value)
        dirty.add(cell)
      }
      for (const page of pages)
        if (page.rows.some((row) => row.some((cell) => dirty.has(cell))))
          files[page.path] = strToU8(new XMLSerializer().serializeToString(page.doc))
      const next = zipSync(files)
      if (next.length > maxBytes) throw Error('文件超过 32 MB')
      const check = openOffice(next, ext)
      pages.forEach((page, i) =>
        page.rows.forEach((row, j) =>
          row.forEach((cell, k) => {
            if (dirty.has(cell) && check.pages[i].rows[j][k].value !== edits.get(cell))
              throw Error('编辑校验未通过，请下载原件核对')
          }),
        ),
      )
      return { body: check.body, base64: encode(next) }
    },
  }
}
export async function prepare(file, folder) {
  if (file.size > maxBytes) throw Error('文件超过 32 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const ext = extension(file.name)
  const body = office.includes(ext) ? openOffice(bytes, ext).body : ''
  return { name: file.name, folder, base64: encode(bytes), body }
}
