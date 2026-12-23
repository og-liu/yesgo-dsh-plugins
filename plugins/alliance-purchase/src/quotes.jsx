import {
  addPlan,
  clean,
  expiry,
  fen,
  money,
  quoteAmount,
  identity,
  productKey,
  stock,
  unavailable,
  validQty,
  validateLines,
} from '../shared/domain.js'
import { columns, keys } from '../shared/sheet.js'
import { checked } from './model.js'
import { download, readSheet } from './files.js'
import {
  Button,
  Icon,
  Empty,
  Modal,
  Product,
  Batch,
  Money,
  Quantity,
  Check,
  rowClick,
  Pager,
  confirm,
} from './ui.jsx'
const { useState, useEffect, useRef, useLayoutEffect, useId } = React
const size = 60
const stockText = (p) => (stock(p) === null ? '库存待核实' : '库存 ' + stock(p) + (p.unit || ''))
const supplierCount = (offers) =>
  new Set(offers.filter((o) => !unavailable(o)).map((o) => String(o.supplier_id))).size

function reviewHint(row) {
  if (row.previousOffer) return row.offers.length ? '原报价已变化' : '原货源暂未返回'
  if (!row.offers.length) return row.line.standard_name ? '请核对通用名' : '建议补填通用名'
  if (!supplierCount(row.offers)) return '暂无可购货源'
  return row.offers.some((o) => o.exact) ? '请选择规格或货源' : '仅有相近商品'
}

const normalize = (x) => clean(x).normalize('NFKC').toLowerCase().replace(/\s/g, '')
const placeholders = ['如 999 感冒灵颗粒', '如 感冒灵颗粒', '如 10g×9 袋', '如 盒', '如 华润三九医药', '如 5']

