import { check, clean, productFields, validateLines } from './domain.js'

export const columns = ['商品名', '通用名', '规格', '单位', '生产厂家', '采购数量']
export const keys = [...productFields, 'quantity']
export const templateRows = [
  columns,
  ['复方感冒颗粒（儿童型）', '复方感冒颗粒', '10g×9袋/盒', '盒', '示例·甲制药有限公司', 5],
  ['布洛芬混悬液', '布洛芬混悬液', '100ml/瓶', '瓶', '示例·乙制药厂', 10],
  ['维生素C咀嚼片', '维生素C咀嚼片', '60片/瓶', '瓶', '示例·丙保健品有限公司', 3],
]
const aliases = new Map([
  ...columns.map((c, i) => [c, i]),
  ['产品名称', 0],
  ['名称', 0],
  ['商品名称', 0],
  ['通用名称', 1],
  ['规格包装', 2],
  ['包装', 2],
  ['包装单位', 3],
  ['生产企业', 4],
  ['厂家', 4],
  ['数量', 5],
])
export function csv(text) {
  // A legacy template may start with blank lines and # instructions before a tab-separated header.
  const header = text.match(/^[^\S\r\n]*[^\s#][^\r\n]*/m)?.[0] ?? ''
  const sep = header.includes('\t') ? '\t' : ','
  const rows = []
  let row = [],
    cell = '',
    quoted = false
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === sep || c === '\r' || c === '\n' || c === undefined)) {
      row.push(cell)
      cell = ''
      check(row.length <= 256, '清单列数超过 256，请使用模板')
      if (c !== sep) {
        rows.push(row)
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
        check(rows.length <= 3000, '清单行数过多，请拆分文件')
      }
    } else if (c !== undefined) cell += c
  }
  check(!quoted, 'CSV 引号未闭合')
  return rows
}
export function parseSheet(grid) {
  const rows = grid.filter((row) => row.some(clean) && !clean(row.find(clean)).startsWith('#'))
  const missing = '清单中缺少列名或商品，请点「下载模板」按表头填写'
  check(rows.length >= 2, missing)
  const map = new Map()
  rows[0].forEach((cell, i) => {
    const header = clean(cell).replace(/[\s"']/g, '').replace(/（[^（）]*）|\([^()]*\)/g, '')
    const col = aliases.get(header)
    if (col === undefined) return
    check(!map.has(col), '清单包含重复列「' + columns[col] + '」')
    map.set(col, i)
  })
  check(map.has(0) || map.has(1), '无法识别商品名或通用名列，请点「下载模板」按表头填写')
  const lines = []
  for (const row of rows.slice(1)) {
    const line = Object.fromEntries([...map].map(([k, i]) => [keys[k], clean(row[i])]))
    if (!Object.values(line).some(Boolean)) continue
    lines.push(line)
  }
  check(lines.length, missing)
  // Preserve only procurement fields for unmatched-row details. An empty quantity is quoted as 1.
  const fields = [...map.keys()]
  return {
    lines: validateLines(lines),
    columns: fields.map((k) => columns[k]),
    rows: lines.map((line) => fields.map((k) => line[keys[k]])),
  }
}
export function toLines(grid) {
  return parseSheet(grid).lines
}
