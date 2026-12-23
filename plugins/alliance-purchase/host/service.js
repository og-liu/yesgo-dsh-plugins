import { createHash, randomUUID } from 'node:crypto'
import {
  check,
  clean,
  PurchaseError,
  SessionError,
  validId,
  validQty,
  allowedPay,
  snapshot,
  identity,
  statusLabels,
} from '../shared/domain.js'
import { remote, endpoint, quote, list, cartGroups, history, asAddress, asPay } from './transfer.js'

const digest = (s) => createHash('sha256').update(s).digest('hex')
const message = (x) => (x instanceof PurchaseError ? x.message : '采购服务暂不可用，请刷新后重试')
const positive = (x) => {
  check(validId(x), '编号无效，请重新选择')
  return Number(x)
}
function quantity(x) {
  check(validQty(x), '数量应为 1 到 100000 的整数')
  return Number(x)
}
function ids(arr) {
  check(Array.isArray(arr) && arr.length && arr.length <= 1000, '请选择商品')
  const result = arr.map(positive)
  check(new Set(result).size === result.length, '货源重复，请先核对数量')
  return result
}
function addressBody(a) {
  const body = {}
  for (const f of ['collect_goods_company', 'name', 'mobile', 'address']) {
    body[f] = clean(a[f])
    check(body[f] && body[f].length <= 200, '收货单位、姓名、电话和地址均为必填，最多 200 字')
  }
  check(/^[\d +()-]{6,24}$/.test(body.mobile), '请核对联系电话')
  for (const f of ['province_id', 'city_id', 'zone_id']) body[f] = positive(a[f])
  if (a.shipping_address_id != null) body.shipping_address_id = positive(a.shipping_address_id)
  return body
}
function filters(p) {
  const q = { page: positive(p.page ?? 1), page_size: 20, keyword: clean(p.keyword).slice(0, 100) }
  if (p.order_status) {
    check(Object.hasOwn(statusLabels, p.order_status), '订单状态无效')
    q.order_status = p.order_status
  }
  for (const k of ['start_time', 'end_time'])
    if (p[k]) {
      check(/^\d{4}-\d\d-\d\d$/.test(p[k]), '日期格式错误')
      q[k] = p[k]
    }
  check(!q.start_time || !q.end_time || q.start_time <= q.end_time, '起始日期不能晚于结束日期')
  return q
}
const actions = new Set(['add', 'quantity', 'remove', 'address', 'submit', 'delete', 'resolve'])
export function createService({ load, save, transport, writeOrigin = '', deleteOrigin = '' }) {
  const sessions = new Map()
  function getSession(id) {
    const s = sessions.get(id)
    if (!s) throw new SessionError('接口会话已过期，请重新配置')
    return s
  }
  async function connect({ url, token, session: previous }) {
    const target = endpoint(url)
    const api = remote(url, token, transport)
    const cart = cartGroups(await api('GET', 'cart'))
    const account = digest(target.href + '\n' + token.trim())
    const pending = load('order-' + account)?.pending ?? null
    const session = randomUUID()
    const write = !!writeOrigin && target.origin === writeOrigin
    const remove = write && target.origin === deleteOrigin
    // Keep the previous connection intact if authentication or validation failed.
    sessions.delete(previous)
    if (sessions.size >= 32) sessions.delete(sessions.keys().next().value)
    sessions.set(session, { api, write, remove, account, url: target.href })
    return { session, write, remove, mode: 'live', url: target.href, cart, pending }
  }
  async function execute(action, p) {
    if (action === 'connect') return connect(p)
    if (action === 'disconnect') {
      sessions.delete(p.session)
      return {}
    }
    const s = getSession(p.session),
      api = s.api
    const journal = 'order-' + s.account
    const cart = async () => cartGroups(await api('GET', 'cart'))
    const addresses = async () => list(await api('GET', 'shipping-addresses')).map(asAddress)
    const payments = async (sid) =>
      list(await api('GET', 'pay-methods', { params: { supplier_id: positive(sid) } }))
        .map(asPay)
        .filter(allowedPay)
    if (actions.has(action)) {
      check(s.write, '当前连接仅允许查询，未开启实际写入')
      check(p.confirmLive === true, '请先确认实际操作')
      if (action === 'delete') check(s.remove, '未开启真实采购单删除')
    }
    switch (action) {
      case 'resume': {
        const groups = await cart()
        check(getSession(p.session) === s, '连接已变更，请重新连接')
        return {
          session: p.session,
          mode: 'live',
          url: s.url,
          write: s.write,
          remove: s.remove,
          cart: groups,
          pending: load(journal)?.pending ?? null,
        }
      }
      case 'info':
        return {
          mode: 'live',
          write: s.write,
          remove: s.remove,
          pending: load(journal)?.pending ?? null,
        }
      case 'lookup': {
        const name = clean(p.name)
        check(name.length >= 2 && name.length <= 160, '请输入至少两个字')
        const rows = list(
          await api('GET', 'alliance-goods', {
            params: { 'standard_names[]': [name], page: 1, page_size: 20 },
          }),
        )
        return [
          ...new Map(
            rows.map((r) => {
              const i = identity(r)
              return [JSON.stringify(i), i]
            }),
          ).values(),
        ].slice(0, 8)
      }
      case 'quote':
        return quote(api, p.lines)
      case 'cart':
        return cart()
      case 'add': {
        check(Array.isArray(p.items), '加购清单无效')
        const keys = ids(p.items.map((i) => i.cloud_product_id))
        const items = keys.map((id, i) => ({ cloud_product_id: id, quantity: quantity(p.items[i].quantity) }))
        const data = await api('POST', 'cart-items', { body: { items } })
        return {
          count: Array.isArray(data.list) ? data.list.length : null,
          truncated: data.list?.some?.((i) => i.truncated === true),
        }
      }
      case 'quantity': {
        const body = { cloud_product_id: positive(p.id), quantity: quantity(p.quantity) }
        const data = await api('PATCH', 'cart-items', { body })
        return {
          quantity: validQty(data.quantity) ? Number(data.quantity) : null,
          truncated: data.truncated === true,
        }
      }
      case 'remove': {
        const data = await api('DELETE', 'cart-items', { params: { 'cloud_product_ids[]': ids(p.ids) } })
        return { notFound: Array.isArray(data.not_found) ? data.not_found.length : 0 }
      }
      case 'checkout': {
        const [addr, pay] = await Promise.all([addresses(), payments(p.supplier)])
        return { addresses: addr, payments: pay }
      }
      case 'address': {
        const body = addressBody(p.address)
        const id = body.shipping_address_id
        const data = await api(id ? 'PUT' : 'POST', 'shipping-addresses' + (id ? '/' + id : ''), { body })
        return { address: asAddress(data.address) }
      }
      case 'orders':
        return history(await api('GET', 'purchase-orders', { params: filters(p) }))
      case 'delete': {
        check(Array.isArray(p.sns) && p.sns.length > 0 && p.sns.length <= 20, '请选择本页订单')
        const sns = [...new Set(p.sns.map(clean))]
        const visible = new Set(
          list(await api('GET', 'purchase-orders', { params: filters(p.filter) })).map((o) =>
            clean(o.order_sn),
          ),
        )
        check(
          sns.every((sn) => sn && visible.has(sn)),
          '本页订单已变化，请刷新核对',
        )
        const deleted = [],
          failed = []
        for (const sn of sns) {
          try {
            await api('DELETE', 'purchase-orders', { params: { order_sn: sn } })
            deleted.push(sn)
          } catch (e) {
            failed.push({ sn, error: message(e) })
          }
        }
        return { deleted, failed }
      }
      case 'resolve': {
        const log = load(journal)
        check(log?.pending && p.requestId === log.pending.id && p.checked === true, '请先在平台核对该笔订单')
        save(journal, {
          ...log,
          pending: null,
          resolved: [p.requestId, ...(log.resolved ?? [])].slice(0, 100),
        })
        return {}
      }
      case 'submit': {
        const supplier = positive(p.supplier),
          productIds = ids(p.ids)
        const body = {
          supplier_id: supplier,
          cloud_product_ids: productIds,
          address_id: positive(p.address?.shipping_address_id),
          pay_method_id: positive(p.payment?.pay_method_id),
          message: clean(p.message),
          platform_type: 1,
          use_stock: 1,
        }
        check(body.message.length <= 200, '备注最多 200 字')
        check(
          typeof p.requestId === 'string' &&
            /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(p.requestId),
          '无效的请求编号',
        )
        const signature = digest(JSON.stringify([body, p.snapshot, asAddress(p.address), asPay(p.payment)]))
        const log = load(journal) ?? {}
        check(!log.resolved?.includes(p.requestId), '此请求已人工核实，请重新确认购物车')
        const prior = log.done?.find((o) => o.id === p.requestId)
        if (prior) {
          check(prior.signature === signature, '订单内容已变化，请重新确认')
          return prior.result
        }
        check(!log.pending, '上一笔订单结果待核实，请先查看采购历史')
        const [groups, addr, pay] = await Promise.all([cart(), addresses(), payments(supplier)])
        const group = groups.find((g) => Number(g.supplier_id) === supplier)
        check(group && snapshot(group, productIds) === p.snapshot, '购物车金额或商品已变化，请返回重新确认')
        check(
          addr.some((a) => JSON.stringify(a) === JSON.stringify(asAddress(p.address))),
          '收货信息已变化，请重新选择',
        )
        check(
          pay.some((m) => JSON.stringify(m) === JSON.stringify(asPay(p.payment))),
          '付款方式已变化，请重新确认',
        )
        const pending = { id: p.requestId, at: new Date().toISOString() }
        save(journal, { ...log, pending })
        try {
          const data = await api('POST', 'purchase-orders', { body: { ...body, request_id: p.requestId } })
          const returned = data.cloud_product_ids
          if (
            !validId(data.main_order_id) ||
            (data.not_enough != null && (!Array.isArray(data.not_enough) || data.not_enough.length)) ||
            (returned != null &&
              (!Array.isArray(returned) ||
                returned.length !== productIds.length ||
                !productIds.every((id) => returned.map(Number).includes(id)))) ||
            (data.supplier_id != null && Number(data.supplier_id) !== supplier) ||
            (data.address_id != null && Number(data.address_id) !== body.address_id) ||
            (data.pay_method_id != null && Number(data.pay_method_id) !== body.pay_method_id)
          )
            return { pending }
          const result = { orderId: String(data.main_order_id) }
          save(journal, {
            resolved: log.resolved,
            done: [{ id: p.requestId, signature, result }, ...(log.done ?? [])].slice(0, 100),
          })
          return result
        } catch (e) {
          return { pending, warning: message(e) }
        }
      }
      default:
        throw new PurchaseError('无法识别的操作')
    }
  }
  async function dispatch(action, p) {
    try {
      return await execute(action, p)
    } catch (e) {
      if (action !== 'connect' && e instanceof SessionError) sessions.delete(p.session)
      throw e
    }
  }
  // No overlapping writes, including from separate panels.
  let tail = Promise.resolve()
  return (action, p = {}) => {
    if (!actions.has(action)) return dispatch(action, p)
    const result = tail.then(() => dispatch(action, p))
    tail = result.catch(() => {})
    return result
  }
}
