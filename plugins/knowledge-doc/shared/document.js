export const plain = ['md', 'txt', 'csv', 'markdown']
export const office = ['docx', 'xlsx', 'pptx', 'xls']
export const mime = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}
export const types = [...plain, ...office, ...Object.keys(mime), 'doc', 'ppt']
export const maxBytes = 32 * 1024 * 1024
export const maxText = 1024 * 1024
export const extension = (name) => name.split('.').at(-1).toLowerCase()
export const skillName = (id) => 'kdoc-' + id.slice(4, 16)
export const toggle = (items, id) => (items.includes(id) ? items.filter((k) => k !== id) : [...items, id])
export function visible(docs, filter, folder) {
  return docs.filter(
    (d) => (filter === 'all' || d.active === (filter === 'on')) && (folder === null || folder === d.folder),
  )
}
export function summary(doc) {
  const text = doc.body
    .replace(/[#*_>|<\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 108)
  return (
    '企业资料《' +
    doc.name +
    '》' +
    (doc.folder ? ' · ' + doc.folder : '') +
    '。涉及该主题时加载并注明来源。摘要摘录「' +
    text +
    '」'
  )
}
