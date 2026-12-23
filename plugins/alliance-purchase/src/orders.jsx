import {
  cartIssue,
  check,
  dates,
  fen,
  money,
  subtotal,
  totals,
  statusLabels,
  validQty,
} from '../shared/domain.js'
import { cartKey, picked, checked, blankFilter } from './model.js'
import { Button, Icon, Empty, Product, Batch, Money, Check, rowClick, Modal, confirm, Items } from './ui.jsx'
import regions from './regions.json'

function NeedConfig({ s, m }) {
  const cart = s.tab === 'cart'
  return (
    <section className="yp-pane">
      <Empty icon={cart ? 'cart' : 'history'} title={cart ? '连接后查看购物车' : '连接后查看采购历史'}>
        <p>请先填写调拨平台的 API 地址和 Token。</p>
        <Button className="primary" icon="settings" disabled={!!s.busy} onClick={() => m.open({ type: 'config' })}>
          接口配置
        </Button>
      </Empty>
    </section>
  )
}

function EmptyOrders({ s, m, reset }) {
  const cart = s.tab === 'cart'
  return (
    <Empty
      icon={cart ? 'cart' : 'history'}
      title={cart ? '购物车还是空的' : reset ? '暂无符合条件的订单' : '还没有采购记录'}
    >
      <div className="yp-inline">
        {reset && (
          <Button disabled={!!s.busy} onClick={reset}>
            查看近 30 天全部订单
          </Button>
        )}
        <Button className="accent" icon="upload" disabled={!!s.busy} onClick={() => m.go('quote')}>
          上传采购清单
        </Button>
      </div>
    </Empty>
  )
}

function Clip({ text, limit = 8 }) {
  const value = String(text ?? '').trim()
  const chars = Array.from(value)
  return (
    <span title={value}>{chars.length > limit ? chars.slice(0, limit).join('') + '...' : value || '—'}</span>
  )
}

function Delivery({ group, total }) {
  const plan = group.shipping_plan
  const fee = fen(plan.freight)
  return (
    <header className="yp-supplier">
      <Icon name="store" size={19} />
      <b>{group.supplier_name || '（未提供供应商名称）'}</b>
      {total.min > 0 && (
        <small>
          满 {money(total.min)} 配送
          {plan.allow_below_min_purchase === false && '（不满无法下单）'}
        </small>
      )}
      {total.free > 0 ? (
        <small>
          满 {money(total.free)} 包邮
          {fee > 0 && '（不满加收运费 ' + money(fee) + '）'}
        </small>
      ) : (
        fee !== null && <small>{fee > 0 ? '运费 ' + money(fee) : '免运费'}</small>
      )}
      {total.free > 0 && total.sum !== null && (
        <small className={total.waived ? 'accent' : 'warn'}>
          {total.waived ? '已免邮' : '再买 ' + money(total.free - total.sum) + ' 免邮'}
        </small>
      )}
    </header>
  )
}

function Summary({ total, checkout }) {
  return (
    <>
      <span>
        商品合计 <b>{money(total.sum)}</b>
      </span>
      <span>
        运费 <b>{total.waived ? '包邮' : money(total.fee)}</b>
      </span>
      <span>
        {checkout ? '应付总额' : '共计'} <Money value={total.total} />
      </span>
    </>
  )
}

