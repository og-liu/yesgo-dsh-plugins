import { Dialog, Icon, Picker, Folder } from './ui.jsx'
import { rpc, token, feedback } from './api.js'
import { extension, plain, mime, office, toggle } from '../shared/document.js'
import { fileURL, openOffice, encode, decode, download } from './files.js'
const { useState, useMemo, useEffect } = React

function Attachment({ doc, ext }) {
  const [url, setURL] = useState()
  useEffect(() => {
    if (!mime[ext]) return
    const url = fileURL(doc)
    setURL(url)
    return () => URL.revokeObjectURL(url)
  }, [doc, ext])
  if (!mime[ext]) return <p>此格式请下载原件查看。可补充文字供搜索和引用，原文件保留。</p>
  if (!url) return null
  return ext === 'pdf' ? <iframe title="PDF 预览" src={url} /> : <img alt={doc.name} src={url} />
}
function Office({ book, edits, set }) {
  const [index, choose] = useState(0)
  const [page, move] = useState(0)
  const current = book.pages[index]
  const limit = 40
  return (
    <>
      {book.legacy && (
        <small className="kd-warn">
          {book.protectedBook
            ? '此 XLS 含公式、宏或隐藏表，仅供预览。'
            : 'XLS 保存时将重建工作簿，部分格式可能变化，建议先下载原件。'}
        </small>
      )}
      <div className="kd-bar">
        <select
          aria-label="选择页面或工作表"
          value={index}
          onChange={(e) => {
            choose(Number(e.target.value))
            move(0)
          }}
        >
          {book.pages.map((p, i) => (
            <option value={i} key={p.path}>
              {p.title}
            </option>
          ))}
        </select>
        <small>
          {book.excel ? '显示已有单元格的原始值，公式只读。' : '按段落编辑，保留原件中的非文字内容。'}
        </small>
        {current.rows.length > limit && (
          <>
            <button disabled={!page} onClick={() => move(page - 1)}>
              上一页
            </button>
            <span>
              {page + 1}/{Math.ceil(current.rows.length / limit)}
            </span>
            <button disabled={(page + 1) * limit >= current.rows.length} onClick={() => move(page + 1)}>
              下一页
            </button>
          </>
        )}
      </div>
      <div className={'kd-office' + (book.excel ? ' kd-excel' : '')}>
        {current.rows.slice(page * limit, (page + 1) * limit).map((row, i) => (
          <div key={i}>
            {row.map((cell, j) => (
              <label key={j}>
                <small>{cell.label}</small>
                <textarea
                  value={edits.get(cell) ?? cell.value}
                  readOnly={cell.readonly}
                  rows={book.excel ? 2 : Math.min(9, Math.max(2, Math.ceil(cell.value.length / 40)))}
                  onChange={(e) => {
                    const next = new Map(edits)
                    next.set(cell, e.target.value)
                    set(next)
                  }}
                />
              </label>
            ))}
          </div>
        ))}
        {!current.rows.length && <p>这一页没有可编辑的文字。</p>}
      </div>
    </>
  )
}
export function Editor({ ui, doc }) {
  const ext = extension(doc.name)
  const [text, setText] = useState(doc.body)
  const [edits, set] = useState(new Map())
  const book = useMemo(() => (office.includes(ext) ? openOffice(decode(doc.base64), ext) : null), [doc, ext])
  const isPlain = plain.includes(ext)
  const save = () =>
    ui.run('正在保存', async () => {
      const file = book
        ? book.save(edits)
        : { body: text, base64: isPlain ? encode(new TextEncoder().encode(text)) : doc.base64 }
      const result = await rpc('save', { ...token(doc), ...file })
      await ui.done(feedback(result) || '修改已保存')
    })
  return (
    <Dialog
      wide
      title={doc.name}
      ui={ui}
      footer={
        <button className="primary" onClick={save} disabled={!!ui.busy || (!edits.size && text === doc.body)}>
          保存修改
        </button>
      }
    >
      <div className="kd-bar">
        <span className="kd-note">
          {doc.folder || '未分类'} · {doc.active ? '已引用，保存后将同步给已授权的智能体' : '未引用'}
        </span>
        <button onClick={() => download(doc)}>
          <Icon name="download" />
          下载原件
        </button>
      </div>
      {book ? (
        <Office book={book} edits={edits} set={set} />
      ) : (
        <>
          {!isPlain && <Attachment doc={doc} ext={ext} />}
          <label>
            {isPlain ? '正文' : '可引用正文（手动整理）'}
            <textarea
              className={isPlain ? 'kd-manuscript' : ''}
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="填写供智能体检索的文字，留空时仅保留原件。"
            />
          </label>
        </>
      )}
    </Dialog>
  )
}
export function Compose({ ui }) {
  const [name, title] = useState('')
  const [folder, move] = useState(ui.folder ?? '')
  const [agents, bind] = useState([])
  const [fields, edit] = useState({ 目的: '', 工作流程: '', 注意事项: '' })
  const [hints, choices] = useState({})
  const [content, write] = useState('')
  const [review, show] = useState(false)
  const ask = (mode) =>
    ui.run(mode === 'hints' ? '正在生成建议' : '正在生成草稿', async () => {
      const result = await rpc(mode, { name, agents, ...fields })
      if (mode === 'hints') choices(result)
      else {
        write(result.content)
        show(true)
      }
    })
  const save = () =>
    ui.run('正在入库', async () => {
      const result = await rpc('compose', { name, agents, folder, content })
      await ui.done(
        feedback(result) || (result.bound.length ? '已入库并绑定，请审核后激活引用' : '文档已入库'),
      )
    })
  const expert = ui.agents.find((a) => a.id === 'doc-expert')
  const [writer, setWriter] = useState(expert?.id ?? ui.agents[0]?.id)
  return (
    <Dialog
      wide
      ui={ui}
      title="AI 写知识文档"
      footer={
        review ? (
          <>
            <button disabled={!!ui.busy} onClick={() => show(false)}>
              修改要点
            </button>
            <button
              className="primary"
              disabled={!content.trim() || !name.trim() || !!ui.busy}
              onClick={save}
            >
              确认入库
            </button>
          </>
        ) : (
          <>
            <button disabled={!!ui.busy} onClick={() => show(true)}>
              {content ? '返回草稿' : '手动撰写'}
            </button>
            <button disabled={!!ui.busy || !name.trim()} className="primary" onClick={() => ask('draft')}>
              <Icon name="star" />
              {content ? '重新生成草稿' : '生成草稿'}
            </button>
          </>
        )
      }
    >
      <div className="kd-pair">
        <label>
          文档标题
          <input
            maxLength={117}
            value={name}
            onChange={(e) => title(e.target.value)}
            placeholder="如 门店交接操作规范"
          />
        </label>
        <Folder value={folder} set={move} folders={ui.folders} />
      </div>
      {review ? (
        <>
          <label>
            审核正文
            <textarea
              className="kd-manuscript"
              value={content}
              onChange={(e) => write(e.target.value)}
              placeholder="输入或粘贴 Markdown 正文，核对后入库。"
            />
          </label>
          <div className="kd-note">
            绑定目标　{agents.map((id) => ui.agents.find((a) => a.id === id)?.name).join('、') || '无'}
            。入库后需另行激活引用。
          </div>
        </>
      ) : (
        <>
          <div>绑定智能体（可选）</div>
          <Picker agents={ui.agents} ids={agents} set={(id) => bind(toggle(agents, id))} />
          <div className="kd-bar">
            <strong>写作要点</strong>
            <button onClick={() => ask('hints')} disabled={!name.trim()}>
              <Icon name="star" />
              生成建议
            </button>
          </div>
          {Object.keys(fields).map((key) => (
            <label key={key}>
              {key}
              <textarea
                value={fields[key]}
                rows={2}
                maxLength={4000}
                onChange={(e) => edit({ ...fields, [key]: e.target.value })}
                placeholder={'填写' + key + '，也可点选生成的建议'}
              />
              <span className="kd-options">
                {hints[key]?.map((s, i) => (
                  <button
                    key={i}
                    onClick={() => edit({ ...fields, [key]: [fields[key], s].filter(Boolean).join('\n') })}
                  >
                    {s}
                  </button>
                ))}
              </span>
            </label>
          ))}
          <div className="kd-note">
            生成建议或草稿时，标题、目标岗位名和写作要点将发送到 DSH 配置的模型。请先核对可发送范围。
            {content && '重新生成会替换当前草稿。'}
          </div>
          <div className="kd-bar">
            <small>
              {expert ? '也可以在新会话中访谈成稿。' : '尚未安装文档兔，可从技能市场安装或改选其他智能体。'}
            </small>
            {writer && (
              <>
                <select aria-label="对话岗位" value={writer} onChange={(e) => setWriter(e.target.value)}>
                  {ui.agents.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() =>
                    ui.start(
                      writer,
                      [
                        name,
                        ...Object.entries(fields)
                          .filter(([, v]) => v)
                          .map(([k, v]) => k + '　' + v),
                      ]
                        .filter(Boolean)
                        .join('\n'),
                    )
                  }
                >
                  对话撰写
                </button>
              </>
            )}
          </div>
        </>
      )}
    </Dialog>
  )
}
