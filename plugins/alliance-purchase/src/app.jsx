import { createModel } from './model.js'
import { Button, ErrorNote, Icon, Modal, confirm } from './ui.jsx'
import { Choose, Manual, Missing, Quotes } from './quotes.jsx'
import { Cart, Checkout, History, OrderDialog } from './orders.jsx'
import css from './style.css'
import quoteCss from './quotes.css'
import orderCss from './orders.css'

const id = '@yesgo-dsh/alliance-purchase'
const { useEffect, useRef, useSyncExternalStore } = React
function Config({ s, m }) {
  const url = useRef(),
    key = useRef(),
    retain = useRef()
  const live = s.connection.mode === 'live'
  function connect() {
    m.run('正在连接', async () => {
      const token = key.current.value
      key.current.value = ''
      await m.connect(url.current.value, token, retain.current.checked)
    })
  }
  return (
    <Modal
      title="接口配置"
      s={s}
      m={m}
      footer={
        <button className="primary" type="submit" form="yp-connect" disabled={!!s.busy}>
          {live ? '切换连接' : '连接调拨平台'}
        </button>
      }
    >
      <form
        id="yp-connect"
        className="yp-form"
        onSubmit={(e) => {
          e.preventDefault()
          connect()
        }}
      >
        {live ? (
          <div className="yp-access">
            <div>
              <b>
                {s.connection.write ? '可写入' : '只读'} · {new URL(s.connection.url).host}
              </b>
              <small>
                {s.connection.write
                  ? '可修改购物车、保存地址、提交订单。' +
                    (s.connection.remove ? '可删除采购记录。' : '未开放采购记录删除权限。')
                  : '可询价、查看购物车和订单。需要采购时，请联系管理员为此平台开通写入权限。'}
              </small>
            </div>
            <button type="button" disabled={!!s.busy} onClick={() => m.run('正在断开', m.disconnect)}>
              断开连接
            </button>
          </div>
        ) : (
          s.modal.required && (
            <p role="status" className="yp-config-hint">
              {s.modal.resumeModal
                ? '手写清单已保留。请先连接调拨平台，再核对清单并生成报价表。'
                : '请先连接调拨平台，再上传采购清单。'}
            </p>
          )
        )}
        {live && <small>如需切换账号，请重新填写。切换或断开连接会清空当前清单和报价。</small>}
        <label>
          API 地址
          <input
            type="url"
            required
            ref={url}
            defaultValue={s.connection.url || ''}
            placeholder="https://"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label>
          Token
          <input
            ref={key}
            type="password"
            required
            placeholder="粘贴 Token"
            autoComplete="new-password"
          />
        </label>
        <label className="yp-remember">
          <input
            type="checkbox"
            ref={retain}
            disabled={!!s.busy}
            {...(live
              ? { checked: s.connection.retained, onChange: (e) => m.setRetention(e.target.checked) }
              : { defaultChecked: true })}
          />
          刷新此标签页自动恢复连接
        </label>
        <small>
          连接后会读取购物车和近期采购记录。刷新后需重新导入清单，重启 DSH 后需重新连接。
          Token 仅保留在服务内存中，会随查询参数发送，请使用可信的 HTTPS 地址。
        </small>
      </form>
    </Modal>
  )
}
function Dialog({ s, m }) {
  const d = s.modal
  if (!d) return null
  const View = { config: Config, manual: Manual, choose: Choose, missing: Missing }[d.type]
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
  return <OrderDialog s={s} m={m} />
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
    m.restore()
  }, [m])
  const tabs = [
    ['quote', '联盟采购'],
    ['cart', '购物车', s.cart.reduce((n, g) => n + g.goods.length, 0)],
    ['history', '采购历史', s.history?.total ?? s.history?.list?.length],
  ]
  const View = s.checkout ? Checkout : { quote: Quotes, cart: Cart, history: History }[s.tab]
  return (
    <div className="yp">
      <style>{css}</style>
      <style>{quoteCss}</style>
      <style>{orderCss}</style>
      <header className="yp-top">
        <div className="yp-mark">
          <Icon size={22} />
        </div>
        <div className="yp-heading">
          <h2>联盟采购</h2>
          <small>比价采购：上传采购清单、获取盟友报价、选购下单</small>
        </div>
        {s.connection.mode === 'live' && s.connection.write && (
          <span className="yp-mode live" title={new URL(s.connection.url).host}>
            可写入
          </span>
        )}
        <Button icon="settings" disabled={!!s.busy} onClick={() => m.open({ type: 'config' })}>
          接口配置
        </Button>
      </header>
      <nav aria-label="联盟采购">
        {tabs.map(([k, label, n]) => (
          <button
            key={k}
            aria-current={k === s.tab ? 'page' : undefined}
            disabled={!!s.busy}
            onClick={() => m.go(k)}
          >
            <Icon name={'tab-' + k} size={18} />
            {label}
            {n > 0 && <span aria-live="polite" className={k === 'cart' ? 'cart' : ''}>{n}</span>}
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
  let storage
  try {
    storage = window.sessionStorage
  } catch {
    // Some WebViews block session storage. Manual connection remains available.
  }
  const m = createModel(undefined, storage)
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: id }, () => <Page m={m} />))
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id, order: 6, label: () => '联盟采购' }, () => (
      <Icon size={19} />
    )),
  )
}
plugin = { inject: ['slots', 'layout'], apply }