function Suggest({ m, s, row, field, label, change, placeholder }) {
  const [active, focus] = useState(false),
    [composing, compose] = useState(false),
    [results, set] = useState([]),
    [highlight, select] = useState(-1),
    [hint, note] = useState('')
  const id = useId()
  const popup = useRef(null)
  const term = clean(row[field])
  const show = active && !composing && !s.busy && (!!results.length || !!hint)
  useEffect(() => {
    set([])
    select(-1)
    note('')
    if (!active || !term || composing || s.busy || s.connection.mode !== 'live') return
    const keyword = normalize(term)
    const local = s.products
      .filter((p) => [p.product_name, p.standard_name, p.factory_name].some((v) => normalize(v).includes(keyword)))
      .slice(0, 8)
    if (local.length) {
      set(local)
      return
    }
    if (keyword.length < 2) return
    let closed = false
    const timer = setTimeout(async () => {
      try {
        note('正在查询…')
        const list = await m.call('lookup', { name: term })
        if (closed) return
        set(list)
        note(list.length ? '' : '没有匹配的商品，请输入完整名称或继续手填。')
      } catch (e) {
        if (!closed) note(e.message)
      }
    }, 220)
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [active, term, s.products, composing, s.connection.mode, s.busy])

  // Float over the dialog footer without adding permanent space below a one-row form.
  useLayoutEffect(() => {
    const box = popup.current
    if (!box) return
    const field = box.parentElement
    const scroller = field.closest('.yp-dialog-body')
    function place() {
      const rect = field.getBoundingClientRect()
      const bounds = scroller.getBoundingClientRect()
      if (rect.bottom < bounds.top || rect.top > bounds.bottom) {
        focus(false)
        return
      }
      const above = rect.top - 12
      const below = window.innerHeight - rect.bottom - 12
      const up = below < 160 && above > below
      box.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - box.offsetWidth - 8)) + 'px'
      box.style.maxHeight = Math.max(60, Math.min(220, up ? above : below)) + 'px'
      box.style.top = (up ? rect.top - box.offsetHeight - 4 : rect.bottom + 4) + 'px'
    }
    place()
    scroller.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    return () => {
      scroller.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [show, results, hint])
  function choose(p) {
    // An absent field from the platform must not erase a manually entered value.
    change(Object.fromEntries(Object.entries(identity(p)).filter(([, value]) => value)))
    if (!s.products.some((item) => productKey(item) === productKey(p)))
      m.patch({ products: [...s.products, identity(p)].slice(-2000) })
    focus(false)
  }
  function navigate(e) {
    if (!show || composing || e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      focus(false)
    } else if (e.key === 'Enter' && results[highlight]) {
      e.preventDefault()
      choose(results[highlight])
    } else if (results.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const next = e.key === 'ArrowDown'
        ? (highlight + 1) % results.length
        : (highlight <= 0 ? results.length : highlight) - 1
      select(next)
      popup.current.children[next]?.scrollIntoView?.({ block: 'nearest' })
    }
  }
  return (
    <div className="yp-entry-suggest">
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={show}
        aria-controls={show ? id : undefined}
        aria-activedescendant={show && highlight >= 0 ? id + '-' + highlight : undefined}
        aria-autocomplete="list"
        placeholder={placeholder}
        disabled={!!s.busy}
        autoComplete="off"
        maxLength={160}
        value={row[field] || ''}
        onCompositionStart={() => compose(true)}
        onCompositionEnd={() => compose(false)}
        onChange={(e) => {
          focus(true)
          change({ [field]: e.target.value })
        }}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
        onKeyDown={navigate}
      />
      {show && (
        <div ref={popup} id={id} role="listbox" aria-label="商品候选">
          {hint && <small>{hint}</small>}
          {results.map((p, index) => (
            <button
              key={productKey(p)}
              id={id + '-' + index}
              role="option"
              aria-selected={highlight === index}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(p)}
            >
              <b>{p.product_name || p.standard_name}</b>
              {p.product_name && p.standard_name !== p.product_name && <span>{p.standard_name}</span>}
              <small>{[p.norms, p.unit, p.factory_name].filter(Boolean).join(' · ')}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Manual({ s, m }) {
  const [rows, set] = useState(() => s.modal.draft ?? s.modal.lines ?? [{}])
  const editing = !!s.modal.lines
  const busy = !!s.busy
  const grid = useRef(null)
  const addFocus = useRef(false)
  useLayoutEffect(() => {
    if (addFocus.current) {
      grid.current.lastElementChild?.querySelector('input')?.focus()
      addFocus.current = false
    }
  }, [rows.length])
  function submit() {
    const filled = []
    for (const [i, row] of rows.entries()) {
      if (!keys.some((key) => clean(row[key]))) continue
      if (!clean(row.product_name) && !clean(row.standard_name))
        return m.fail('第 ' + (i + 1) + ' 行请填写商品名或通用名。')
      if (clean(row.quantity) && !validQty(clean(row.quantity)))
        return m.fail('第 ' + (i + 1) + ' 行的采购数量应为 1 到 100000 的整数，留空按 1 计算。')
      filled.push(row)
    }
    if (!filled.length) return m.fail('请先填一行商品，商品名或通用名填一项即可。')
    if (!m.requireConnection({ type: 'manual', draft: rows })) return
    m.run('查询报价', () => {
      const lines = validateLines(filled)
      return m.query(lines, editing ? s.title : '手写采购清单', editing, filled)
    })
  }
  return (
    <Modal
      s={s}
      m={m}
      title={editing ? '编辑采购清单' : '手写采购清单'}
      wide
      footer={
        <button className="primary" disabled={busy} onClick={submit}>
          {editing ? '更新报价表' : '生成报价表'}
        </button>
      }
    >
      <p>
        商品名、通用名填一项即可，数量留空按 1 计算。
        {s.connection.mode === 'live'
          ? '输入两个字可查找商品，选中后自动补全。'
          : '可以先填写清单，生成报价表时再配置接口。'}
      </p>
      {!editing && s.rows.length > 0 && <p className="yp-warn">生成报价表将替换当前清单，购物车不受影响。</p>}
      <div className="yp-entry-grid" ref={grid}>
        <div className="yp-entry-head">
          {columns.map((c) => (
            <b key={c}>{c === '生产厂家' ? '生产企业' : c}</b>
          ))}
        </div>
        {rows.map((row, i) => {
          const change = (values) => set((current) =>
            current.map((r, k) => (i === k ? { ...r, ...values } : r))
          )
          return (
            <div key={i} className="yp-entry-row">
              {keys.map((field, j) => {
                const label = '第' + (i + 1) + '行' + columns[j]
                const placeholder = placeholders[j]
                return (
                  <div key={field} className="yp-entry-cell" data-label={columns[j]}>
                    {j < 2 ? (
                      <Suggest {...{ s, m, field, row, label, change, placeholder }} />
                    ) : (
                      <input
                        aria-label={label}
                        disabled={busy}
                        inputMode={j === 5 ? 'numeric' : 'text'}
                        maxLength={160}
                        value={row[field] ?? ''}
                        placeholder={placeholder}
                        onChange={(e) => change({ [field]: e.target.value })}
                      />
                    )}
                  </div>
                )
              })}
              <Button
                label={'删除第' + (i + 1) + '行'}
                disabled={busy || rows.length === 1}
                icon="minus"
                onClick={() => set(rows.filter((_, k) => i !== k))}
              />
            </div>
          )
        })}
      </div>
      <div className="yp-entry-add">
        <Button
          icon="plus"
          disabled={busy || rows.length >= 1000}
          onClick={() => {
            addFocus.current = true
            set([...rows, {}])
          }}
        >
          添加一行
        </Button>
      </div>
    </Modal>
  )
}

// Compare prices only within one product and specification, excluding unusable batches.
function lowestPrices(offers) {
  const prices = new Map()
  for (const offer of offers) {
    if (unavailable(offer)) continue
    const key = productKey(offer)
    prices.set(key, Math.min(prices.get(key) ?? Infinity, fen(offer.price)))
  }
  return (offer) => !!offer && !unavailable(offer) && prices.get(productKey(offer)) === fen(offer.price)
}
function editLines(s, m) {
  m.open({
    type: 'manual',
    lines: s.rows.map((r) => ({ ...r.line, quantity: r.quantity, index: r.index })),
  })
}
export function Missing({ s, m }) {
  const missing = s.rows.filter((r) => !r.offers.length)
  const headings = s.sourceSheet?.columns ?? columns
  return (
    <Modal
      s={s}
      m={m}
      title={'没匹配到的商品（' + missing.length + ' 条）'}
      wide
      footer={<button className="primary" onClick={() => editLines(s, m)}>编辑清单</button>}
    >
      {s.sourceSheet && <p>以下内容按上传时的表格显示，空白项显示为「—」。</p>}
      <div className="yp-scroll yp-missing">
        <table>
          <thead>
            <tr>
              <th>清单行</th>
              {headings.map((c) => <th key={c}>{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {missing.map((r) => (
              <tr key={r.index}>
                <td>{s.rows.indexOf(r) + 1}</td>
                {(s.sourceSheet?.rows[r.index] ?? keys.map((field) =>
                  field === 'quantity' ? r.quantity : r.line[field]
                )).map((v, i) => <td key={i}>{v || '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
export function Choose({ s, m }) {
  const row = s.rows.find((r) => r.index === s.modal.index)
  const [index, set] = useState(row.choice)
  const next = row.offers[index]
  const different = next && !next.exact
  const prev = row.previousOffer
  const lowest = lowestPrices(row.offers)
  const name = [...new Set([row.line.product_name, row.line.standard_name].filter(Boolean))].join(' / ')
  return (
    <Modal
      s={s}
      m={m}
      title={'供货盟友 · ' + name}
      footer={
        <button
          className="primary"
          disabled={!!unavailable(next)}
          onClick={() => {
            m.revise(row.index, { choice: index })
            m.open(null)
            m.notify('已选中' + (next.supplier_name || '供货盟友'))
          }}
        >
          {different ? '确认改用此商品' : '确定选用'}
        </button>
      }
    >
      <p>
        第 {s.rows.indexOf(row) + 1} 行需求　{Object.values(identity(row.line)).filter(Boolean).join(' · ')}　×{' '}
        {row.quantity}
      </p>
      {prev && (
        <p className="yp-warn">
          原报价已变化，请重新选货。上次选择了 {prev.supplier_name} · {money(fen(prev.price))}
          {prev.batch_code && ' · 批号 ' + prev.batch_code}
          {prev.expiry_date && ' · 效期 ' + prev.expiry_date}
        </p>
      )}
      {different && <p className="yp-warn">所选商品与清单要求不同，请核对名称、规格、单位和厂家。</p>}
      {next && stock(next) !== null && stock(next) < row.quantity && (
        <p className="yp-warn">
          需要 {row.quantity}，这家只能提供 {stock(next)}。可换一家或按实际库存加购。
        </p>
      )}
      <div className="yp-allies" role="radiogroup" aria-label="供货盟友">
        {row.offers.map((o, i) => (
          <label key={i} className={'yp-ally' + (i === index ? ' picked' : '')}>
            <input
              type="radio"
              aria-label={'选择' + o.supplier_name}
              name="yp-offer"
              disabled={!!unavailable(o)}
              checked={index === i}
              onChange={() => set(i)}
            />
            <span className="yp-ally-info">
              <b>{o.supplier_name || '未提供企业名'}</b>
              {lowest(o) && <span className="yp-low-tag" title="相同商品和规格的可购货源最低单价">最低价</span>}
              <small>{Object.values(identity(o)).filter(Boolean).join(' · ')}</small>
              <small className="yp-ally-stock">
                <span>批号 {o.batch_code || '—'}</span>
                <span>效期 {expiry(o) || '—'}</span>
                <span>{stockText(o)}</span>
              </small>
              {(unavailable(o) || !o.exact) && <small className="warn">{unavailable(o) || '与清单不同'}</small>}
            </span>
            <strong>{money(fen(o.price))}</strong>
          </label>
        ))}
      </div>
    </Modal>
  )
}

function Download({ m, busy }) {
  return (
    <Button
      icon="download"
      title="模板含 3 行示例，可直接上传询价。只填商品名或通用名也可询价。"
      disabled={busy}
      onClick={() => m.run('正在下载模板', download)}
    >
      下载模板
    </Button>
  )
}

export function Quotes({ s, m }) {
  const picker = useRef(null)
  const [dropping, drop] = useState(false)
  const [failedFile, setFailedFile] = useState(null)
  useEffect(() => setFailedFile(null), [s.sequence, s.connection.session])
  const busy = !!s.busy,
    write = s.connection.write
  const ready = s.rows.filter((r) => r.choice >= 0).length
  const missing = s.rows.filter((r) => !r.offers.length).length
  const review = s.rows.length - ready - missing
  const words = s.search.toLowerCase().trim().split(/\s+/)
  const visible = s.rows.filter((row) => {
    if (s.filter === 'review' && (row.choice >= 0 || !row.offers.length)) return false
    if (s.filter === 'ready' && row.choice < 0) return false
    if (s.filter === 'missing' && row.offers.length) return false
    if (!s.search.trim()) return true
    const p = row.offers[row.choice]
    const text = [
      ...Object.values(identity(row.line)),
      ...(p ? Object.values(identity(p)) : []),
      ...row.offers.map((o) => o.supplier_name),
      row.previousOffer?.supplier_name,
    ]
      .join(' ')
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
  const page = Math.min(s.quotePage, Math.max(1, Math.ceil(visible.length / size)))
  const rows = visible.slice((page - 1) * size, page * size)
  const selected = rows.filter((row) => s.selection.includes(row.index))
  const amounts = selected.map(quoteAmount)
  const requested = selected.reduce((n, r) => n + r.quantity, 0)
  const quantity = amounts.reduce((n, r) => n + r.quantity, 0)
  const estimate = amounts.reduce((n, r) => n + r.amount, 0)
  const eligible = rows.filter((row) => row.choice >= 0)
  const all = eligible.length > 0 && eligible.length === selected.length
  const reset = (change) => m.patch({ selection: [], quotePage: 1, ...change })
  const manual = () => m.open({ type: 'manual' })

  function chooseFile() {
    if (!busy && m.requireConnection()) picker.current.click()
  }
  function upload(files) {
    if (!files?.length || busy || !m.requireConnection()) return
    if (files.length !== 1) {
      m.fail('一次只支持一份采购清单，请重新选择')
      return
    }
    const file = files[0]
    m.run('正在读取清单', async () => {
      setFailedFile(null)
      const { lines, ...sourceSheet } = await readSheet(file)
      const query = () => m.query(lines, file.name, false, undefined, sourceSheet)
      if (!s.rows.length) {
        try {
          return await query()
        } catch (e) {
          setFailedFile(file)
          throw e
        }
      }
      confirm(
        m,
        '替换当前清单',
        '将使用「' +
          file.name +
          '」中的 ' +
          lines.length +
          ' 行需求重新询价。当前清单和已选货源将被替换，购物车不受影响。',
        query,
        '替换并询价',
      )
    })
  }
  function remove(list) {
    const ids = new Set(list.map((p) => p.index))
    const rows = s.rows.filter((r) => !ids.has(r.index))
    if (!rows.length) reset({ rows, search: '', filter: 'all', title: '', sourceSheet: null })
    else m.patch({ rows, selection: s.selection.filter((index) => !ids.has(index)) })
    m.notify('已移除 ' + ids.size + ' 条商品')
  }
  function clear() {
    confirm(
      m,
      '清空表单',
      '清空后无法恢复，购物车不受影响。是否继续？',
      () => {
        reset({ rows: [], search: '', filter: 'all', title: '', sourceSheet: null, modal: null })
        m.notify('清单已清空')
      },
      '确认清空',
      true,
    )
  }
  function add(list) {
    try {
      const plan = addPlan(list)
      const shortage = plan.some((x) => x.quantity < x.requested)
      const unknown = plan.some((x) => stock(x.offer) === null)
      const go = () => m.add(plan)
      confirm(
        m,
        shortage ? '库存不足，请核对数量' : '确认加入购物车',
        <>
          <p className="yp-warn">本操作会修改调拨平台的购物车。</p>
          {unknown && <p>部分商品未提供库存，请按实际返回结果核对。</p>}
          {plan.map(({ offer, requested, quantity, amount }) => (
            <p key={offer.cloud_product_id}>
              {offer.product_name} · {offer.norms} · {offer.supplier_name}　{stockText(offer)}　需求{' '}
              {requested}，<b>加购 {quantity}</b> · {money(amount)}
            </p>
          ))}
          <p>
            预计商品金额 <Money value={plan.reduce((n, r) => n + r.amount, 0)} />
            ，不含运费。
          </p>
        </>,
        go,
        shortage ? '按库存加入购物车' : '确认加入',
      )
    } catch (e) {
      m.fail(e)
    }
  }
  return (
    <section
      className={'yp-pane' + (dropping ? ' dropping' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files')) drop(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) drop(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drop(false)
        upload(e.dataTransfer.files)
      }}
    >
      <div className="yp-tools yp-catalog-tools">
        <div className="yp-search">
          <Icon name="search" size={15} />
          <input
            type="search"
            autoComplete="off"
            aria-label="搜索报价表里的商品"
            placeholder="搜索商品名/通用名"
            value={s.search}
            onChange={(e) => reset({ search: e.target.value })}
          />
          {s.search && (
            <Button className="flat" icon="close" label="清空搜索" onClick={() => reset({ search: '' })} />
          )}
        </div>
        <div className="yp-inline yp-list-actions">
          <Download m={m} busy={busy} />
          <Button icon="edit" disabled={busy} onClick={manual} title="商品名或通用名填一项即可">
            手写采购清单
          </Button>
          <Button icon="upload" className="primary" disabled={busy} onClick={chooseFile} title="支持 XLSX、CSV，一次一份清单">
            上传采购清单
          </Button>
        </div>
        <input
          hidden
          ref={picker}
          type="file"
          accept=".xlsx,.csv"
          onChange={(e) => {
            upload(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {!!s.rows.length && (
        <div className="yp-meta">
          <div className="yp-summary">
            <span title={s.title} className="yp-file">{s.title}</span>
            <span className="yp-read-count">
              已读取 <b>{s.rows.length}</b> 条数据，匹配成功 <b>{ready}</b> 条，
              {review > 0 && <>待核对 <b className="warn">{review}</b> 条，</>}
              {missing > 0 ? (
                <button
                  className="yp-miss-button"
                  disabled={busy}
                  title="查看没匹配到的商品"
                  onClick={() => m.open({ type: 'missing' })}
                >
                  失败 <b>{missing}</b> 条
                </button>
              ) : '失败 0 条'}
            </span>
            {s.search && <small role="status">搜到 {visible.length} / 共 {s.rows.length} 条</small>}
          </div>
          <div className="yp-quote-controls">
            <div role="group" aria-label="筛选报价">
              {[
                ['all', '全部'],
                ['ready', '已选货源'],
                ['review', '待核对'],
                ['missing', '未匹配'],
              ].map(([k, t]) => (
                <button
                  key={k}
                  aria-pressed={s.filter === k}
                  className={s.filter === k ? 'current' : ''}
                  onClick={() => reset({ filter: k })}
                >
                  {t}
                </button>
              ))}
            </div>
            <div role="group" aria-label="清单操作">
              <Button className="flat" icon="edit" disabled={busy} onClick={() => editLines(s, m)}>
                编辑清单
              </Button>
              <Button
                className="flat"
                icon="refresh"
                disabled={busy}
                onClick={() =>
                  m.run('刷新报价', () =>
                    m.query(
                      s.rows.map((r) => ({ ...r.line, quantity: r.quantity })),
                      s.title,
                      true,
                    ),
                  )
                }
              >
                刷新报价
              </Button>
              <Button className="flat" icon="trash" disabled={busy} onClick={clear}>
                清空表单
              </Button>
            </div>
          </div>
        </div>
      )}
      {!s.rows.length && failedFile ? (
        <Empty icon="list" title="查询联盟商品失败">
          <small>清单「{failedFile.name}」已读取。可以重试，也可以重新上传。</small>
          <div className="yp-inline">
            <Button icon="refresh" className="primary" disabled={busy} onClick={() => upload([failedFile])}>
              重试
            </Button>
            <Download m={m} busy={busy} />
          </div>
        </Empty>
      ) : !s.rows.length ? (
        <div className="yp-empty yp-list-drop">
          <Icon name="upload" size={36} />
          <b>拖入采购清单，开始询价</b>
          <small>支持 XLSX、CSV，最多 1000 行、12 MB。也可以手动填写。</small>
          <button
            className="yp-upload-target"
            disabled={busy}
            aria-label="拖入采购清单，或按回车选择文件"
            title="支持 XLSX、CSV，最多 1000 行、12 MB"
            onClick={chooseFile}
          />
          <div className="yp-inline yp-list-actions">
            <Button icon="edit" disabled={busy} onClick={manual}>手写采购清单</Button>
            <Button icon="upload" className="primary" disabled={busy} onClick={chooseFile}>上传采购清单</Button>
          </div>
        </div>
      ) : !rows.length ? (
        <Empty icon="search" title={s.search ? '报价表里没有匹配的商品' : '没有符合条件的商品'}>
          <div className="yp-inline">
            {s.search && <button className="primary" onClick={() => reset({ search: '' })}>清空搜索</button>}
            {s.filter !== 'all' && <button onClick={() => reset({ search: '', filter: 'all' })}>查看全部</button>}
            <Download m={m} busy={busy} />
          </div>
        </Empty>
      ) : (
        <div className="yp-sheet" key={s.sequence + ':' + page}>
          <div className="yp-scroll">
            <table className="yp-catalog">
              <thead>
                <tr>
                  <th>
                    <Check
                      label="全选本页可采购商品"
                      disabled={!eligible.length || busy}
                      on={all}
                      change={() => m.patch({ selection: all ? [] : eligible.map((r) => r.index) })}
                    />
                    <span>全选本页可采购商品</span>
                  </th>
                  {[
                    '商品名 / 通用名',
                    '规格 / 生产厂家',
                    '在售盟友',
                    '供应商 / 库存',
                    '链盟供价',
                    '批号 / 效期',
                    '采购数量',
                    '操作',
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const p = r.offers[r.choice],
                    info = p || r.line
                  const toggle = () => !busy && p && m.patch({ selection: checked(s.selection, r.index) })
                  const isPicked = s.selection.includes(r.index)
                  const count = supplierCount(r.offers)
                  return (
                    <tr key={r.index} className={isPicked ? 'picked' : ''} onClick={rowClick(toggle)}>
                      <td>
                        <Check
                          label={'选择第' + (r.index + 1) + '行'}
                          on={isPicked}
                          disabled={!p || busy}
                          change={toggle}
                        />
                      </td>
                      <td>
                        <Product p={info} />
                        {p && !p.exact && <small className="warn">已选替代品</small>}
                      </td>
                      <td>
                        <span className="clip" title={info.norms}>
                          {info.norms || '—'} {info.unit && ' / ' + info.unit}
                        </span>
                        <small className="clip" title={info.factory_name}>
                          {info.factory_name || '—'}
                        </small>
                      </td>
                      <td>
                        {r.offers.length ? (
                          <button
                            className={'yp-select' + (p ? '' : ' warn')}
                            disabled={busy}
                            title="查看各家报价、批号、效期、库存，切换供货盟友"
                            onClick={() => m.open({ type: 'choose', index: r.index })}
                          >
                            {p ? count + ' 家在售' : '待核对'}
                            <Icon name="down" size={13} />
                          </button>
                        ) : (
                          <span className="warn">未匹配</span>
                        )}
                      </td>
                      <td>
                        {p ? (
                          <>
                            <span className="clip" title={p.supplier_name}>{p.supplier_name || '未提供企业名'}</span>
                            <small className={stock(p) === null || stock(p) < r.quantity ? 'warn' : ''}>
                              {stockText(p)}
                            </small>
                          </>
                        ) : (
                          <>
                            <span className="warn">{reviewHint(r)}</span>
                            {r.previousOffer && (
                              <small className="clip" title={r.previousOffer.supplier_name}>
                                原 {r.previousOffer.supplier_name}
                              </small>
                            )}
                          </>
                        )}
                      </td>
                      <td>
                        {r.previousOffer ? (
                          <small>原价 {money(fen(r.previousOffer.price))}</small>
                        ) : (
                          <strong className={p && lowestPrices(r.offers)(p) ? 'yp-low' : ''}
                            title="调拨平台返回的单价，红色标注相同商品和规格的可购货源最低价">
                            {money(fen(p?.price))}
                          </strong>
                        )}
                      </td>
                      <td>{p ? <Batch p={p} /> : '—'}</td>
                      <td>
                        <Quantity
                          label={info.product_name || info.standard_name}
                          value={r.quantity}
                          disabled={busy}
                          onChange={(qty) =>
                            validQty(qty)
                              ? m.revise(r.index, { quantity: Number(qty) })
                              : m.fail('请输入 1 到 100000 的整数')
                          }
                        />
                      </td>
                      <td>
                        <div className="yp-inline">
                          <Button
                            icon="cart"
                            className="flat accent"
                            label={'加入购物车 · ' + (info.product_name || info.standard_name)}
                            disabled={!p || !write || busy}
                            onClick={() => add([r])}
                          />
                          <Button
                            icon="trash"
                            className="flat"
                            label="移除商品"
                            disabled={busy}
                            onClick={() => remove([r])}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {visible.length > size && (
            <Pager disabled={busy} page={page} size={size} total={visible.length} go={(quotePage) => reset({ quotePage })} />
          )}
          <div className="yp-foot">
            <span>
              已选 <b>{selected.length}</b> 项
            </span>
            <span>
              预计加购 <b>{quantity}</b>
              {requested > quantity && <span className="warn">（缺 {requested - quantity}）</span>}
            </span>
            <span>
              预计货款 <Money value={estimate} />
            </span>
            <span className="grow" />
            <button disabled={!selected.length || busy} onClick={() => remove(selected)}>
              移除商品
            </button>
            <Button
              icon="cart"
              className="primary"
              disabled={!write || !selected.length || busy}
              onClick={() => add(selected)}
            >
              加入购物车
            </Button>
          </div>
        </div>
      )}
      {dropping && (!!s.rows.length || failedFile) && <div className="yp-drop">松开以上传 XLSX 或 CSV 清单</div>}
    </section>
  )
}
