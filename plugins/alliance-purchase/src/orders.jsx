import { check, dates, fen, money, subtotal, totals, statusLabels, validQty } from '../shared/domain.js'
import { cartKey, picked, checked, blankFilter } from './model.js'
import {
  Button,
  Icon,
  Empty,
  Product,
  Batch,
  Money,
  Quantity,
  Check,
  rowClick,
  Pager,
  confirm,
  Address,
  Items,
} from './ui.jsx'

function Summary({ total }) {
  return (
    <>
      <span>
        商品 <b>{money(total.sum)}</b>
      </span>
      <span>
        运费 <b>{total.waived ? '包邮' : money(total.fee)}</b>
      </span>
      <span>
        合计 <Money value={total.total} />
      </span>
    </>
  )
}
export function Cart({ s, m }) {
  const { write, mode } = s.connection
  const busy = !!s.busy,
    demo = mode === 'demo'
  function remove(items) {
    confirm(
      m,
      '从购物车删除',
      <>
        <p>
          将从{demo ? '模拟' : '调拨平台'}购物车移除以下 {items.length} 项商品。
        </p>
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
    if (demo) m.run('更新数量', action)
    else
      confirm(
        m,
        '确认修改平台购物车',
        p.product_name + ' · ' + p.norms + '，数量由 ' + p.quantity + ' 改为 ' + v,
        action,
        '确认修改',
      )
  }
  return (
    <section className="yp-pane">
      <div className="yp-tools">
        <b>{s.cart.length} 家供应商</b>
        <small>按供应商分别结算</small>
        <span className="grow" />
        <Button icon="refresh" disabled={busy} onClick={() => m.run('刷新购物车', () => m.reloadCart(true))}>
          刷新购物车
        </Button>
      </div>
      {!s.cart.length ? (
        <Empty icon="cart" title="购物车还是空的">
          <button onClick={() => m.go('quote')}>去采购</button>
        </Empty>
      ) : (
        <div className="yp-stack">
          {s.cart.map((g) => {
            const selected = picked(g, s.cartPick)
            const all = selected.length === g.goods.length
            const total = totals(selected, g.shipping_plan)
            const keys = g.goods.map((p) => cartKey(g, p))
            const toggle = () =>
              m.patch({
                cartPick: all
                  ? s.cartPick.filter((k) => !keys.includes(k))
                  : [...new Set([...keys, ...s.cartPick])],
              })
            return (
              <article className="yp-group" key={g.supplier_id}>
                <header>
                  <Check label={'全选' + g.supplier_name} change={toggle} on={all} disabled={busy} />
                  <Icon name="store" size={19} />
                  <b>{g.supplier_name}</b>
                  <span className="grow" />
                  {total.min > 0 && (
                    <small>
                      满 {money(total.min)} 起配
                      {g.shipping_plan.allow_below_min_purchase === false ? '（不足不能下单）' : ''}
                    </small>
                  )}
                  {total.free > 0 && <small>满 {money(total.free)} 包邮</small>}
                  {selected.length > 0 && total.free > 0 && !total.waived && total.sum !== null && (
                    <span className="warn">再购 {money(total.free - total.sum)} 免邮</span>
                  )}
                </header>
                <div className="yp-scroll">
                  <table>
                    <thead>
                      <tr>
                        {[
                          '',
                          '商品名 / 通用名',
                          '规格 / 生产厂家',
                          '批号 / 效期',
                          '单价',
                          '采购数量',
                          '小计',
                          '操作',
                        ].map((t) => (
                          <th key={t}>{t}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {g.goods.map((p) => {
                        const id = cartKey(g, p),
                          on = s.cartPick.includes(id)
                        const toggle = () => !busy && m.patch({ cartPick: checked(s.cartPick, id) })
                        return (
                          <tr key={id} onClick={rowClick(toggle)} className={on ? 'picked' : ''}>
                            <td>
                              <Check
                                label={'选择' + p.product_name}
                                on={on}
                                change={toggle}
                                disabled={busy}
                              />
                            </td>
                            <td>
                              <Product p={p} />
                            </td>
                            <td>
                              {p.norms} / {p.unit}
                              <small>{p.factory_name}</small>
                            </td>
                            <td>
                              <Batch p={p} />
                            </td>
                            <td>{money(fen(p.price))}</td>
                            <td>
                              <Quantity
                                label={p.product_name}
                                value={Number(p.quantity)}
                                onChange={(v) => change(p, v)}
                                disabled={!write || busy}
                              />
                            </td>
                            <td>
                              <Money value={subtotal(p)} />
                            </td>
                            <td>
                              <Button
                                icon="trash"
                                label="移除商品"
                                className="flat"
                                onClick={() => remove([p])}
                                disabled={!write || busy}
                              />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="yp-foot">
                  <span>
                    已选 <b>{selected.length}</b> 项
                  </span>
                  <Summary total={total} />
                  <span className="grow" />
                  {selected.length > 0 && total.blocked && <span className="warn">未达起配金额</span>}
                  <button disabled={!write || busy || !selected.length} onClick={() => remove(selected)}>
                    删除
                  </button>
                  <button
                    className="primary"
                    disabled={busy || !selected.length || total.blocked || !!s.info.pending}
                    onClick={() => m.run('核对商品与配送信息', () => m.checkout(g))}
                  >
                    去确认订单
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
export function Checkout({ s, m }) {
  const { group: g, ids, address, payment, addresses, payments, message } = s.checkout
  const items = g.goods.filter((p) => ids.includes(Number(p.cloud_product_id)))
  const total = totals(items, g.shipping_plan)
  const demo = s.connection.mode === 'demo',
    write = s.connection.write
  const showAddress = (a) => m.open({ type: 'address', address: a })
  function submit() {
    if (!address || !payment) return m.fail('请选择收货地址和支付方式')
    confirm(
      m,
      demo ? '确认创建模拟订单' : '确认向调拨平台提交订单',
      <>
        <p>
          {g.supplier_name}　{items.length} 项　
          <Money value={total.total} />　{payment.pay_method_name}
        </p>
        <Address a={address} />
        <p>
          {demo
            ? '仅生成本机模拟记录，不会向供应商发送订单。'
            : '将提交真实采购订单，请核对商品、数量、金额及收货信息。'}
        </p>
      </>,
      m.submit,
      demo ? '创建模拟订单' : '提交真实订单',
    )
  }
  return (
    <section className="yp-pane">
      <div className="yp-tools">
        <Button icon="back" disabled={!!s.busy} onClick={() => m.go('cart')}>
          返回购物车
        </Button>
        <h3>确认订单</h3>
      </div>
      <div className="yp-stack">
        <article className="yp-group">
          <header>
            <Icon name="store" />
            <b>{g.supplier_name}</b>
          </header>
          <Items items={items} />
        </article>
        <article className="yp-group">
          <header>
            <Icon name="pin" />
            <b>收货地址</b>
            <span className="grow" />
            <Button icon="plus" disabled={!write} onClick={() => showAddress()}>
              新增地址
            </Button>
          </header>
          {!addresses.length && <p>请先添加收货地址</p>}
          {addresses.map((a) => (
            <div className="yp-addr-row" key={a.shipping_address_id}>
              <label>
                <input
                  type="radio"
                  name="yp-address"
                  checked={a === address}
                  onChange={() => m.reviseOrder({ address: a })}
                />
                <Address a={a} />
                {a.is_default && <small>默认</small>}
              </label>
              <button className="flat" disabled={!write} onClick={() => showAddress(a)}>
                编辑
              </button>
            </div>
          ))}
        </article>
        <article className="yp-group yp-payment">
          <div>
            <b>支付方式</b>
            {!payments.length && <small>供应商未提供货到付款或现金支付</small>}
            {payments.map((p) => (
              <label key={p.pay_method_id}>
                <input
                  type="radio"
                  name="yp-pay"
                  checked={p === payment}
                  onChange={() => m.reviseOrder({ payment: p })}
                />
                {p.pay_method_name}
              </label>
            ))}
          </div>
          <label>
            订单备注
            <input
              placeholder="可选，最多 200 字"
              disabled={!write}
              value={message}
              maxLength={200}
              onChange={(e) => m.reviseOrder({ message: e.target.value })}
            />
          </label>
        </article>
      </div>
      <div className="yp-foot">
        <Summary total={total} />
        <span className="grow" />
        <button
          className="primary"
          disabled={!write || !!s.busy || !!s.info.pending || !address || !payment}
          onClick={submit}
        >
          {demo ? '提交模拟订单' : '提交订单'}
        </button>
      </div>
    </section>
  )
}
export function History({ s, m }) {
  const [q, set] = React.useState(s.historyFilter)
  const current = s.historyFilter,
    data = s.history,
    rows = data?.list ?? [],
    sns = rows.map((o) => String(o.order_sn || '')).filter(Boolean)
  const all = sns.length > 0 && sns.every((sn) => s.orderPick.includes(sn))
  const busy = !!s.busy
  const canDelete = s.connection.remove && !busy
  const total = Number(data?.total ?? (current.page - 1) * 20 + rows.length + (data?.has_more ? 1 : 0))
  function query(filter) {
    m.run('查询采购历史', async () => {
      check(filter.start_time && filter.end_time, '请填写日期范围')
      await m.orders(filter)
      set(m.get().historyFilter)
    })
  }
  function update(change) {
    set({ ...q, ...change })
    m.patch({ orderPick: [] })
  }
  function remove(list) {
    confirm(
      m,
      '确认删除 ' + list.length + ' 笔采购记录',
      <>
        <p>
          {s.connection.mode === 'demo'
            ? '将删除以下本机模拟记录。'
            : '将向平台逐笔发送删除请求，无法在这里恢复。删除不代表订单已取消。'}
        </p>
        {list.map((sn) => (
          <p key={sn}>
            <b>{sn}</b>　{rows.find((o) => o.order_sn === sn)?.supplier_name}
          </p>
        ))}
      </>,
      () => m.removeOrders(list),
      '确认删除',
      true,
    )
  }
  return (
    <section className="yp-pane">
      <form
        className="yp-tools"
        onSubmit={(e) => {
          e.preventDefault()
          query({ ...q, page: 1 })
        }}
      >
        <select
          aria-label="下单时间"
          value={q.period}
          onChange={(e) =>
            update({ period: e.target.value, ...(e.target.value ? dates(Number(e.target.value)) : {}) })
          }
        >
          <option value="7">近 7 天</option>
          <option value="30">近 30 天</option>
          <option value="90">近 90 天</option>
          <option value="">自定义时间</option>
        </select>
        {!q.period && (
          <>
            <input
              type="date"
              aria-label="开始日期"
              value={q.start_time}
              onChange={(e) => update({ start_time: e.target.value })}
            />
            至
            <input
              type="date"
              aria-label="结束日期"
              value={q.end_time}
              onChange={(e) => update({ end_time: e.target.value })}
            />
          </>
        )}
        <select
          aria-label="订单状态"
          value={q.order_status}
          onChange={(e) => update({ order_status: e.target.value })}
        >
          <option value="">全部状态</option>
          {Object.entries(statusLabels).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="yp-search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="按订单编号查询"
            value={q.keyword}
            onChange={(e) => update({ keyword: e.target.value })}
          />
        </label>
        <button className="primary" disabled={busy}>
          查询
        </button>
        <Button disabled={busy} onClick={() => query(blankFilter())}>
          重置
        </Button>
        <span className="grow" />
        <Button disabled={!canDelete} onClick={() => m.patch({ bulk: !s.bulk, orderPick: [] })}>
          {s.bulk ? '退出批量' : '批量操作'}
        </Button>
      </form>
      {s.bulk && (
        <div className="yp-tools">
          <small>本页已选 {s.orderPick.length} 笔</small>
          <button onClick={() => m.patch({ orderPick: all ? [] : sns })}>
            {all ? '取消全选' : '全选本页'}
          </button>
          <button
            className="danger"
            disabled={!canDelete || !s.orderPick.length}
            onClick={() => remove(s.orderPick)}
          >
            批量删除
          </button>
        </div>
      )}
      {!rows.length ? (
        <Empty icon="history" title={data ? '暂无符合条件的订单' : '读取采购历史'}>
          <button onClick={() => (data ? m.go('quote') : query(q))}>{data ? '去采购' : '重新查询'}</button>
        </Empty>
      ) : (
        <div className="yp-sheet">
          <div className="yp-scroll">
            <table>
              <thead>
                <tr>
                  {s.bulk && (
                    <th>
                      <Check
                        label="全选本页"
                        on={all}
                        change={() => m.patch({ orderPick: all ? [] : sns })}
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
                    '操作',
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => {
                  const sn = String(o.order_sn || ''),
                    on = s.orderPick.includes(sn)
                  const toggle = () => s.bulk && sn && m.patch({ orderPick: checked(s.orderPick, sn) })
                  return (
                    <tr key={sn} className={on ? 'picked' : ''} onClick={rowClick(toggle)}>
                      {s.bulk && (
                        <td>
                          <Check label={'选择订单' + sn} on={on} change={toggle} />
                        </td>
                      )}
                      <td>
                        <b>{o.supplier_name}</b>
                      </td>
                      <td>
                        {o.created_at}
                        <small>{sn}</small>
                      </td>
                      <td>
                        <span className="yp-status">
                          {o.order_status_name || statusLabels[o.order_status] || '—'}
                        </span>
                      </td>
                      <td>{money(fen(o.goods_total_fee))}</td>
                      <td>{money(fen(o.shipping_fee))}</td>
                      <td>
                        <Money value={fen(o.order_total_fee)} />
                      </td>
                      <td>{o.pay_method_name || '—'}</td>
                      <td>
                        <div className="yp-inline">
                          <button
                            className="flat accent"
                            onClick={() => m.open({ type: 'detail', order: o })}
                          >
                            商品明细
                          </button>
                          <button className="flat" onClick={() => m.open({ type: 'receiver', order: o })}>
                            收货信息
                          </button>
                          <Button
                            className="flat"
                            label="删除订单"
                            disabled={!canDelete || !sn}
                            icon="trash"
                            onClick={() => remove([sn])}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pager page={current.page} total={total} go={(page) => query({ ...current, page })} />
        </div>
      )}
    </section>
  )
}
