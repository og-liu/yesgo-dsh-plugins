import { read, write, utils } from 'xlsx'
import { maxBytes, maxText } from '../shared/document.js'

// BIFF workbooks are re-encoded on save. Do not convert formulas or macros to plain values.
export function legacySheet(bytes) {
  if (![0xd0, 0x09].includes(bytes[0])) throw Error('请另存为标准 XLS 或 XLSX 文件')
  const book = read(bytes, { type: 'array', cellFormula: true, bookVBA: true, cellStyles: true })
  let protectedBook = !!book.vbaraw
  let count = 0
  const pages = []
  book.SheetNames.forEach((title, i) => {
    if (book.Workbook?.Sheets?.[i]?.Hidden) {
      protectedBook = true
      return
    }
    const sheet = book.Sheets[title]
    const groups = new Map()
    for (const label of Object.keys(sheet)) {
      if (!/^[A-Z]+\d+$/.test(label)) continue
      if (++count > 100000) throw Error('旧版工作表过大，请拆分后再上传')
      const cell = sheet[label],
        { r, c } = utils.decode_cell(label)
      if (cell.f || cell.F) protectedBook = true
      if (sheet['!rows']?.[r]?.hidden || sheet['!cols']?.[c]?.hidden) continue
      if (!groups.has(r)) groups.set(r, [])
      groups.get(r).push({
        label,
        col: c,
        value: String(cell.v ?? ''),
        set(value) {
          const numeric = cell.t === 'n' && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) && value.length <= 15
          sheet[label] = { t: numeric ? 'n' : 's', v: numeric ? Number(value) : value }
        },
      })
    }
    const rows = [...groups.keys()]
      .sort((a, b) => a - b)
      .map((r) => groups.get(r).sort((a, b) => a.col - b.col))
    pages.push({ title, path: title, rows })
  })
  if (!pages.length) throw Error('没有可见的工作表')
  const text = pages
    .map((p) => {
      const lines = p.rows.map((row) =>
        row
          .map((c) => {
            c.readonly = protectedBook
            return c.value
          })
          .join('\t'),
      )
      return '【' + p.title + '】\n' + lines.join('\n')
    })
    .join('\n\n')
  if (text.length > maxText) throw Error('可引用正文过长，请拆分文档')
  return {
    pages,
    body: text,
    excel: true,
    legacy: true,
    protectedBook,
    save(edits) {
      if (protectedBook) throw Error('含公式、宏或隐藏表的 XLS 只支持预览')
      for (const [cell, value] of edits) cell.set(value)
      const file = new Uint8Array(write(book, { bookType: 'xls', type: 'array' }))
      if (file.length > maxBytes) throw Error('文件超过 32 MB')
      const check = legacySheet(file)
      pages.forEach((page, i) => {
        const values = new Map(check.pages[i].rows.flat().map((c) => [c.label, c.value]))
        for (const cell of page.rows.flat()) {
          if ((values.get(cell.label) ?? '') !== (edits.get(cell) ?? cell.value))
            throw Error('表格重读校验失败，原件未改动')
        }
      })
      return { body: check.body, file }
    },
  }
}
