import { fen, money, expiry, subtotal } from '../shared/domain.js'
import regions from './regions.json'
const { useEffect, useRef, useState } = React
const icons = {
  bag: 'M4 7h16l1 14H3L4 7ZM8 9V6a4 4 0 0 1 8 0v3M9 14l2 2 4-4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  cart: 'M2 3h3l3 13h11l3-9H6M10 20a1 1 0 1 0-2 0 1 1 0 0 0 2 0Zm10 0a1 1 0 1 0-2 0 1 1 0 0 0 2 0Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
  edit: 'M16 4l4 4-11 11-5 1 1-5L16 4ZM14 6l4 4M13 20h8',
  trash: 'M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  down: 'M6 9l6 6 6-6',
  back: 'M20 12H4m7-7-7 7 7 7',
  settings: 'M5 4v6m0 4v6M12 4v2m0 4v10M19 4v10m0 4v2M3 10h4v4H3ZM10 6h4v4h-4ZM17 14h4v4h-4Z',
  store: 'M3 10l2-6h14l2 6M4 13v7h16v-7M9 20v-6h6v6M3 10q3 5 6 0 3 5 6 0 3 5 6 0',
  history: 'M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v6l4 2',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  refresh: 'M3 12a9 9 0 1 1 2 6M3 5v7h7',
  list: 'M4 4h16v16H4ZM8 8h8M8 12h8M8 16h5',
}
export function Icon({ name = 'bag', size = 16 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
    >
      <path d={icons[name]} />
    </svg>
  )
}
export function Button({ icon, label, children, ...props }) {
  return (
    <button type="button" {...(label ? { title: label, 'aria-label': label } : {})} {...props}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
}
export function Empty({ icon = 'bag', title, children }) {
  return (
    <div className="yp-empty">
      <Icon name={icon} size={36} />
      <b>{title}</b>
      {children}
    </div>
  )
}
export function ErrorNote({ s, m }) {
  return s.error ? (
    <div className="yp-error" role="alert">
      <span>{s.error}</span>
      <Button icon="close" label="关闭提示" onClick={() => m.patch({ error: '' })} />
    </div>
  ) : null
}
export function Modal({ s, m, title, wide, children, footer }) {
  const ref = useRef(null)
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  const close = () => {
    if (!s.busy) m.open(null)
  }
  return (
    <dialog
      ref={ref}
      className={'yp-modal' + (wide ? ' wide' : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header>
        <h3>{title}</h3>
        <Button className="flat" label="关闭" icon="close" disabled={!!s.busy} onClick={close} />
      </header>
      <div className="yp-dialog-body">{children}</div>
      <ErrorNote s={s} m={m} />
      <footer>
        {s.busy && <small role="status">{s.busy}…</small>}
        <span className="grow" />
        <button disabled={!!s.busy} onClick={close}>
          {footer ? '取消' : '关闭'}
        </button>
        {footer}
      </footer>
    </dialog>
  )
}
export function confirm(m, title, content, action, label = '确认', danger = false) {
  m.open({ type: 'confirm', title, content, action, label, danger })
}
export function Thumb({ p }) {
  const [failed, fail] = useState(false)
  const color = ['#2d8c86', '#3b72bc', '#d78b38', '#9466af', '#3393bd', '#628949'][
    Math.floor(Number(p.cloud_product_id || 0) / 10) % 6
  ]
  return !failed && /^https:\/\//i.test(p.image) ? (
    <img
      loading="lazy"
      referrerPolicy="no-referrer"
      className="yp-thumb"
      src={p.image}
      onError={() => fail(true)}
      alt=""
    />
  ) : (
    <svg className="yp-thumb" viewBox="0 0 48 48" aria-hidden="true" style={{ color }}>
      <rect width="48" height="48" rx="9" fill="currentColor" opacity=".08" />
      {p.unit === '瓶' ? (
        <g>
          <rect x="17" y="7" width="14" height="7" rx="1.8" fill="currentColor" />
          <path
            d="M18 14h12l4 5v18q0 3-3 3H17q-3 0-3-3V19Z"
            fill="white"
            stroke="currentColor"
            strokeOpacity=".32"
          />
          <path fill="currentColor" d="M14 21h20v12H14z" />
          <path stroke="white" d="M19 25h10m-10 4h6" />
        </g>
      ) : (
        <g transform="rotate(-8 24 24)">
          <path d="M8 16l5-5h27l-5 5z" fill="currentColor" opacity=".35" />
          <path d="M35 16l5-5v21l-5 5z" fill="currentColor" />
          <path d="M8 16h27v21H8z" fill="white" stroke="currentColor" strokeOpacity=".4" />
          <path d="M8 27q15 4 27-5v15H8z" fill="currentColor" opacity=".86" />
          <path d="M12 20h13m-13 3h9" stroke="currentColor" strokeWidth="1.7" />
        </g>
      )}
    </svg>
  )
}
export function Product({ p }) {
  return (
    <div className="yp-product">
      <Thumb key={p.image} p={p} />
      <span>
        <b title={p.product_name}>{p.product_name || p.standard_name || '—'}</b>
        <small title={p.standard_name}>{p.standard_name || '—'}</small>
      </span>
    </div>
  )
}
export function Batch({ p }) {
  return (
    <>
      {p.batch_code || '—'}
      <small>{expiry(p) || '—'}</small>
    </>
  )
}
export function Money({ value }) {
  return <strong className="yp-money">{money(value)}</strong>
}
export function Quantity({ value, onChange, disabled, label }) {
  const [v, set] = useState(String(value))
  useEffect(() => set(String(value)), [value])
  const commit = (n) => {
    set(String(value))
    if (String(value) !== String(n)) onChange(n)
  }
  return (
    <div className="yp-qty">
      <button
        aria-label={'减少' + label + '数量'}
        disabled={disabled || value <= 1}
        onClick={() => commit(value - 1)}
      >
        <Icon name="minus" size={13} />
      </button>
      <input
        inputMode="numeric"
        aria-label={label + '采购数量'}
        value={v}
        disabled={disabled}
        onChange={(e) => set(e.target.value)}
        onBlur={() => commit(v.trim())}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <button
        aria-label={'增加' + label + '数量'}
        disabled={disabled || value >= 100000}
        onClick={() => commit(Number(value) + 1)}
      >
        <Icon name="plus" size={13} />
      </button>
    </div>
  )
}
export function Check({ label, on, change, disabled }) {
  return <input type="checkbox" aria-label={label} checked={!!on} disabled={disabled} onChange={change} />
}
export function rowClick(fn) {
  return (e) => {
    if (!e.target.closest('button,input,select,label,a') && !window.getSelection()?.toString()) fn()
  }
}
export function Pager({ total, page, size = 20, go }) {
  const pages = Math.max(1, Math.ceil(total / size))
  return (
    <div className="yp-pager">
      <span>共 {total} 条</span>
      <button disabled={page <= 1} onClick={() => go(page - 1)}>
        上一页
      </button>
      <span>
        {page} / {pages}
      </span>
      <button disabled={page >= pages} onClick={() => go(page + 1)}>
        下一页
      </button>
    </div>
  )
}
export function Items({ items }) {
  return (
    <div className="yp-scroll">
      <table>
        <thead>
          <tr>
            {['商品 / 通用名', '规格 / 厂家', '批号 / 效期', '单价', '采购数量', '小计'].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((p, i) => (
            <tr key={i}>
              <td>
                <Product p={p} />
              </td>
              <td>
                {p.norms}
                <small>{p.factory_name}</small>
              </td>
              <td>
                <Batch p={p} />
              </td>
              <td>{money(fen(p.price))}</td>
              <td>
                {p.quantity} {p.unit}
              </td>
              <td>
                <Money value={subtotal(p)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function Address({ a }) {
  if (!a || !Object.keys(a).length) return <small>暂无收货信息</small>
  const province = regions.find((x) => x.value === Number(a.province_id))
  const city = province?.children?.find((x) => x.value === Number(a.city_id))
  const zone = city?.children?.find((x) => x.value === Number(a.zone_id))
  const area = [a.province || province?.name, a.city || city?.name, a.zone || zone?.name]
  return (
    <span className="yp-address">
      <b>
        {a.collect_goods_company}　{a.name}　{a.mobile}
      </b>
      <small>{[...new Set(area), a.address].filter(Boolean).join(' ') || '—'}</small>
    </span>
  )
}
export function AddressForm({ s, m }) {
  const [a, set] = useState(s.modal.address || {})
  const select = (field, label, items = [], reset = {}) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={a[field] ?? ''}
        onChange={(e) => set({ ...a, [field]: e.target.value, ...reset })}
      >
        <option value="">请选择</option>
        {items.map((o) => (
          <option key={o.value} value={o.value}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )
  const provinces = regions.find((x) => x.value === Number(a.province_id))
  const city = provinces?.children?.find((x) => x.value === Number(a.city_id))
  const input = (field, label) => (
    <label>
      {label}
      <input
        maxLength={200}
        value={a[field] || ''}
        onChange={(e) => set({ ...a, [field]: e.target.value })}
      />
    </label>
  )
  return (
    <Modal
      s={s}
      m={m}
      title={a.shipping_address_id ? '编辑收货地址' : '新增收货地址'}
      footer={
        <button
          className="primary"
          disabled={!!s.busy}
          onClick={() => m.run('保存地址', () => m.saveAddress(a))}
        >
          {s.connection.mode === 'demo' ? '保存模拟地址' : '确认保存到平台'}
        </button>
      }
    >
      <div className="yp-form">
        {input('collect_goods_company', '收货单位')}
        <div>
          {input('name', '联系人')}
          {input('mobile', '联系电话')}
        </div>
        <div>
          {select('province_id', '省', regions, { city_id: '', zone_id: '' })}
          {select('city_id', '市', provinces?.children, { zone_id: '' })}
          {select('zone_id', '区县', city?.children)}
        </div>
        {input('address', '详细地址')}
        {s.connection.mode === 'demo' && <small>仅用于模拟，请填写虚构的收货信息。</small>}
      </div>
    </Modal>
  )
}
