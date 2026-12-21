import {
  dates,
  SessionError,
  snapshot,
  check,
  productKey,
  identity,
  validQty,
  lineKey,
  unavailable,
  fen,
} from '../shared/domain.js'
export const blankFilter = () => ({ period: '30', keyword: '', order_status: '', ...dates(30), page: 1 })
export const cartKey = (group, item) => group.supplier_id + ':' + item.cloud_product_id
export const picked = (group, keys) => group.goods.filter((x) => keys.includes(cartKey(group, x)))
export const checked = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id])
export async function rpc(action, params) {
  let data
  try {
    const response = await fetch('/yesgo-alliance-purchase/rpc', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-YesGo-Purchase': '1' },
      body: JSON.stringify({ action, params }),
    })
    data = await response.json()
  } catch {
    throw Error('采购服务连接中断，请刷新核对结果，勿重复操作')
  }
  if (data.expired) throw new SessionError(data.error)
  if (data.error) throw Error(data.error)
  if (!Object.hasOwn(data, 'result')) throw Error('采购服务返回异常，请刷新后核对')
  return data.result
}
function initial(connection = { mode: 'disconnected', session: null, write: false, remove: false }) {
  return {
    connection,
    tab: 'quote',
    busy: '',
    error: '',
    notice: '',
    modal: null,
    info: {},
    rows: [],
    selection: [],
    search: '',
    filter: 'all',
    quotePage: 1,
    cart: [],
    cartPick: [],
    history: null,
    historyFilter: blankFilter(),
    orderPick: [],
    bulk: false,
    checkout: null,
    title: '',
    products: [],
    sequence: 0,
  }
}
// The model lives for one DSH module. Navigating away does not refetch the
// list or discard in-flight results. Account changes replace the entire model.
export function createModel(request = rpc) {
  let s = initial(),
    timer
  const listeners = new Set()
  function patch(change) {
    s = { ...s, ...change }
    for (const fn of listeners) fn()
  }
  const fail = (e) => patch({ error: e?.message || String(e), notice: '' })
  function notify(notice) {
    clearTimeout(timer)
    patch({ notice, error: '' })
    timer = setTimeout(() => patch({ notice: '' }), 3200)
    timer.unref?.()
  }
  async function call(action, p = {}) {
    const { session, write } = s.connection
    try {
      const result = await request(action, { ...p, session, confirmLive: write })
      if (session !== s.connection.session) throw Error('连接已更换，请重新查询')
      return result
    } catch (e) {
      if (action !== 'connect' && session === s.connection.session && e instanceof SessionError)
        patch(initial())
      throw e
    }
  }
  async function run(label, work) {
    if (s.busy) return
    patch({ busy: label, error: '', notice: '' })
    try {
      return await work()
    } catch (e) {
      fail(e)
    } finally {
      patch({ busy: '' })
    }
  }
  function open(modal) {
    patch({ modal, error: '' })
  }
  async function query(lines, title, refresh = false) {
    const previous = s.rows
    const rows = await call('quote', { lines })
    // Never silently replace a chosen supplier, batch or unit price on refresh.
    // New imports have their own demand lines and must ignore the previous list.
    if (refresh)
      for (const [i, row] of rows.entries()) {
        const old = previous[i]
        const chosen = old?.offers[old.choice]
        if (chosen)
          row.choice = row.offers.findIndex(
            (p) =>
              !unavailable(p) &&
              lineKey(p) === lineKey(chosen) &&
              productKey(p) === productKey(chosen) &&
              fen(p.price) === fen(chosen.price),
          )
      }
    const products = new Map(s.products.map((p) => [productKey(p), p]))
    for (const r of rows) for (const p of r.offers) products.set(productKey(p), identity(p))
    patch({
      rows,
      selection: [],
      title,
      modal: null,
      filter: 'all',
      search: '',
      quotePage: 1,
      products: [...products.values()].slice(-2000),
      sequence: s.sequence + 1,
    })
  }
  async function reloadCart(clear = false) {
    const cart = await call('cart')
    const keys = new Set(cart.flatMap((g) => g.goods.map((p) => cartKey(g, p))))
    patch({ cart, cartPick: clear ? [] : s.cartPick.filter((k) => keys.has(k)) })
  }
  async function orders(filter = s.historyFilter) {
    patch({ orderPick: [] })
    const history = await call('orders', filter)
    if (filter.page > 1 && history.list.length === 0) return orders({ ...filter, page: 1 })
    patch({ history, historyFilter: filter, orderPick: [] })
  }
  async function connect(url, token) {
    const { cart, pending, ...connection } = await call('connect', { url, token })
    patch({ ...initial(connection), cart, info: { pending }, busy: s.busy })
    await orders()
  }
  async function disconnect() {
    try {
      await call('disconnect')
    } finally {
      patch(initial())
    }
  }
  function go(tab) {
    if (s.busy || !s.connection.session) return
    patch({ tab, modal: null, checkout: null, error: '', notice: '', orderPick: [], bulk: false })
    if (tab === 'cart') run('读取购物车', () => reloadCart())
    if (tab === 'history') run('查询采购历史', () => orders())
  }
  function revise(index, change) {
    patch({ rows: s.rows.map((row) => (row.index === index ? { ...row, ...change } : row)) })
  }
  async function add(plan) {
    const items = plan.map(({ offer, quantity }) => ({ cloud_product_id: offer.cloud_product_id, quantity }))
    const result = await call('add', { items })
    patch({ modal: null, selection: [] })
    await reloadCart(true)
    const verified = plan.every(({ offer, quantity }) =>
      s.cart.some(
        (g) =>
          String(g.supplier_id) === String(offer.supplier_id) &&
          g.goods.some(
            (p) =>
              String(p.cloud_product_id) === String(offer.cloud_product_id) &&
              Number(p.quantity) >= quantity &&
              productKey(p) === productKey(offer) &&
              String(p.batch_code ?? '') === String(offer.batch_code ?? ''),
          ),
      ),
    )
    if (result.truncated || !verified || (result.count != null && result.count !== items.length))
      fail('购物车数量与加购请求可能不一致，请前往购物车核对')
    else notify('已加入购物车，共 ' + items.length + ' 项')
  }
  async function changeCart(p, qty) {
    check(validQty(qty), '请输入 1 到 100000 的整数')
    const result = await call('quantity', { id: p.cloud_product_id, quantity: Number(qty) })
    patch({ modal: null })
    await reloadCart()
    if (result.truncated || (result.quantity != null && result.quantity !== Number(qty)))
      fail('数量已按平台库存调整，请核对')
    else notify('已更新采购数量')
  }
  async function remove(ids) {
    const result = await call('remove', { ids })
    patch({ modal: null })
    await reloadCart()
    if (result.notFound || s.cart.some((g) => g.goods.some((p) => ids.includes(p.cloud_product_id))))
      fail('部分商品状态已变化，请核对购物车')
    else notify('已从购物车移除 ' + ids.length + ' 项')
  }
  async function checkout(group) {
    const ids = picked(group, s.cartPick).map((p) => Number(p.cloud_product_id))
    const expected = snapshot(group, ids)
    await reloadCart()
    const latest = s.cart.find((g) => g.supplier_id === group.supplier_id)
    check(latest && expected === snapshot(latest, ids), '商品、价格或运费已变化，请核对后再结算')
    const { addresses, payments } = await call('checkout', { supplier: latest.supplier_id })
    const address = addresses.find((a) => a.is_current) ?? addresses.find((a) => a.is_default)
    patch({
      checkout: {
        group: latest,
        ids,
        snapshot: expected,
        addresses,
        payments,
        address,
        payment: payments[0],
        message: '',
        requestId: crypto.randomUUID(),
      },
    })
  }
  function reviseOrder(values) {
    patch({ checkout: { ...s.checkout, ...values, requestId: crypto.randomUUID() } })
  }
  async function saveAddress(address) {
    const { address: result } = await call('address', { address })
    patch({ modal: null })
    const { addresses } = await call('checkout', { supplier: s.checkout.group.supplier_id })
    const id = result.shipping_address_id ?? address.shipping_address_id
    reviseOrder({ addresses, address: addresses.find((a) => a.shipping_address_id === id) })
    notify('收货地址已保存')
  }
  async function submit() {
    const { group, ids, snapshot, address, payment, requestId, message } = s.checkout
    const payload = { supplier: group.supplier_id, ids, snapshot, address, payment, requestId, message }
    let out
    try {
      out = await call('submit', payload)
    } catch (e) {
      if (!s.connection.session) throw e
      patch({ modal: null })
      try {
        patch({ info: await call('info') })
      } catch {
        patch({ info: { ...s.info, pending: { id: requestId } } })
      }
      throw e
    }
    patch({
      modal: null,
      checkout: null,
      tab: 'history',
      cartPick: [],
      orderPick: [],
      bulk: false,
      info: { ...s.info, pending: out.pending ?? null },
      history: null,
      historyFilter: blankFilter(),
    })
    if (out.pending) fail(out.warning || '返回的订单信息不完整，请核实平台记录')
    else notify('已收到建单回执 · ' + out.orderId)
    await orders()
    await reloadCart(true)
  }
  async function removeOrders(sns) {
    const filter = s.historyFilter
    const visible = new Set(s.history.list.map((o) => String(o.order_sn)))
    check(sns.length && sns.every((sn) => visible.has(sn)), '请重新核对本页订单')
    const { deleted, failed } = await call('delete', { sns, filter })
    patch({ orderPick: [], modal: null })
    await orders(filter)
    if (failed.length)
      fail(
        '已删除 ' +
          deleted.length +
          ' 笔，未删除 ' +
          failed.map((o) => o.sn + '（' + o.error + '）').join('、'),
      )
    else notify('已删除 ' + deleted.length + ' 笔采购记录')
  }
  return {
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    get: () => s,
    patch,
    run,
    notify,
    fail,
    call,
    open,
    query,
    go,
    connect,
    disconnect,
    revise,
    add,
    reloadCart,
    changeCart,
    remove,
    checkout,
    reviseOrder,
    saveAddress,
    submit,
    orders,
    removeOrders,
  }
}
