import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { csv, parseSheet, templateRows } from '../shared/sheet.js'
import { check, PurchaseError } from '../shared/domain.js'

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const xml = (s) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s)
const link = (type, target) =>
  xml(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rel +
      '/' +
      type +
      '" Target="' +
      target +
      '"/></Relationships>',
  )
export function workbook() {
  const data = templateRows
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map((v, j) => {
            const ref = String.fromCharCode(65 + j) + (i + 1)
            if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`
            const text = v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
            return `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`
          })
          .join('') +
        '</row>',
    )
    .join('')
  return zipSync({
    '[Content_Types].xml': xml(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    ),
    '_rels/.rels': link('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml': xml(
      '<workbook xmlns="' +
        ns +
        '" xmlns:r="' +
        rel +
        '"><sheets><sheet name="采购清单" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': link('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': xml(
      '<worksheet xmlns="' +
        ns +
        '"><cols><col min="1" max="6" width="22" customWidth="1"/></cols><sheetData>' +
        data +
        '</sheetData></worksheet>',
    ),
  })
}
export function download() {
  const url = URL.createObjectURL(
    new Blob([workbook()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  )
  const a = document.createElement('a')
  try {
    a.href = url
    a.download = '联盟采购-采购清单模板.xlsx'
    a.hidden = true
    document.body.appendChild(a)
    a.click()
  } catch {
    throw new PurchaseError('模板下载失败，请检查浏览器下载设置后重试')
  } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
}
function doc(bytes) {
  const text = strFromU8(bytes)
  check(!/<!DOCTYPE/i.test(text), '不支持此 XML 类型')
  const document = new DOMParser().parseFromString(text, 'application/xml')
  check(!document.querySelector('parsererror'), '无法读取工作表')
  return document
}
const find = (node, tag) => [...node.getElementsByTagNameNS('*', tag)]
const joinText = (node) =>
  find(node, 't')
    .map((t) => t.textContent)
    .join('')
export function sheet(bytes) {
  let size = 0
  const zip = unzipSync(bytes, {
    filter: (f) => {
      if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(f.name)) return false
      size += f.originalSize
      check(size <= 24 * 1024 * 1024, '解压后清单超过 24 MB，请分批上传')
      return true
    },
  })
  const sheetName = Object.keys(zip)
    .filter((p) => p.startsWith('xl/worksheets/'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))[0]
  check(sheetName, '未找到工作表，请另存为 XLSX 或 CSV')
  const strings = zip['xl/sharedStrings.xml']
    ? find(doc(zip['xl/sharedStrings.xml']), 'si').map(joinText)
    : []
  const rows = find(doc(zip[sheetName]), 'row')
  check(rows.length <= 3000, '清单行数过多，请拆分文件')
  return rows.map((row) => {
    const cells = []
    for (const cell of find(row, 'c')) {
      const ref = cell.getAttribute('r')?.toUpperCase().match(/^[A-Z]+/)?.[0]
      const index = ref ? [...ref].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1 : cells.length
      const type = cell.getAttribute('t')
      const v = find(cell, 'v')[0]?.textContent?.trim() ?? ''
      check(!find(cell, 'f').length && type !== 'e', '清单含公式或错误，请先粘贴为值')
      let value = type === 'inlineStr' ? joinText(cell) : v
      // Empty shared-string cells have no index. Number('') would copy the first string into them.
      if (type === 's' && v) {
        check(/^\d+$/.test(v) && Number(v) < strings.length, '工作表文字缺失，请重新另存为 XLSX 或 CSV')
        value = strings[Number(v)]
      }
      if (index >= 256 && !value) continue
      check(index < 256, '清单列数超过 256，请使用模板')
      check(!(index in cells), '工作表中有重复单元格，请重新另存为 XLSX 或 CSV')
      cells[index] = value
    }
    return cells
  })
}
export async function readSheet(file) {
  check(file && /\.(xlsx|csv)$/i.test(file.name), '请选择 XLSX 或 CSV 文件，旧版 XLS 请先另存')
  check(file.size <= 12 * 1024 * 1024, '请选择不超过 12 MB 的清单')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.xlsx$/i.test(file.name)) {
    try {
      return parseSheet(sheet(bytes))
    } catch (e) {
      if (e instanceof PurchaseError) throw e
      throw new Error('无法解析 Excel，请另存为 XLSX 或 CSV')
    }
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('gbk').decode(bytes)
  }
  return parseSheet(csv(text))
}
export async function readFile(file) {
  return (await readSheet(file)).lines
}
