import { check, clean, dateString, fen, identity, statusLabels, totals } from '../shared/domain.js'

const suppliers = ['青禾医药（模拟）', '南星医药（模拟）', '远川医药（模拟）']
const catalog = [
  ['舒禾', '复方感冒颗粒', '10g × 9袋', '盒', '青禾示例制药厂', 1280, 6],
  ['安乐宁', '布洛芬混悬液', '100ml', '瓶', '南星示例制药厂', 1650, 4],
  ['果维', '维生素C咀嚼片', '60片', '瓶', '远川示例制药厂', 990, 12],
  ['清润', '润喉片', '12片 × 2板', '盒', '青禾示例制药厂', 860, 8],
  ['思源', '口服补液盐散', '5.125g × 6袋', '盒', '南星示例制药厂', 1470, 5],
  ['康宁', '医用棉签', '100支', '袋', '远川示例医疗用品厂', 320, 20],
  ['果维', '维生素C咀嚼片', '30片', '瓶', '青禾示例制药厂', 690, 8],
  ['舒禾', '复方感冒颗粒', '10g × 6袋', '盒', '青禾示例制药厂', 920, 4],
  ['安洁', '医用纱布块', '8cm × 10cm', '包', '南星示例医疗用品厂', 480, 10],
]
const plans = [
  { min_purchase: '50', free_shipping_purchase: '100', allow_below_min_purchase: false, freight: '8' },
  { min_purchase: '30', free_shipping_purchase: '120', allow_below_min_purchase: true, freight: '6' },
  { min_purchase: '40', free_shipping_purchase: '150', allow_below_min_purchase: false, freight: '10' },
]
const amount = (n) => (n / 100).toFixed(2)
const goods = catalog.flatMap(([product_name, standard_name, norms, unit, factory_name, price], i) =>
  Array.from({ length: i % 2 ? 2 : 3 }, (_, j) => {
    const pos = (i + j) % 3
    return {
      product_name,
      standard_name,
      norms,
      unit,
      factory_name,
      cloud_product_id: 1000 + 10 * i + j,
      supplier_id: pos + 1,
      supplier_name: suppliers[pos],
      stock: i === 3 && j === 0 ? 5 : 48 + i * 13 + j * 22,
      price: amount(price + 67 * j),
      batch_code: 'B' + (260901 + i * 11 + j),
      expiry_date: new Date().getFullYear() + 2 + '-' + String(1 + ((i + j) % 12)).padStart(2, '0') + '-28',
    }
  }),
)
export const example = catalog
  .slice(0, 6)
  .map((p, i) => ({ ...identity(goods.find((g) => g.cloud_product_id === 1000 + 10 * i)), quantity: p[6] }))
