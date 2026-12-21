import {
  addPlan,
  clean,
  fen,
  money,
  identity,
  productKey,
  stock,
  unavailable,
  validQty,
  validateLines,
} from '../shared/domain.js'
import { columns, keys } from '../shared/sheet.js'
import { checked } from './model.js'
import { download, readFile } from './files.js'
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
const { useState, useEffect, useRef } = React
const size = 30
const stockText = (p) => (stock(p) === null ? '库存待核实' : '库存 ' + stock(p) + (p.unit || ''))
const supplierCount = (offers) => new Set(offers.map((o) => o.supplier_id)).size

function Suggest({ m, s, row, field, label, change }) {
  const [active, focus] = useState(false),
    [results, set] = useState([]),
    [hint, note] = useState('')
  const term = clean(row[field])
  useEffect(() => {
    set([])
    note('')
    if (!active || !term) return
    const local = s.products
      .filter((p) => [p.product_name, p.standard_name, p.factory_name].some((v) => v.includes(term)))
      .slice(0, 8)
    if (local.length) {
      set(local)
      return
    }
    if (term.length < 2) return
    let closed = false
    const timer = setTimeout(async () => {
      try {
        note('查询中…')
        const list = await m.call('lookup', { name: term })
        if (!closed) {
          set(list)
          note(list.length ? '' : '暂无候选，可继续填写')
        }
      } catch (e) {
        if (!closed) note(e.message)
      }
    }, 300)
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [active, term, s.products])
  return (
    <div className="yp-suggest">
      <input
        aria-label={label}
        autoComplete="off"
        maxLength={160}
        value={row[field] || ''}
        onChange={(e) => change({ [field]: e.target.value })}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
      />
      {active && (!!results.length || hint) && (
        <div>
          {hint && <small>{hint}</small>}
          {results.map((p) => (
            <button
              key={productKey(p)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                change(identity(p))
                focus(false)
              }}
            >
              <b>
                {p.product_name} · {p.standard_name}
              </b>
              <small>
                {p.norms} {p.unit} · {p.factory_name}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
export function Manual({ s, m }) {
  const [rows, set] = useState(() => s.modal.lines ?? [{}, {}, {}])
  function submit() {
    m.run('查询报价', () => {
      const lines = validateLines(rows.filter((r) => keys.some((f) => clean(r[f]))))
      return m.query(lines, '手写采购清单')
    })
  }
  return (
    <Modal
      s={s}
      m={m}
      title="手写采购清单"
      wide
      footer={
        <button className="primary" disabled={!!s.busy} onClick={submit}>
          生成报价表
        </button>
      }
    >
      <p>
        商品名、通用名至少填一项。数量留空按 1 计算。
        {s.connection.mode === 'live' && '输入名称会向调拨平台查询候选。'}
      </p>
      <div className="yp-manual">
        <div>
          {columns.map((c) => (
            <b key={c}>{c}</b>
          ))}
        </div>
        {rows.map((r, i) => {
          const change = (values) => set(rows.map((t, k) => (i === k ? { ...r, ...values } : t)))
          return (
            <div key={i}>
              {keys.map((f, j) => {
                const label = '第' + (i + 1) + '行' + columns[j]
                return j < 2 ? (
                  <Suggest key={f} {...{ s, m, field: f, row: r, label, change }} />
                ) : (
                  <input
                    aria-label={label}
                    key={f}
                    maxLength={160}
                    value={r[f] ?? ''}
                    placeholder={j === 5 ? '1' : ''}
                    onChange={(e) => change({ [f]: e.target.value })}
                  />
                )
              })}
              <Button
                label={'删除第' + (i + 1) + '行'}
                className="flat"
                icon="trash"
                onClick={() => set(rows.length === 1 ? [{}] : rows.filter((_, k) => i !== k))}
              />
            </div>
          )
        })}
        <Button icon="plus" onClick={() => set([...rows, {}])}>
          添加一行
        </Button>
      </div>
    </Modal>
  )
}
export function Choose({ s, m }) {
  const row = s.rows.find((r) => r.index === s.modal.index)
  const [index, set] = useState(row.choice)
  const next = row.offers[index]
  const different = next && !next.exact
  return (
    <Modal
      s={s}
      m={m}
      title="选择供货盟友"
      wide
      footer={
        <button
          className="primary"
          disabled={!!unavailable(next)}
          onClick={() => {
            m.revise(row.index, { choice: index })
            m.open(null)
          }}
        >
          {different ? '确认改用此商品' : '确认选择'}
        </button>
      }
    >
      <p>
        第 {row.index + 1} 行需求　{Object.values(identity(row.line)).filter(Boolean).join(' · ')}　×{' '}
        {row.quantity}
      </p>
      {different && <p className="yp-warn">所选商品与清单要求不同，请核对名称、规格、单位和厂家。</p>}
      <div className="yp-scroll">
        <table>
          <thead>
            <tr>
              {['选择', '货源', '商品 / 通用名', '规格 / 厂家', '批号 / 效期', '库存', '链盟供价'].map(
                (h) => (
                  <th key={h}>{h}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {row.offers.map((o, i) => (
              <tr key={i} className={i === index ? 'picked' : ''} onClick={() => !unavailable(o) && set(i)}>
                <td>
                  <input
                    type="radio"
                    aria-label={'选择' + o.supplier_name}
                    name="yp-offer"
                    disabled={!!unavailable(o)}
                    checked={index === i}
                    onChange={() => set(i)}
                  />
                </td>
                <td>
                  {o.supplier_name}
                  <small className={unavailable(o) || !o.exact ? 'warn' : ''}>
                    {unavailable(o) || (!o.exact ? '与清单不同' : i === 0 ? '匹配 · 最低单价' : '匹配')}
                  </small>
                </td>
                <td>
                  <Product p={o} />
                </td>
                <td>
                  {o.norms} / {o.unit}
                  <small>{o.factory_name}</small>
                </td>
                <td>
                  <Batch p={o} />
                </td>
                <td>{stock(o) ?? '—'}</td>
                <td>
                  <Money value={fen(o.price)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
export function Quotes({ s, m }) {
  const picker = useRef(null)
  const [dropping, drop] = useState(false)
  const busy = !!s.busy,
    demo = s.connection.mode === 'demo',
    write = s.connection.write
  const ready = s.rows.filter((r) => r.choice >= 0).length
  const missing = s.rows.filter((r) => !r.offers.length).length
  const review = s.rows.length - ready - missing
  const visible = s.rows.filter((row) => {
    if (s.filter === 'review' && (row.choice >= 0 || !row.offers.length)) return false
    if (s.filter === 'missing' && row.offers.length) return false
    const p = row.offers[row.choice]
    const text = [
      ...Object.values(identity(row.line)),
      ...(p ? Object.values(identity(p)) : []),
      ...row.offers.map((o) => o.supplier_name),
    ]
      .join(' ')
      .toLowerCase()
    return s.search
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((w) => text.includes(w))
  })
  const page = Math.min(s.quotePage, Math.max(1, Math.ceil(visible.length / size)))
  const rows = visible.slice((page - 1) * size, page * size)
  const selected = rows.filter((row) => s.selection.includes(row.index))
  const eligible = rows.filter((row) => row.choice >= 0)
  const all = eligible.length > 0 && eligible.length === selected.length
  const reset = (change) => m.patch({ selection: [], quotePage: 1, ...change })
  const manual = () => m.open({ type: 'manual' })
  const example = () => m.run('载入清单', () => m.query(s.info.example, '示例清单'))
  function upload(files) {
    if (!files?.length || busy) return
    if (files.length !== 1) {
      m.fail('一次只支持一份采购清单，请重新选择')
      return
    }
    const file = files[0]
    m.run('正在读取清单并查询报价', async () => m.query(await readFile(file), file.name))
  }
  function remove(list) {
    const ids = new Set(list.map((p) => p.index))
    reset({ rows: s.rows.filter((r) => !ids.has(r.index)) })
  }
  function add(list) {
    try {
      const plan = addPlan(list)
      const shortage = plan.some((x) => x.quantity < x.requested)
      const unknown = plan.some((x) => stock(x.offer) === null)
      const go = () => m.add(plan)
      if (shortage || unknown || !demo) {
        confirm(
          m,
          shortage ? '库存不足，请核对数量' : '确认加入购物车',
          <>
            {!demo && <p className="yp-warn">本操作会修改调拨平台的购物车。</p>}
            {unknown && <p>部分商品未提供库存，请按实际返回结果核对。</p>}
            {plan.map(({ offer, requested, quantity }) => (
              <p key={offer.cloud_product_id}>
                {offer.product_name} · {offer.norms} · {offer.supplier_name}　{stockText(offer)}　需求{' '}
                {requested}，<b>加购 {quantity}</b>
              </p>
            ))}
          </>,
          go,
          shortage ? '按库存加入购物车' : '确认加入',
        )
      } else m.run('加入购物车', go)
    } catch (e) {
      m.fail(e)
    }
  }
  return (
    <section
      className={'yp-pane' + (dropping ? ' dropping' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        drop(true)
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
      <div className="yp-tools">
        <label className="yp-search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="搜索商品、厂家或供货盟友"
            value={s.search}
            onChange={(e) => reset({ search: e.target.value })}
          />
        </label>
        <span className="grow" />
        <Button icon="download" onClick={() => download(s.info.example || [])}>
          下载模板
        </Button>
        <Button icon="edit" onClick={manual}>
          手写采购清单
        </Button>
        <Button icon="upload" className="primary" disabled={busy} onClick={() => picker.current.click()}>
          上传采购清单
        </Button>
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
          <span title={s.title} className="yp-file">
            {s.title}
          </span>
          {[
            ['all', '全部', s.rows.length],
            ['review', '待核对', review],
            ['missing', '未匹配', missing],
          ].map(([k, t, n]) => (
            <button key={k} className={s.filter === k ? 'current' : ''} onClick={() => reset({ filter: k })}>
              {t} {n}
            </button>
          ))}
          <span className="grow" />
          <Button
            className="flat"
            icon="edit"
            onClick={() =>
              m.open({ type: 'manual', lines: s.rows.map((r) => ({ ...r.line, quantity: r.quantity })) })
            }
          >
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
          <Button
            className="flat"
            onClick={() =>
              confirm(
                m,
                '清空报价表',
                '只清空当前清单和报价，不影响购物车。',
                () => {
                  reset({ rows: [], search: '', filter: 'all' })
                  m.open(null)
                },
                '清空',
                true,
              )
            }
          >
            清空
          </Button>
        </div>
      )}
      {!s.rows.length ? (
        <Empty title="拖入采购清单，开始询价">
          <small>支持 XLSX、CSV，一次一份，最多 1000 行</small>
          {demo && (
            <button disabled={!s.info.example || busy} onClick={example}>
              载入示例清单
            </button>
          )}
        </Empty>
      ) : !rows.length ? (
        <Empty icon="search" title="没有符合条件的商品">
          <button onClick={() => reset({ search: '', filter: 'all' })}>查看全部</button>
        </Empty>
      ) : (
        <div className="yp-sheet" key={s.sequence + ':' + page}>
          <div className="yp-scroll">
            <table className="yp-quote">
              <thead>
                <tr>
                  <th>
                    <Check
                      label="全选本页可采购商品"
                      disabled={!eligible.length}
                      on={all}
                      change={() => m.patch({ selection: all ? [] : eligible.map((r) => r.index) })}
                    />
                  </th>
                  {[
                    '商品名 / 通用名',
                    '规格 / 生产厂家',
                    '在售盟友',
                    '当前报价',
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
                  const toggle = () => p && m.patch({ selection: checked(s.selection, r.index) })
                  const isPicked = s.selection.includes(r.index)
                  const count = supplierCount(r.offers)
                  return (
                    <tr key={r.index} className={isPicked ? 'picked' : ''} onClick={rowClick(toggle)}>
                      <td>
                        <Check
                          label={'选择第' + (r.index + 1) + '行'}
                          on={isPicked}
                          disabled={!p}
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
                        {count ? (
                          <button
                            className={'yp-select' + (p ? '' : ' warn')}
                            onClick={() => m.open({ type: 'choose', index: r.index })}
                          >
                            {p ? count + ' 家在售' : '待核对'}
                            <Icon name="down" size={14} />
                          </button>
                        ) : (
                          <span className="warn">未匹配</span>
                        )}
                      </td>
                      <td>
                        {p ? (
                          <>
                            <span className="clip" title={p.supplier_name}>
                              {p.supplier_name}
                            </span>
                            <small className={stock(p) === null || stock(p) < r.quantity ? 'warn' : ''}>
                              {stockText(p)}
                            </small>
                          </>
                        ) : count ? (
                          '请选择货源'
                        ) : (
                          '请核对品名'
                        )}
                      </td>
                      <td>
                        <Money value={fen(p?.price)} />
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
            <Pager page={page} size={size} total={visible.length} go={(quotePage) => reset({ quotePage })} />
          )}
          <div className="yp-foot">
            <span>
              已选 <b>{selected.length}</b> 项
            </span>
            <span>
              数量 <b>{selected.reduce((n, r) => n + r.quantity, 0)}</b>
            </span>
            <span>
              合计{' '}
              <Money value={selected.reduce((n, r) => n + fen(r.offers[r.choice].price) * r.quantity, 0)} />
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
      {dropping && <div className="yp-drop">松开以上传 XLSX 或 CSV 清单</div>}
    </section>
  )
}
