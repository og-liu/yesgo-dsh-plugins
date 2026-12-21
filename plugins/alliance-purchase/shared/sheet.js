import { check, clean, productFields, validateLines } from './domain.js'

export const columns = ['商品名', '通用名', '规格', '单位', '生产厂家', '采购数量']
export const keys = [...productFields, 'quantity']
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
  const sep = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ','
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
export function toLines(grid) {
  const rows = grid.filter((row) => row.some(clean) && !clean(row.find(clean)).startsWith('#'))
  check(rows.length >= 2, '清单中缺少列名或商品，请下载模板后填写')
  const map = new Map()
  rows[0].forEach((cell, i) => {
    const col = aliases.get(clean(cell).replace(/\s/g, ''))
    if (col === undefined) return
    check(!map.has(col), '清单包含重复列「' + columns[col] + '」')
    map.set(col, i)
  })
  check(map.has(0) || map.has(1), '无法识别商品名或通用名列，请使用模板')
  return validateLines(
    rows.slice(1).map((row) => Object.fromEntries([...map].map(([k, i]) => [keys[k], clean(row[i])]))),
  )
}
