import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { extension, maxBytes, maxText, plain, types, skillName, summary } from '../shared/document.js'
import { judge } from './dedup.js'

export class LibraryError extends Error {}
export function check(ok, reason) {
  if (!ok) throw new LibraryError(reason)
}

export function field(value, limit = 120) {
  check(
    typeof value === 'string' &&
      value.length <= limit &&
      !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value),
    '名称或查询条件过长或含控制字符',
  )
  return value.trim().normalize('NFC')
}
function title(value) {
  const name = field(value)
  check(
    name && !/[\\/:*?"<>|]/.test(name) && !/^[.]|[.]$/.test(name),
    '请输入有效的文档名称，不能含路径或特殊字符',
  )
  return name
}
export function manuscript(args) {
  const base = title(args.name).replace(/\.md$/i, '').trim()
  check(base && base.length <= 117, '请填写 1 到 117 个字的标题')
  const content = args.content
  check(
    typeof content === 'string' && content.trim() && !content.includes('\0') && content.length <= maxText,
    '请提供非空的 Markdown 正文，最多 1048576 字符',
  )
  return {
    name: base + '.md',
    content,
    folder: field(args.folder ?? '', 64),
    agents: agentIds(args.agents ?? []),
  }
}
export function agentIds(list) {
  check(
    Array.isArray(list) &&
      list.length <= 64 &&
      list.every(
        (id) =>
          typeof id === 'string' && id.length <= 128 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(id),
      ),
    '智能体名单格式错误',
  )
  return [...new Set(list)]
}
function upload(args) {
  const name = title(args.name)
  const ext = extension(name)
  check(name.includes('.') && types.includes(ext), '不支持该文件类型')
  check(
    typeof args.base64 === 'string' && args.base64.length <= Math.ceil(maxBytes / 3) * 4,
    '文件不能超过 32 MB',
  )
  const bytes = Buffer.from(args.base64, 'base64')
  check(
    bytes.length && bytes.length <= maxBytes && bytes.toString('base64') === args.base64,
    '文件为空、损坏或超过 32 MB',
  )
  let body = args.body ?? ''
  if (plain.includes(ext)) {
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new LibraryError('请将文本另存为 UTF-8 后再上传')
    }
  }
  check(
    typeof body === 'string' && !body.includes('\0') && body.length <= maxText,
    '正文必须是有效文本，最多 1048576 字符',
  )
  return { name, bytes, body: body.trim() ? body : '' }
}
const columns = 'id,name,folder,size,created,updated,revision,bindings,features,active,hasText'
function decode(row) {
  check(row, '文档已删除或不存在，请刷新')
  const { bindings, active, hasText, ...meta } = row
  const reports = JSON.parse(bindings)
  return {
    ...meta,
    features: JSON.parse(row.features),
    agents: Object.keys(reports),
    reports,
    active: !!active,
    hasText: !!hasText,
  }
}
const conflict = '文档已发生变化，请刷新后重试'
const eligible = (reports) => Object.values(reports).some((r) => r.status !== 'duplicate')
const granted = (doc, id) => doc.active && doc.agents.includes(id) && doc.reports[id].status !== 'duplicate'
const stale = '部分智能体不可用，请刷新后重新选择'
export class Library {
  constructor(file, roster, sources, invalidate = () => {}) {
    this.features = () => []
    this.roster = roster
    this.sources = sources
    this.invalidate = invalidate
    this.db = new DatabaseSync(file, { timeout: 3000 })
    this.db.exec(`PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS docs(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, titleKey TEXT UNIQUE NOT NULL, folder TEXT NOT NULL,
        size INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, revision INTEGER NOT NULL,
        bindings TEXT NOT NULL, features TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL, hasText INTEGER NOT NULL,
        body TEXT NOT NULL, bytes BLOB NOT NULL
      )`)
  }
  close() {
    this.db.close()
  }
  get(id, full = false) {
    check(typeof id === 'string', '缺少文档标识')
    return decode(
      this.db.prepare('SELECT ' + columns + (full ? ',body,bytes' : '') + ' FROM docs WHERE id=?').get(id),
    )
  }
  read(id) {
    const { bytes, ...doc } = this.get(id, true)
    return { ...doc, base64: Buffer.from(bytes).toString('base64') }
  }
  list(q = '', agents = [], titlesOnly = false) {
    const keyword = field(q, 150).toLowerCase()
    const ids = agents.filter((a) => a.name.toLowerCase().includes(keyword)).map((a) => a.id)
    const role = ids.length
      ? ' OR EXISTS(SELECT 1 FROM json_each(bindings) WHERE key IN (SELECT value FROM json_each(?)))'
      : ''
    const search =
      'instr(lower(name),?) OR instr(lower(folder),?)' +
      (titlesOnly
        ? ''
        : ' OR instr(lower(body),?) OR EXISTS(SELECT 1 FROM json_each(bindings) WHERE instr(lower(key),?))' +
          role)
    const params = titlesOnly
      ? [keyword, keyword]
      : [keyword, keyword, keyword, keyword, ...(ids.length ? [JSON.stringify(ids)] : [])]
    return this.db
      .prepare(
        'SELECT ' +
          columns +
          ' FROM docs ' +
          (keyword ? 'WHERE ' + search : '') +
          ' ORDER BY created DESC,rowid DESC',
      )
      .all(...(keyword ? params : []))
      .map(decode)
  }
  async compare(ids, body) {
    const reports = {}
    for (const id of ids) reports[id] = judge(body, await this.sources(id))
    return reports
  }
  async create(input, mode = 'upload', signal) {
    const draft = mode === 'draft'
    const args = draft ? manuscript(input) : input
    const { name, body, bytes } = draft
      ? { name: args.name, body: args.content, bytes: Buffer.from(args.content) }
      : upload(args)
    const folder = field(args.folder ?? '', 64)
    const requested = draft ? args.agents : []
    const allowed = requested.length ? (await this.roster()).map((a) => a.id) : []
    const bound = requested.filter((id) => allowed.includes(id))
    const rejected = requested.filter((id) => !allowed.includes(id))
    const reports = await this.compare(bound, body)
    signal?.throwIfAborted()
    const id = 'doc-' + randomUUID().replaceAll('-', '')
    const now = new Date().toISOString()
    const result = this.db
      .prepare(
        `INSERT INTO docs(id,name,titleKey,folder,size,created,updated,revision,bindings,active,hasText,body,bytes)
      VALUES(?,?,?,?,?,?,?,1,?,0,?,?,?) ON CONFLICT(titleKey) DO NOTHING`,
      )
      .run(
        id,
        name,
        name.normalize('NFKC').toLowerCase(),
        folder,
        bytes.length,
        now,
        now,
        JSON.stringify(reports),
        +!!body,
        body,
        bytes,
      )
    check(result.changes, '已有同名文档，请先核对原稿或更换标题')
    return {
      ok: true,
      id,
      name,
      bound,
      rejected,
      active: false,
      needActivate: bound.length > 0,
      hint:
        (rejected.length ? '部分预设 ID 不存在或不可用，已跳过。' : '') +
        (bound.length ? '请在知识文档页审核并激活引用。' : '尚未绑定智能体。'),
    }
  }
  update(doc, content) {
    const { id, revision, folder, reports, active } = doc
    const params = [
      folder,
      JSON.stringify(reports),
      JSON.stringify(doc.features),
      +(active && (eligible(reports) || doc.features.length > 0)),
      new Date().toISOString(),
    ]
    if (content) params.push(content.bytes, content.bytes.length, content.body, +!!content.body)
    const { changes } = this.db
      .prepare(
        `UPDATE docs SET folder=?,bindings=?,features=?,active=?,updated=?,revision=revision+1
      ${content ? ',bytes=?,size=?,body=?,hasText=?' : ''} WHERE id=? AND revision=?`,
      )
      .run(...params, id, revision)
    check(changes, conflict)
    this.invalidate()
    return this.get(id)
  }
  async change(action, args) {
    const doc = this.get(args.id)
    check(doc.revision === args.revision, conflict)
    if (action === 'delete') {
      check(
        this.db.prepare('DELETE FROM docs WHERE id=? AND revision=?').run(doc.id, doc.revision).changes,
        conflict,
      )
      this.invalidate()
      return { deleted: true }
    }
    if (action === 'folder') return this.update({ ...doc, folder: field(args.folder, 64) })
    if (action === 'ref' && args.active === false) return this.update({ ...doc, active: false })
    const ids = action === 'bind' ? agentIds(args.agents) : doc.agents
    const allowed = (await this.roster()).map((a) => a.id)
    check(
      ids.every((id) => allowed.includes(id)),
      stale,
    )
    const content = action === 'save' ? upload({ ...args, name: doc.name }) : undefined
    const body = content?.body ?? this.db.prepare('SELECT body FROM docs WHERE id=?').get(doc.id)?.body
    check(typeof body === 'string', conflict)
    if (action === 'ref') {
      check(args.active === true && (ids.length || doc.features.length), '请先绑定智能体或功能')
      check(
        doc.features.every((id) => this.features().some((f) => f.id === id)),
        '绑定的功能已停用，请重新选择',
      )
      check(body, '请先补充可引用正文')
      doc.active = true
    } else if (action === 'bind') {
      // A newly added role never gains access from an earlier activation.
      if (ids.some((id) => !doc.agents.includes(id))) doc.active = false
      if (args.features !== undefined) {
        const next = agentIds(args.features)
        check(
          next.every((id) => this.features().some((f) => f.id === id)),
          '功能未接入，请刷新后重新选择',
        )
        if (next.some((id) => !doc.features.includes(id))) doc.active = false
        doc.features = next
      }
    } else check(action === 'save' || action === 'dedup', '未知操作')
    if (!body) doc.active = false
    doc.reports = await this.compare(ids, body)
    return this.update(doc, content)
  }
  prune(valid) {
    if (!valid.length) return
    const rows = this.db.prepare('SELECT ' + columns + " FROM docs WHERE bindings!='{}'").all()
    for (const row of rows) {
      const doc = decode(row)
      const removed = doc.agents.filter((id) => !valid.includes(id))
      if (!removed.length) continue
      for (const id of removed) delete doc.reports[id]
      this.update(doc)
    }
  }
  // Internal scoped reads only. No HTTP endpoint accepts an arbitrary role to retrieve knowledge.
  featureDocs(id, q) {
    const term = field(q, 150).toLowerCase()
    return this.db
      .prepare(
        `SELECT id,name,folder,body FROM docs WHERE active=1 AND hasText=1
      AND EXISTS(SELECT 1 FROM json_each(features) WHERE value=?) ORDER BY updated DESC`,
      )
      .all(id)
      .filter((d) => [d.name, d.folder, d.body].some((s) => s.toLowerCase().includes(term)))
  }
  references(id, q = '', summaryOnly = false) {
    if (!id) return []
    const rows = this.db
      .prepare(
        `SELECT ${columns},${summaryOnly ? 'substr(body,1,512) AS body' : 'body'} FROM docs WHERE active=1 AND hasText=1
      AND EXISTS(SELECT 1 FROM json_each(bindings) WHERE key=?) ORDER BY updated DESC`,
      )
      .all(id)
    const term = field(q, 150).toLowerCase()
    return rows
      .map(decode)
      .filter((d) => granted(d, id) && [d.name, d.folder, d.body].some((v) => v.toLowerCase().includes(term)))
  }
  catalog(id) {
    return this.references(id, '', true).map((d) => ({
      name: skillName(d.id),
      description: summary(d),
      locator: d.id,
    }))
  }
  resolve(id, locator) {
    if (!id || typeof locator !== 'string') return
    const row = this.db
      .prepare('SELECT ' + columns + ',body FROM docs WHERE id=? AND active=1 AND hasText=1')
      .get(locator)
    if (!row) return
    const doc = decode(row)
    if (granted(doc, id)) return doc
  }
}
