/** All amounts used for comparison and addition are in fen. */
export class PurchaseError extends Error {}
export class SessionError extends PurchaseError {}
export function check(value, message) {
  if (!value) throw new PurchaseError(message)
}
export const clean = (x) =>
  String(x ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
const key = (x) => clean(x).normalize('NFKC').toLowerCase().replace(/\s+/g, '')
export const productFields = ['product_name', 'standard_name', 'norms', 'unit', 'factory_name']
export const productKey = (p) => JSON.stringify(productFields.map((f) => key(p[f])))
export const identity = (p) => Object.fromEntries(productFields.map((f) => [f, clean(p[f])]))
export const validId = (x) => /^[1-9]\d*$/.test(String(x)) && Number.isSafeInteger(Number(x))
export function validQty(x) {
  return validId(x) && Number(x) <= 100000
}
export const lineKey = (p) => [p.supplier_id, p.cloud_product_id, p.batch_code, p.expiry_date].join('|')
export function fen(x) {
  const s = clean(x)
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s)) return null
  const [whole, dec = ''] = s.replaceAll(',', '').split('.')
  const n = Number(whole) * 100 + Number((dec + '00').slice(0, 2)) + (Number(dec[2]) >= 5 ? 1 : 0)
  return Number.isSafeInteger(n) ? n : null
}
export function money(n) {
  return Number.isSafeInteger(n) ? '¥' + (n / 100).toFixed(2) : '—'
}
export function dateString(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
export function dates(days) {
  const start = new Date()
  start.setDate(start.getDate() - days + 1)
  return { start_time: dateString(start), end_time: dateString() }
}
export const expiry = (p) => clean(p.expiry_date).slice(0, 10)
export function stock(p) {
  if (!clean(p.stock) || !Number.isFinite(Number(p.stock))) return null
  return Math.max(0, Math.floor(Number(p.stock)))
}
export function unavailable(p) {
  if (!p) return '请先确认货源'
  if (p.ambiguous) return '货品编号对应多个批次或供应商，需核实'
  if (!validId(p.cloud_product_id) || !validId(p.supplier_id)) return '缺少商品或供应商编号'
  if (expiry(p) && /^\d{4}-\d\d-\d\d$/.test(expiry(p)) && expiry(p) < dateString()) return '已过期'
  if (stock(p) === 0) return '暂无库存'
  if (fen(p.price) === null) return '缺少价格'
  return ''
}
// Never collapse a batch because it shares a product ID. Only this API's
// cloud_product_id reaches the cart, so ambiguous IDs cannot be submitted.
export function markAmbiguous(records) {
  const ids = new Map()
  for (const p of records) {
    const id = String(p.cloud_product_id)
    const value = JSON.stringify([lineKey(p), productKey(p), fen(p.price), stock(p)])
    if (!ids.has(id)) ids.set(id, value)
    else if (ids.get(id) !== value) ids.set(id, null)
  }
  return records.map((p) => (ids.get(String(p.cloud_product_id)) === null ? { ...p, ambiguous: true } : p))
}
export function planRow(line, records, index) {
  const wanted = key(line.standard_name || line.product_name)
  const seen = new Set()
  const offers = []
  for (const record of records) {
    const generic = key(record.standard_name)
    const near = generic && (generic.includes(wanted) || wanted.includes(generic))
    if (!near && key(record.product_name) !== wanted) continue
    const signature = JSON.stringify([lineKey(record), productKey(record), fen(record.price), stock(record)])
    if (seen.has(signature)) continue
    seen.add(signature)
    const exact = productFields.every((f) => !key(line[f]) || key(line[f]) === key(record[f]))
    offers.push({ ...record, exact })
  }
  offers.sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      Number(!!unavailable(a)) - Number(!!unavailable(b)) ||
      (fen(a.price) ?? Infinity) - (fen(b.price) ?? Infinity) ||
      clean(a.supplier_name).localeCompare(clean(b.supplier_name), 'zh'),
  )
  const hits = offers.filter((p) => p.exact)
  // One demand line, one choice. Missing specifications can yield several
  // distinct products. Never assign the demand to all of them.
  const unique = new Set(hits.map(productKey)).size === 1
  const choice = unique ? offers.findIndex((p) => p.exact && !unavailable(p)) : -1
  return { index, line, quantity: line.quantity, offers, choice }
}
export function quoteAmount(row) {
  const offer = row.offers[row.choice]
  const quantity = Math.min(row.quantity, stock(offer) ?? row.quantity)
  return { offer, requested: Number(row.quantity), quantity, amount: fen(offer.price) * quantity }
}
export function addPlan(rows) {
  const ids = new Set()
  return rows.map((row) => {
    const offer = row.offers[row.choice]
    const issue = unavailable(offer)
    check(!issue, '第 ' + (row.index + 1) + ' 行，' + issue)
    check(validQty(row.quantity), '第 ' + (row.index + 1) + ' 行数量应为 1 到 100000 的整数')
    const id = Number(offer.cloud_product_id)
    check(!ids.has(id), '选中了重复货源，请先核对并合并采购数量')
    ids.add(id)
    return quoteAmount(row)
  })
}
export function subtotal(p) {
  const total = fen(p.subtotal)
  if (total !== null) return total
  const price = fen(p.price)
  const n = price * Number(p.quantity)
  return price !== null && validQty(p.quantity) && Number.isSafeInteger(n) ? n : null
}
export function totals(items, plan = {}) {
  const amounts = items.map(subtotal)
  const sum = amounts.includes(null) ? null : amounts.reduce((a, b) => a + b, 0)
  const min = fen(plan.min_purchase)
  const free = fen(plan.free_shipping_purchase)
  const waived = free > 0 && sum !== null && sum >= free
  const fee = !items.length || waived ? 0 : fen(plan.freight)
  const total = sum !== null && fee !== null ? sum + fee : null
  const blocked = plan.allow_below_min_purchase === false && (min === null || sum === null || sum < min)
  return { sum, fee, total, min, free, waived, blocked }
}
export function cartIssue(p, supplier) {
  if (!validQty(p.quantity)) return '数量无效'
  if (p.supplier_id != null && Number(p.supplier_id) !== Number(supplier)) return '供应商已变化'
  const issue = unavailable({ ...p, supplier_id: supplier })
  if (issue) return issue
  const available = stock(p)
  return available !== null && p.quantity > available ? '仅剩 ' + available + (p.unit || '') : ''
}
export function snapshot(group, ids) {
  const goods = group.goods.filter((p) => ids.includes(Number(p.cloud_product_id)))
  check(
    goods.length > 0 &&
      goods.length === ids.length &&
      new Set(ids).size === ids.length &&
      new Set(goods.map((item) => Number(item.cloud_product_id))).size === ids.length,
    '购物车已变化，请重新选择商品',
  )
  const amounts = totals(goods, group.shipping_plan)
  check(!amounts.blocked, '未达到起配金额')
  check(amounts.total !== null && Number.isSafeInteger(amounts.total), '价格或运费不完整，请刷新购物车后核对')
  const lines = goods
    .map((p) => {
      const issue = cartIssue(p, group.supplier_id)
      check(!issue, (p.product_name || p.standard_name || '商品') + ' ' + issue + '，请核对购物车')
      return [
        Number(p.cloud_product_id),
        productKey(p),
        clean(p.batch_code),
        expiry(p),
        Number(p.quantity),
        fen(p.price),
        subtotal(p),
      ]
    })
    .sort((a, b) => a[0] - b[0])
  return JSON.stringify([
    Number(group.supplier_id),
    clean(group.supplier_name),
    lines,
    amounts.fee,
    amounts.total,
  ])
}
export const allowedPay = (p) =>
  validId(p.pay_method_id) &&
  (['货到付款', '现金支付'].includes(p.pay_method_name) || [1, 5].includes(Number(p.pay_method_id)))
export const statusLabels = { 1: '待付款', 5: '待发货', 2: '待收货', 3: '已完成', 4: '已取消' }
export function validateLines(raw) {
  check(
    Array.isArray(raw) && raw.length > 0 && raw.length <= 1000,
    '请提供 1 到 1000 行采购清单，超出请分批导入',
  )
  return raw.map((line, i) => {
    const item = identity(line)
    const at = '第 ' + (i + 1) + ' 行'
    check(item.product_name || item.standard_name, at + '缺少商品名或通用名')
    check(
      Object.values(item).every((s) => s.length <= 160),
      at + '内容过长，请核对',
    )
    const qty = clean(line.quantity) || '1'
    check(validQty(qty), at + '的采购数量应为 1 到 100000 的整数')
    return { ...item, quantity: Number(qty) }
  })
}
