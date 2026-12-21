import { createModel } from './model.js'
import { Address, AddressForm, Button, Empty, ErrorNote, Icon, Items, Modal, confirm } from './ui.jsx'
import { Choose, Manual, Quotes } from './quotes.jsx'
import { Cart, Checkout, History } from './orders.jsx'
import { download } from './files.js'
import css from './style.css'

const id = '@yesgo-dsh/alliance-purchase'
const { useRef, useSyncExternalStore } = React
function Config({ s, m }) {
  const url = useRef(),
    key = useRef()
  const live = s.connection.mode === 'live'
  function connect() {
    m.run('正在连接', async () => {
      const token = key.current.value
      key.current.value = ''
      await m.connect(url.current.value, token)
    })
  }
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
            ? '更换连接后将清空当前报价，重新读取平台购物车和采购历史。'
            : '请填写正式调拨平台的地址和 Token。连接时将读取购物车和近期采购记录。'}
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
        {live && (
          <button disabled={!!s.busy} onClick={() => m.run('正在断开', m.disconnect)}>
            断开连接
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
        <span className={'yp-mode' + (!live ? ' offline' : write ? ' live' : '')}>
          {!live ? '正式环境 · 待配置' : write ? '正式环境 · 可写入' : '正式环境 · 只读'}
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
            disabled={!live || !!s.busy}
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
      {live ? (
        <View s={s} m={m} key={s.connection.session} />
      ) : (
        <section className="yp-pane">
          <Empty icon="settings" title="连接调拨平台">
            <small>配置正式接口后，即可询价、查看购物车和采购历史。</small>
            <div className="yp-inline">
              <button className="primary" disabled={!!s.busy} onClick={() => m.open({ type: 'config' })}>
                配置接口
              </button>
              <Button icon="download" onClick={download}>
                下载空白模板
              </Button>
            </div>
          </Empty>
        </section>
      )}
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
