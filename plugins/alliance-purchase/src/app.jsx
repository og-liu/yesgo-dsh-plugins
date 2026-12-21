import { createModel, demo } from './model.js'
import { Address, AddressForm, Button, ErrorNote, Icon, Items, Modal, confirm } from './ui.jsx'
import { Choose, Manual, Quotes } from './quotes.jsx'
import { Cart, Checkout, History } from './orders.jsx'
import css from './style.css'

const id = '@yesgo-dsh/alliance-purchase'
const { useEffect, useRef, useSyncExternalStore } = React
function Config({ s, m }) {
  const url = useRef(),
    key = useRef()
  const live = s.connection.mode === 'live'
  function connect() {
    m.run('正在连接', async () => {
      const next = await m.call('connect', { url: url.current.value, token: key.current.value })
      key.current.value = ''
      await m.switchConnection(next)
    })
  }
  const reset = () =>
    confirm(
      m,
      '重置模拟数据',
      '将清空本机的模拟购物车、订单和自填地址，重新载入示例清单。',
      async () => {
        await m.call('reset')
        await m.load(demo)
      },
      '确认重置',
      true,
    )
  return (
    <Modal
      title="接口配置"
      s={s}
      m={m}
      footer={
        <button className="primary" disabled={!!s.busy} onClick={connect}>
          连接调拨平台
        </button>
      }
    >
      <div className="yp-form">
        <p>
          {live
            ? '当前已切换到调拨平台。切换连接会清空当前报价。'
            : '当前使用本机模拟数据。切换后将读取平台购物车与近期采购记录。'}
        </p>
        <label>
          调拨平台地址
          <input
            type="url"
            ref={url}
            defaultValue={s.connection.url || ''}
            placeholder="https://..."
            autoComplete="off"
          />
        </label>
        <label>
          接口 Token
          <input ref={key} type="password" placeholder="仅保留在当前服务进程中" autoComplete="new-password" />
        </label>
        <small>
          请只连接可信的 HTTPS
          服务。凭据将随旧版接口的查询参数发送到该地址。默认只读，写入权限由本机服务控制。
        </small>
        {live ? (
          <button disabled={!!s.busy} onClick={() => m.run('切换到模拟环境', () => m.switchConnection(demo))}>
            断开并返回模拟环境
          </button>
        ) : (
          <button onClick={reset} disabled={!!s.busy}>
            重置模拟数据
          </button>
        )}
      </div>
    </Modal>
  )
}
function Dialog({ s, m }) {
  const d = s.modal
  if (!d) return null
  const View = { config: Config, manual: Manual, choose: Choose, address: AddressForm }[d.type]
  if (View) return <View s={s} m={m} />
  if (d.type === 'confirm')
    return (
      <Modal
        title={d.title}
        s={s}
        m={m}
        wide={d.label === '确认删除'}
        footer={
          <button
            className={d.danger ? 'danger' : 'primary'}
            disabled={!!s.busy}
            onClick={() => m.run('处理中', d.action)}
          >
            {d.label}
          </button>
        }
      >
        {d.content}
      </Modal>
    )
  const detail = d.type === 'detail',
    o = d.order
  return (
    <Modal s={s} m={m} title={detail ? '商品明细' : '收货信息'} wide={detail}>
      <p>
        {o.supplier_name}　{o.order_sn}
      </p>
      {detail ? (
        o.goods.length ? (
          <Items items={o.goods} />
        ) : (
          <small>订单未返回商品明细</small>
        )
      ) : (
        <Address a={o.receiving_info} />
      )}
    </Modal>
  )
}
function Pending({ s, m }) {
  const pending = s.info.pending
  if (!pending) return null
  const resolve = () =>
    confirm(
      m,
      '确认已核实订单结果',
      <>
        <p>请先在调拨平台核实订单是否生成，避免重复下单。解除限制不会重新提交或撤销订单。</p>
        <small>请求编号　{pending.id}</small>
      </>,
      async () => {
        await m.call('resolve', { requestId: pending.id, checked: true })
        m.patch({ modal: null, info: await m.call('info'), checkout: null })
        await m.reloadCart(true)
        await m.orders()
      },
      '我已核实，解除限制',
    )
  return (
    <div className="yp-warn yp-inline">
      <b>上一笔订单结果待核实，已暂停提交</b>
      <span className="grow" />
      <button onClick={() => m.go('history')}>查看采购历史</button>
      <button disabled={!s.connection.write} onClick={resolve}>
        已核实结果
      </button>
    </div>
  )
}
export function Page({ m }) {
  const s = useSyncExternalStore(m.subscribe, m.get)
  useEffect(() => {
    if (!m.get().loaded) m.run('正在加载', () => m.load(demo))
  }, [m])
  const live = s.connection.mode === 'live',
    write = s.connection.write
  const tabs = [
    ['quote', '联盟采购'],
    ['cart', '购物车', s.cart.reduce((n, g) => n + g.goods.length, 0)],
    ['history', '采购历史', s.history?.total],
  ]
  const View = s.checkout ? Checkout : { quote: Quotes, cart: Cart, history: History }[s.tab]
  return (
    <div className="yp">
      <style>{css}</style>
      <header className="yp-top">
        <div className="yp-mark">
          <Icon size={22} />
        </div>
        <h2>联盟采购</h2>
        <span className={'yp-mode' + (live && write ? ' live' : '')}>
          {!live ? '模拟环境 · 不会真实下单' : write ? '真实采购 · 可写入' : '调拨平台 · 只读'}
        </span>
        <span className="grow" />
        <Button icon="settings" disabled={!!s.busy} onClick={() => m.open({ type: 'config' })}>
          接口配置
        </Button>
      </header>
      <nav>
        {tabs.map(([k, label, n]) => (
          <button
            key={k}
            aria-current={k === s.tab ? 'page' : undefined}
            disabled={!!s.busy}
            onClick={() => m.go(k)}
          >
            {label}
            {n > 0 && <span className={k === 'cart' ? 'cart' : ''}>{n}</span>}
          </button>
        ))}
        <span className="grow" />
        {s.busy && <small role="status">{s.busy}…</small>}
      </nav>
      <Pending s={s} m={m} />
      {!s.modal && <ErrorNote s={s} m={m} />}
      <View s={s} m={m} key={s.connection.session} />
      {s.notice && (
        <div className="yp-toast" role="status">
          {s.notice}
        </div>
      )}
      <Dialog s={s} m={m} />
    </div>
  )
}
function apply(ctx) {
  const m = createModel()
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: id }, () => <Page m={m} />))
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id, order: 6, label: () => '联盟采购' }, () => (
      <Icon size={19} />
    )),
  )
}
plugin = { inject: ['slots', 'layout'], apply }