function CartQuantity({ product, change, disabled }) {
  const current = String(product.quantity ?? '')
  return (
    <input
      type="text"
      className="yp-cart-quantity"
      inputMode="numeric"
      aria-label={product.product_name + '采购数量'}
      key={current}
      defaultValue={current}
      disabled={disabled}
      onBlur={(e) => {
        const value = e.currentTarget.value.trim()
        e.currentTarget.value = current
        if (value !== current) change(product, value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = current
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
      }}
    />
  )
}

// The cart, delivery list and historical detail show the same identifying
// fields. Only the live cart exposes selection and write operations.
function OrderLines({ items, cart }) {
  return (
    <div className="yp-scroll">
      <table className={'yp-order-table yp-order-lines' + (cart ? ' yp-cart-items' : '')}>
        <thead>
          <tr>
            {cart && <th className="yp-check-cell">{cart.selectAll}</th>}
            {['商品名 / 通用名', '规格 / 生产厂家', '批号 / 效期', '单价', '采购数量', '小计'].map(
              (field) => (
                <th key={field}>{field}</th>
              ),
            )}
            {cart && <th className="yp-order-action">操作</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((p, i) => {
            const id = cart && cartKey(cart.group, p)
            const on = cart && cart.keys.includes(id)
            const issue = cart?.issues.get(p)
            const toggle = () => cart.toggle(id)
            return (
              <tr key={id ?? i} onClick={cart ? rowClick(toggle) : undefined} className={on ? 'picked' : ''}>
                {cart && (
                  <td className="yp-check-cell">
                    <Check label={'选择' + p.product_name} on={on} change={toggle} disabled={cart.busy} />
                  </td>
                )}
                <td className="yp-o-name">
                  <Product p={p} />
                </td>
                <td className="yp-o-spec">
                  <span className="clip" title={p.norms}>
                    {[p.norms, p.unit].filter(Boolean).join(' / ') || '—'}
                  </span>
                  <small className="clip" title={p.factory_name}>
                    {p.factory_name || '—'}
                  </small>
                </td>
                <td className="yp-o-batch">
                  <Batch p={p} />
                </td>
                <td className="yp-o-price" data-label="单价">
                  {money(fen(p.price))}
                  {issue && <small className="warn">{issue}</small>}
                </td>
                <td className="yp-o-quantity" data-label="数量">
                  {cart ? (
                    <CartQuantity product={p} change={cart.change} disabled={cart.readOnly} />
                  ) : (
                    (p.quantity ?? '—')
                  )}
                </td>
                <td className="yp-o-subtotal" data-label="小计">
                  <Money value={subtotal(p)} />
                </td>
                {cart && (
                  <td className="yp-order-action">
                    <Button
                      icon="trash"
                      className="flat"
                      label="移除商品"
                      onClick={() => cart.remove([p])}
                      disabled={cart.readOnly}
                    />
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function Cart({ s, m }) {
  if (s.connection.mode !== 'live') return <NeedConfig s={s} m={m} />
  const { write } = s.connection
  const busy = !!s.busy
  function remove(items) {
    confirm(
      m,
      '从购物车删除',
      <>
        <p>将从调拨平台购物车移除以下 {items.length} 项商品。</p>
        <Items items={items} />
      </>,
      () => m.remove(items.map((p) => p.cloud_product_id)),
      '确认删除',
      true,
    )
  }
  function change(p, v) {
    if (!validQty(v)) return m.fail('请输入 1 到 100000 的整数')
    const action = () => m.changeCart(p, v)
    confirm(
      m,
      '确认修改平台购物车',
      p.product_name + ' · ' + p.norms + '，数量由 ' + p.quantity + ' 改为 ' + v,
      action,
      '确认修改',
    )
  }
  const refresh = () => m.run('刷新购物车', () => m.reloadCart(true))
  if (!s.cart.length) {
    return (
      <section className="yp-pane">
        {busy || s.error ? (
          <div className="yp-empty" role="status">
            {busy ? (
              s.busy + '…'
            ) : (
              <Button className="primary" onClick={refresh}>
                重新读取购物车
              </Button>
            )}
          </div>
        ) : (
          <EmptyOrders s={s} m={m} />
        )}
      </section>
    )
  }
  return (
    <section className="yp-pane yp-cart">
      <div className="yp-tools">
        <b>{s.cart.length} 家供应商</b>
        <small>{write ? '按供应商分别结算' : '只读模式下可核对金额，无法修改购物车或提交订单'}</small>
        <span className="grow" />
        <Button icon="refresh" disabled={busy} onClick={refresh}>
          刷新购物车
        </Button>
      </div>
      {s.cart.map((g) => {
        const selected = picked(g, s.cartPick)
        const all = selected.length === g.goods.length
        const total = totals(selected, g.shipping_plan)
        const issues = new Map(g.goods.map((p) => [p, cartIssue(p, g.supplier_id)]))
        const invalid = selected.filter((p) => issues.get(p)).length
        const blocked = invalid || total.blocked || total.total === null
        const keys = g.goods.map((p) => cartKey(g, p))
        const toggleAll = () =>
          m.patch({
            cartPick: all
              ? s.cartPick.filter((k) => !keys.includes(k))
              : [...new Set([...keys, ...s.cartPick])],
          })
        const selectAll = (
          <Check label={'全选' + g.supplier_name} change={toggleAll} on={all} disabled={busy} />
        )
        return (
          <article className="yp-group" key={g.supplier_id}>
            <Delivery group={g} total={total} />
            <OrderLines
              items={g.goods}
              cart={{
                group: g,
                keys: s.cartPick,
                busy,
                readOnly: !write || busy,
                change,
                remove,
                issues,
                selectAll,
                toggle: (id) => !busy && m.patch({ cartPick: checked(s.cartPick, id) }),
              }}
            />
            <div className="yp-foot yp-order-foot">
              <label className="yp-small-select">{selectAll} 全选</label>
              <span>
                已选 <b>{selected.length}</b> 项
              </span>
              <span className="grow" />
              {selected.length > 0 && blocked && (
                <span className="warn">
                  {invalid
                    ? invalid + ' 项商品需核对'
                    : total.total === null
                      ? '请刷新核对价格和运费'
                      : total.min === null
                        ? '请核对起配金额'
                        : '还差 ' + money(total.min - total.sum) + ' 起配'}
                </span>
              )}
              <Summary total={total} />
              <Button disabled={!write || busy || !selected.length} onClick={() => remove(selected)}>
                删除
              </Button>
              <Button
                className="primary"
                disabled={busy || !selected.length || !!blocked || !!s.info.pending}
                onClick={() => m.run('核对商品与配送信息', () => m.checkout(g))}
              >
                {write ? '去确认订单' : '查看结算明细'}
              </Button>
            </div>
          </article>
        )
      })}
    </section>
  )
}

function regionMatch(list, a, key) {
  const id = a[key + '_id']
  return (
    list?.find((x) => x.value === Number(id)) ??
    list?.find((x) => x.name === a[key] || x.value === Number(a[key]))
  )
}

function addressRegions(a) {
  const province = regionMatch(regions, a, 'province')
  const city = regionMatch(province?.children, a, 'city')
  const zone = regionMatch(city?.children, a, 'zone')
  return [province, city, zone]
}

function Recipient({ a }) {
  const selected = addressRegions(a)
  const names = ['province', 'city', 'zone'].map((key, i) => selected[i]?.name || a[key])
  const fullAddress = [...new Set(names), a.address].filter(Boolean).join(' ')
  return (
    <span className="yp-recipient">
      <span>
        <span>收货单位</span>
        {a.collect_goods_company || '—'}
        {Number(a.is_default) === 1 && <em>默认地址</em>}
      </span>
      <span>
        <span>联系人</span>
        {a.name || '—'}
      </span>
      <span>
        <span>联系电话</span>
        {a.mobile || '—'}
      </span>
      <span>
        <span>收货地址</span>
        {fullAddress || '—'}
      </span>
    </span>
  )
}

function PickAddress({ s, m }) {
  const [selected, set] = React.useState(s.checkout.address)
  function choose() {
    m.reviseOrder({ address: selected })
    m.open(null)
  }
  return (
    <Modal
      title="切换收货地址"
      wide
      s={s}
      m={m}
      footer={
        <Button className="primary" disabled={!selected || !!s.busy} onClick={choose}>
          确定
        </Button>
      }
    >
      <div className="yp-address-list">
        {s.checkout.addresses.map((a) => (
          <label key={a.shipping_address_id}>
            <input type="radio" name="yp-address" checked={selected === a} onChange={() => set(a)} />
            <Recipient a={a} />
          </label>
        ))}
      </div>
    </Modal>
  )
}

function AddressEditor({ s, m }) {
  const a = s.modal.address || {}
  const [selected, set] = React.useState(() => addressRegions(a))
  const [open, show] = React.useState(false)
  const [regionRequired, requireRegion] = React.useState(false)
  const [province, city, zone] = selected
  const busy = !!s.busy || !s.connection.write
  function change(index, item) {
    set([...selected.slice(0, index), item])
    if (index === 2) {
      show(false)
      requireRegion(false)
    }
  }
  function save(e) {
    e.preventDefault()
    if (busy) return
    if (!zone) {
      show(true)
      requireRegion(true)
      return
    }
    const fields = Object.fromEntries(new window.FormData(e.currentTarget))
    m.run('保存地址', () =>
      m.saveAddress({
        ...fields,
        shipping_address_id: a.shipping_address_id,
        province_id: province.value,
        city_id: city.value,
        zone_id: zone.value,
      }),
    )
  }
  const field = (name, label) => (
    <label>
      <span>{label}</span>
      <input
        required
        name={name}
        defaultValue={a[name] || ''}
        maxLength={name === 'mobile' ? 24 : 200}
        type={name === 'mobile' ? 'tel' : 'text'}
        disabled={busy}
      />
    </label>
  )
  return (
    <Modal
      s={s}
      m={m}
      title={a.shipping_address_id ? '修改收货地址' : '新增收货地址'}
      footer={
        <button className="primary" type="submit" form="yp-save-address" disabled={busy}>
          确认保存到平台
        </button>
      }
    >
      <form id="yp-save-address" className="yp-edit-address" onSubmit={save}>
        {field('collect_goods_company', '收货单位')}
        {field('name', '姓名')}
        {field('mobile', '手机号码')}
        <div>
          <span>地区</span>
          <Button aria-label="省市区" aria-expanded={open} disabled={busy} onClick={() => show(!open)}>
            {selected
              .filter(Boolean)
              .map((x) => x.name)
              .join(' / ') || '请选择'}
            <Icon name="down" />
          </Button>
        </div>
        {regionRequired && (
          <small role="alert" className="warn">
            请选择完整的省、市和区县
          </small>
        )}
        {open && (
          <section className="yp-regions">
            {[regions, province?.children, city?.children].map((items, i) => (
              <div key={i} role="group" aria-label={['省', '市', '区县'][i]}>
                {items?.length ? (
                  items.map((r) => (
                    <Button
                      className="flat"
                      key={r.value}
                      aria-pressed={r === selected[i]}
                      disabled={busy}
                      onClick={() => change(i, r)}
                    >
                      {r === selected[i] && '✓ '}
                      {r.name}
                      {i < 2 && ' ›'}
                    </Button>
                  ))
                ) : (
                  <small>先选上一级</small>
                )}
              </div>
            ))}
          </section>
        )}
        {field('address', '详细地址')}
      </form>
    </Modal>
  )
}

export function OrderDialog({ s, m }) {
  const { type, order: o } = s.modal
  if (type === 'address') return <AddressEditor s={s} m={m} />
  if (type === 'pickAddress') return <PickAddress s={s} m={m} />
  const detail = type === 'detail'
  const title = (detail ? '商品明细' : '收货信息') + ' · ' + (o.order_sn || '—')
  return (
    <Modal s={s} m={m} title={title} wide={detail}>
      <p>
        <small>
          {o.supplier_name || '—'}　{o.created_at}
        </small>
      </p>
      {detail ? (
        o.goods.length ? (
          <OrderLines items={o.goods} />
        ) : (
          <small>订单未返回商品明细</small>
        )
      ) : (
        <Recipient a={o.receiving_info || {}} />
      )}
    </Modal>
  )
}

export function Checkout({ s, m }) {
  const { group: g, ids, address, payment, addresses, payments, message } = s.checkout
  const items = g.goods.filter((p) => ids.includes(Number(p.cloud_product_id)))
  const total = totals(items, g.shipping_plan)
  const write = s.connection.write
  const busy = !!s.busy
  const showAddress = (a) => m.open({ type: 'address', address: a })
  function submit() {
    if (!address || !payment) return m.fail('请选择收货地址和支付方式')
    confirm(
      m,
      '确认向调拨平台提交订单',
      <>
        <p>
          {g.supplier_name}　{items.length} 项　
          <Money value={total.total} />　{payment.pay_method_name}
        </p>
        <Recipient a={address} />
        {message.trim() && <p>备注　{message}</p>}
        <p>将提交真实采购订单，请核对商品、数量、金额及收货信息。</p>
      </>,
      m.submit,
      '提交真实订单',
    )
  }
  return (
    <section className="yp-pane yp-checkout">
      <article className="yp-group">
        <header>
          <b>{write ? '确认订单' : '结算明细'} · 配送清单</b>
          <small>（{items.length} 件）</small>
          <span className="grow" />
          <Button className="flat accent" disabled={busy} onClick={() => m.go('cart')}>
            返回购物车
          </Button>
        </header>
        <Delivery group={g} total={total} />
        <OrderLines items={items} />
      </article>
      <article className="yp-group">
        <header>
          <b>收货信息</b>
          <span className="grow" />
          <Button
            className="flat accent"
            disabled={!addresses.length || busy}
            onClick={() => m.open({ type: 'pickAddress' })}
          >
            切换地址
          </Button>
          <Button
            className="flat accent"
            disabled={!write || !address || busy}
            onClick={() => showAddress(address)}
          >
            修改地址
          </Button>
          <Button className="flat accent" disabled={!write || busy} onClick={() => showAddress()}>
            添加地址
          </Button>
        </header>
        {address ? (
          <Recipient a={address} />
        ) : (
          <div className="yp-checkout-content">
            <Icon name="pin" size={30} />
            <small>
              {addresses.length
                ? '请点击「切换地址」选择收货地址'
                : write
                  ? '还没有收货地址，点右上角「添加地址」先加一个'
                  : '暂无收货地址'}
            </small>
          </div>
        )}
      </article>
      <article className="yp-group">
        <header>
          <b>支付方式</b>
        </header>
        <div className="yp-checkout-content">
          {!payments.length && <small>供应商未提供货到付款或现金支付</small>}
          {payments.map((p) => (
            <label key={p.pay_method_id}>
              <input
                type="radio"
                name="yp-pay"
                checked={p === payment}
                disabled={busy}
                onChange={() => m.reviseOrder({ payment: p })}
              />
              {p.pay_method_name}
            </label>
          ))}
        </div>
      </article>
      <article className="yp-group">
        <header>
          <b>备注</b>
        </header>
        <div className="yp-checkout-content">
          <input
            aria-label="订单备注"
            placeholder="备注（可留空）"
            disabled={!write || busy}
            value={message}
            maxLength={200}
            onChange={(e) => m.reviseOrder({ message: e.target.value })}
          />
        </div>
      </article>
      <div className="yp-foot yp-order-foot">
        {!write && <small>当前为只读连接，无法提交订单。</small>}
        <Summary total={total} checkout />
        <Button
          className="primary"
          disabled={!write || busy || !!s.info.pending || !address || !payment}
          onClick={submit}
        >
          提交订单
        </Button>
      </div>
    </section>
  )
}

export function History({ s, m }) {
  if (s.connection.mode !== 'live') return <NeedConfig s={s} m={m} />
  return <ConnectedHistory s={s} m={m} />
}

function ConnectedHistory({ s, m }) {
  const [q, set] = React.useState(s.historyFilter)
  const current = s.historyFilter
  const data = s.history
  const rows = data?.list ?? []
  const sns = [...new Set(rows.map((o) => String(o.order_sn || '')).filter(Boolean))]
  const all = sns.length > 0 && sns.every((sn) => s.orderPick.includes(sn))
  const busy = !!s.busy
  const changed = Object.keys(q).some((k) => k !== 'page' && q[k] !== current[k])
  const incomplete = !q.start_time || !q.end_time
  const canDelete = s.connection.remove && !busy && !changed
  const size = Number(data?.per_page) || 20
  const pages = Number(data?.total_pages) || (data?.total != null ? Math.ceil(data.total / size) : null)
  const hasNext = pages ? current.page < pages : !!data?.has_more
  const filtered = current.period !== '30' || current.keyword || current.order_status
  function toggleAll() {
    if (canDelete) m.patch({ orderPick: all ? [] : sns })
  }
  function query(filter) {
    m.run('查询采购历史', async () => {
      check(filter.start_time && filter.end_time, '请先选择开始时间和结束时间')
      check(filter.start_time <= filter.end_time, '起始日期不能晚于结束日期')
      await m.orders(filter)
      set(m.get().historyFilter)
    })
  }
  function update(change) {
    set({ ...q, ...change })
    m.patch({ orderPick: [], bulk: false })
  }
  function remove(list) {
    confirm(
      m,
      '确认删除 ' + list.length + ' 笔采购记录',
      <>
        <p>将向平台逐笔发送删除请求，无法在这里恢复。删除不代表订单已取消。</p>
        {list.map((sn) => (
          <p key={sn}>
            <b>{sn}</b>　{rows.find((o) => String(o.order_sn) === sn)?.supplier_name}
          </p>
        ))}
      </>,
      () => m.removeOrders(list),
      '确认删除',
      true,
    )
  }
  const reset = () => query(blankFilter())
  const toggleLabel = all ? '取消全选' : '全选本页'
  return (
    <section className="yp-pane yp-orders">
      <form
        className="yp-tools yp-history-tools"
        onSubmit={(e) => {
          e.preventDefault()
          query({ ...q, page: 1 })
        }}
      >
        <label>
          下单时间
          <select
            aria-label="下单时间"
            value={q.period}
            disabled={busy}
            onChange={(e) => {
              const period = e.target.value
              update({ period, ...(period ? dates(Number(period)) : { start_time: '', end_time: '' }) })
            }}
          >
            <option value="7">近7天</option>
            <option value="30">近1个月</option>
            <option value="90">近3个月</option>
            <option value="">自定义</option>
          </select>
        </label>
        {!q.period && (
          <div className="yp-inline">
            <input
              type="date"
              aria-label="开始日期"
              value={q.start_time}
              disabled={busy}
              onChange={(e) => update({ start_time: e.target.value })}
            />
            至
            <input
              type="date"
              aria-label="结束日期"
              value={q.end_time}
              disabled={busy}
              onChange={(e) => update({ end_time: e.target.value })}
            />
          </div>
        )}
        <label>
          订单状态
          <select
            aria-label="订单状态"
            value={q.order_status}
            disabled={busy}
            onChange={(e) => update({ order_status: e.target.value })}
          >
            <option value="">全部状态</option>
            {['1', '5', '2', '3', '4'].map((k) => (
              <option value={k} key={k}>
                {statusLabels[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="yp-search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="按订单编号查询"
            aria-label="按订单编号查询"
            value={q.keyword}
            maxLength={100}
            disabled={busy}
            onChange={(e) => update({ keyword: e.target.value })}
          />
        </label>
        <button className="primary" disabled={busy || incomplete}>
          查询
        </button>
        <Button disabled={busy} onClick={reset}>
          重置
        </Button>
        {s.connection.remove && (
          <Button
            className={s.bulk ? 'primary' : ''}
            disabled={!canDelete}
            onClick={() => m.patch({ bulk: !s.bulk, orderPick: s.bulk ? [] : s.orderPick })}
          >
            {s.bulk ? '退出批量' : '批量操作'}
          </Button>
        )}
        {s.bulk && (
          <div className="yp-inline yp-order-bulk">
            <small>本页已选 {s.orderPick.length} 笔</small>
            <Button disabled={!canDelete || !sns.length} onClick={toggleAll}>
              {toggleLabel}
            </Button>
            <Button
              className="danger"
              disabled={!canDelete || !s.orderPick.length}
              onClick={() => remove(s.orderPick)}
            >
              批量删除
            </Button>
          </div>
        )}
      </form>
      {changed && !incomplete && (
        <small role="status" className="warn">
          筛选条件已修改，点击「查询」更新下方结果。
        </small>
      )}
      <div className="yp-sheet">
        {incomplete ? (
          <small role="status" className="yp-order-info">
            请选择开始时间和结束时间，再点击「查询」。
          </small>
        ) : busy ? (
          <small role="status" className="yp-order-info">
            {s.busy}…
          </small>
        ) : !data ? (
          <div className="yp-empty">
            <Button className="primary" onClick={() => query(q)}>
              重新查询
            </Button>
          </div>
        ) : !rows.length ? (
          <EmptyOrders s={s} m={m} reset={filtered ? reset : null} />
        ) : (
          <>
            <div className="yp-scroll">
              <table className="yp-order-table yp-history-table">
                <thead>
                  <tr>
                    {s.connection.remove && (
                      <th className="yp-check-cell">
                        <Check
                          label="全选本页"
                          on={all}
                          disabled={!canDelete || !sns.length}
                          change={toggleAll}
                        />
                      </th>
                    )}
                    {[
                      '供应商',
                      '下单时间 / 订单编号',
                      '状态',
                      '商品总额',
                      '运费',
                      '订单总额',
                      '支付方式',
                    ].map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                    <th className="yp-order-action">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o, index) => {
                    const sn = String(o.order_sn || '')
                    const on = s.orderPick.includes(sn)
                    const toggle = () => canDelete && sn && m.patch({ orderPick: checked(s.orderPick, sn) })
                    return (
                      <tr key={sn || index} className={on ? 'picked' : ''} onClick={rowClick(toggle)}>
                        {s.connection.remove && (
                          <td className="yp-check-cell">
                            <Check
                              label={'选择订单' + sn}
                              on={on}
                              change={toggle}
                              disabled={!canDelete || !sn}
                            />
                          </td>
                        )}
                        <td className="yp-h-supplier">
                          <b>
                            <Clip text={o.supplier_name} limit={10} />
                          </b>
                        </td>
                        <td className="yp-h-id">
                          {o.created_at || '—'}
                          <small>{sn || '—'}</small>
                        </td>
                        <td className="yp-h-status">
                          <span className="yp-status" data-status={o.order_status}>
                            {o.order_status_name || statusLabels[o.order_status] || '—'}
                          </span>
                        </td>
                        <td className="yp-h-goods" data-label="商品总额">
                          {money(fen(o.goods_total_fee))}
                        </td>
                        <td className="yp-h-fee" data-label="运费">
                          {money(fen(o.shipping_fee))}
                        </td>
                        <td className="yp-h-total" data-label="订单总额">
                          <Money value={fen(o.order_total_fee)} />
                        </td>
                        <td className="yp-h-pay">{o.pay_method_name || '—'}</td>
                        <td className="yp-order-action">
                          <div className="yp-inline">
                            <Button
                              className="flat accent"
                              onClick={() => m.open({ type: 'detail', order: o })}
                            >
                              商品明细
                            </Button>
                            <Button className="flat" onClick={() => m.open({ type: 'receiver', order: o })}>
                              收货信息
                            </Button>
                            {s.connection.remove && (
                              <Button
                                className="flat"
                                label="删除订单"
                                icon="trash"
                                disabled={!canDelete || !sn}
                                onClick={() => remove([sn])}
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="yp-pager">
              <span>
                {data.total != null && (
                  <>
                    共 <b>{data.total}</b> 条 ·{' '}
                  </>
                )}
                第 {current.page}
                {pages ? ' / ' + pages : ''} 页
              </span>
              <span className="grow" />
              <Button
                disabled={changed || current.page <= 1}
                onClick={() => query({ ...current, page: current.page - 1 })}
              >
                上一页
              </Button>
              <Button
                disabled={changed || !hasNext}
                onClick={() => query({ ...current, page: current.page + 1 })}
              >
                下一页
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