export function startDemo() {
  return {
    cart: {},
    orders: [],
    receipts: {},
    addresses: [
      {
        shipping_address_id: 1,
        collect_goods_company: '青禾示例药房',
        name: '模拟收货人',
        mobile: '00000000000',
        province_id: 110000,
        city_id: 110100,
        zone_id: 110101,
        province: '北京市',
        city: '北京市',
        zone: '东城区',
        address: '示例地址 1 号',
        is_default: true,
      },
    ],
  }
}
const methods = [
  { pay_method_id: 1, pay_method_name: '货到付款' },
  { pay_method_id: 5, pay_method_name: '现金支付' },
]
function groups(state) {
  return suppliers
    .map((supplier_name, i) => ({
      supplier_id: i + 1,
      supplier_name,
      shipping_plan: plans[i],
      goods: goods
        .filter((p) => p.supplier_id === i + 1 && state.cart[p.cloud_product_id])
        .map((p) => {
          const quantity = state.cart[p.cloud_product_id]
          return { ...p, quantity, subtotal: amount(fen(p.price) * quantity) }
        }),
    }))
    .filter((g) => g.goods.length)
}
export function simulate(state, method, path, { body: b, params: q = {} } = {}) {
  if (path === 'alliance-goods') {
    const match = (s, v) => clean(s).replace(/\s/g, '').includes(clean(v).replace(/\s/g, ''))
    const list = goods.filter(
      (p) =>
        q['standard_names[]'].some((n) => match(p.standard_name, n) || match(p.product_name, n)) &&
        (!q['product_names[]'] || p.product_name === q['product_names[]']),
    )
    return { list, total: list.length, has_more: false }
  }
  if (path === 'cart') return { list: groups(state) }
  if (path === 'cart-items') {
    if (method === 'DELETE') {
      const ids = q['cloud_product_ids[]']
      for (const id of ids) delete state.cart[id]
      return { deleted_count: ids.length, cloud_product_ids: ids }
    }
    const list = (method === 'PATCH' ? [b] : b.items).map(({ cloud_product_id: id, quantity }) => {
      const p = goods.find((g) => g.cloud_product_id === id)
      check(p, '模拟货源不存在')
      const want = quantity + (method === 'PATCH' ? 0 : state.cart[id] || 0)
      state.cart[id] = Math.min(want, p.stock)
      return { cloud_product_id: id, quantity: state.cart[id], truncated: state.cart[id] < want }
    })
    return method === 'PATCH' ? list[0] : { list }
  }
  if (path.startsWith('shipping-addresses')) {
    if (method === 'GET') return { list: state.addresses }
    const address = { ...b, shipping_address_id: b.shipping_address_id ?? state.addresses.length + 1 }
    if (method === 'PUT') {
      const target = state.addresses.find((a) => a.shipping_address_id === address.shipping_address_id)
      check(target, '地址不存在')
      Object.assign(target, address)
      delete target.province
      delete target.city
      delete target.zone
    } else state.addresses.push(address)
    return { address }
  }
  if (path === 'pay-methods') return { list: methods }
  if (path === 'purchase-orders') {
    if (method === 'GET') {
      const rows = state.orders.filter(
        (o) =>
          (!q.keyword || o.order_sn.includes(q.keyword)) &&
          (!q.order_status || String(o.order_status) === String(q.order_status)) &&
          (!q.start_time || o.created_at.slice(0, 10) >= q.start_time) &&
          (!q.end_time || o.created_at.slice(0, 10) <= q.end_time),
      )
      const start = (q.page - 1) * q.page_size
      return {
        list: rows.slice(start, start + q.page_size),
        total: rows.length,
        current_page: q.page,
        has_more: rows.length > start + q.page_size,
      }
    }
    if (method === 'DELETE') {
      const i = state.orders.findIndex((o) => o.order_sn === q.order_sn)
      check(i >= 0, '模拟单不存在')
      state.orders.splice(i, 1)
      return {}
    }
    if (state.receipts[b.request_id]) return state.receipts[b.request_id]
    const g = groups(state).find((g) => g.supplier_id === b.supplier_id)
    const lines = g.goods.filter((p) => b.cloud_product_ids.includes(p.cloud_product_id))
    const { sum, fee, total } = totals(lines, g.shipping_plan)
    const id = Date.now()
    state.orders.unshift({
      order_sn: 'DEMO' + id,
      created_at: dateString() + ' ' + new Date().toTimeString().slice(0, 8),
      supplier_name: g.supplier_name,
      order_status: 5,
      order_status_name: statusLabels[5],
      goods_total_fee: amount(sum),
      shipping_fee: amount(fee),
      order_total_fee: amount(total),
      pay_method_name: methods.find((p) => p.pay_method_id === b.pay_method_id).pay_method_name,
      receiving_info: { ...state.addresses.find((a) => a.shipping_address_id === b.address_id) },
      goods: lines,
      message: b.message,
    })
    for (const p of lines) delete state.cart[p.cloud_product_id]
    return (state.receipts[b.request_id] = {
      main_order_id: id,
      cloud_product_ids: b.cloud_product_ids,
      not_enough: [],
    })
  }
  throw Error('Unknown demo request')
}
