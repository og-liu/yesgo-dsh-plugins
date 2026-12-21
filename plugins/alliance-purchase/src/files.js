import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { columns, csv, keys, toLines } from '../shared/sheet.js'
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
export function workbook(examples) {
  const rows = [columns, ...examples.slice(0, 3).map((item) => keys.map((k) => item[k]))]
  const data = rows
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map(
            (v, j) =>
              '<c r="' +
              String.fromCharCode(65 + j) +
              (i + 1) +
              '" t="inlineStr"><is><t>' +
              String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
              '</t></is></c>',
          )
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
export function download(examples) {
  const url = URL.createObjectURL(
    new Blob([workbook(examples)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = '联盟采购-采购清单模板.xlsx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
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
  return find(doc(zip[sheetName]), 'row').map((row) => {
    const cells = []
    for (const cell of find(row, 'c')) {
      const ref = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0]
      const index = ref ? [...ref].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1 : cells.length
      const type = cell.getAttribute('t')
      if (index >= 256) continue
      const v = find(cell, 'v')[0]?.textContent ?? ''
      check(!find(cell, 'f').length && type !== 'e', '清单含公式或错误，请先粘贴为值')
      cells[index] = type === 's' ? strings[Number(v)] : type === 'inlineStr' ? joinText(cell) : v
    }
    return cells
  })
}
export async function readFile(file) {
  check(file && /\.(xlsx|csv)$/i.test(file.name), '请选择 XLSX 或 CSV 文件，旧版 XLS 请先另存')
  check(file.size <= 12 * 1024 * 1024, '请选择不超过 12 MB 的清单')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.xlsx$/i.test(file.name)) {
    try {
      return toLines(sheet(bytes))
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
  return toLines(csv(text))
}
