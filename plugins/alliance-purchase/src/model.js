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
  expiry,
} from '../shared/domain.js'
export const blankFilter = () => ({ period: '30', keyword: '', order_status: '', ...dates(30), page: 1 })
export const cartKey = (group, item) => group.supplier_id + ':' + item.cloud_product_id
export const picked = (group, keys) => group.goods.filter((x) => keys.includes(cartKey(group, x)))
export const checked = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id])
const sessionKey = 'yesgo.alliance-purchase.session'

// Retain only the previous quote needed to explain why a fresh choice is required.
function keepChoice(row, old) {
  if (!old || productKey(old.line) !== productKey(row.line)) return
  const chosen = old.offers[old.choice]
  if (!chosen && !old.previousOffer) return
  const previous = chosen ?? old.previousOffer
  // A pending review survives further refreshes, even if the old price returns.
  row.choice = chosen
    ? row.offers.findIndex(
        (p) =>
          !unavailable(p) &&
          lineKey(p) === lineKey(previous) &&
          productKey(p) === productKey(previous) &&
          fen(p.price) === fen(previous.price),
      )
    : -1
  if (row.choice === -1) row.previousOffer = previous
}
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
    sourceSheet: null,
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
export function createModel(request = rpc, storage) {
  let s = initial(),
    timer
  const listeners = new Set()
  function remember(id) {
    if (!storage) return false
    try {
      if (id) storage.setItem(sessionKey, id)
      else storage.removeItem(sessionKey)
      return true
    } catch {
      return false
    }
  }
  function setRetention(retain) {
    if (!s.connection.session) return
    if (!remember(retain ? s.connection.session : null)) {
      fail('无法更改浏览器存储，请断开连接后重新配置。')
      return
    }
    patch({ connection: { ...s.connection, retained: retain }, error: '' })
  }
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
      if (action !== 'connect' && session === s.connection.session && e instanceof SessionError) {
        remember(null)
        patch(initial())
      }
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
    // Closing setup takes the user back to the same unsent manual entry.
    if (!modal && s.modal?.type === 'config') modal = s.modal.resumeModal ?? null
    patch({ modal, error: '', notice: '' })
  }
  function requireConnection(resumeModal = null) {
    if (s.connection.mode === 'live') return true
    open({ type: 'config', required: true, resumeModal })
    return false
  }
  async function query(lines, title, refresh = false, sources, sourceSheet = null) {
    const previous = s.rows
    const rows = await call('quote', { lines })
    if (refresh) {
      const byIndex = new Map(previous.map((r) => [r.index, r]))
      const origin = sources ?? previous
      rows.forEach((row, i) => keepChoice(row, byIndex.get(origin[i]?.index)))
      // Refresh renumbers rows after removals. A manually edited list no longer
      // represents the uploaded cells, even when its product names are unchanged.
      const sheet = s.sourceSheet
      if (!sources && sheet)
        sourceSheet = { ...sheet, rows: previous.map((row) => sheet.rows[row.index]) }
    }
    const products = new Map(s.products.map((p) => [productKey(p), p]))
    for (const r of rows) for (const p of r.offers) products.set(productKey(p), identity(p))
    patch({
      rows,
      sourceSheet,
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
  async function connected({ cart, pending, ...connection }, retain) {
    const resume = !s.connection.session && s.modal?.type === 'config' ? s.modal.resumeModal : null
    const saved = remember(retain ? connection.session : null)
    connection.retained = retain && saved
    patch({ ...initial(connection), tab: s.tab, modal: resume ?? null, cart, info: { pending }, busy: s.busy })
    await orders()
    if (retain && !saved) notify('已连接。浏览器不允许记住连接，刷新后需重新配置。')
  }
  async function connect(url, token, retain = false) {
    await connected(await call('connect', { url, token }), retain)
  }
  function restore() {
    if (s.connection.session || s.busy) return
    let session
    try {
      session = storage?.getItem(sessionKey)
    } catch {
      return
    }
    if (!session) return
    return run('正在恢复连接', async () => {
      try {
        await connected(await request('resume', { session }), true)
      } catch (e) {
        if (e instanceof SessionError) remember(null)
        throw e
      }
    })
  }
  async function disconnect() {
    try {
      await call('disconnect')
    } finally {
      remember(null)
      patch(initial())
    }
  }
  function go(tab) {
    if (s.busy) return
    patch({
      tab, modal: null, checkout: null, error: '', notice: '', orderPick: [], bulk: false,
      search: '', quotePage: s.search ? 1 : s.quotePage,
    })
    if (!s.connection.session) return
    if (tab === 'cart') return run('读取购物车', () => reloadCart())
    if (tab === 'history') return run('查询采购历史', () => orders())
  }
  function revise(index, change) {
    if (change.choice >= 0) change = { ...change, previousOffer: undefined }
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
              String(p.batch_code ?? '') === String(offer.batch_code ?? '') &&
              expiry(p) === expiry(offer) &&
              fen(p.price) === fen(offer.price),
          ),
      ),
    )
    if (result.truncated || !verified || (result.count != null && result.count !== items.length))
      fail('平台购物车与加购信息可能不一致，请核对商品、批次、价格和数量，勿重复加购')
    else notify('已加入购物车，共 ' + items.length + ' 项')
  }
  async function changeCart(p, qty) {
    check(validQty(qty), '请输入 1 到 100000 的整数')
    const result = await call('quantity', { id: p.cloud_product_id, quantity: Number(qty) })
    patch({ modal: null })
    await reloadCart()
    const actual = s.cart
      .flatMap((g) => g.goods)
      .find((item) => String(item.cloud_product_id) === String(p.cloud_product_id))
    if (
      result.truncated ||
      (result.quantity != null && result.quantity !== Number(qty)) ||
      Number(actual?.quantity) !== Number(qty)
    )
      fail('购物车数量与填写的数量不一致，请核对平台库存和数量')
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
    requireConnection,
    query,
    go,
    connect,
    restore,
    setRetention,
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
