import { request } from 'node:https'
import {
  check,
  clean,
  productFields,
  PurchaseError,
  SessionError,
  markAmbiguous,
  planRow,
  validateLines,
} from '../shared/domain.js'

const root = '/api/core/agent-transfer'
export function endpoint(raw) {
  let u
  try {
    u = new URL(clean(raw))
  } catch {
    throw new PurchaseError('请输入有效的 HTTPS 地址')
  }
  check(
    u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash,
    '接口地址必须使用 HTTPS，且不能包含账号、查询参数或片段',
  )
  const prefix = u.pathname
    .replace(/\/+$/, '')
    .replace(/\/api(?:\/core(?:\/agent-transfer(?:\/alliance-goods)?)?)?$/, '')
  u.pathname = prefix + root + '/'
  return u
}
// The legacy API uses a query credential. Do not follow redirects, log URLs,
// echo arbitrary error messages or pass unfiltered upstream objects to the UI.
export function send(url, method, payload) {
  return new Promise((resolve, reject) => {
    const body = payload ? JSON.stringify(payload) : undefined
    const req = request(
      url,
      {
        method,
        signal: AbortSignal.timeout(25000),
        headers: {
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
        },
      },
      (res) => {
        const chunks = []
        let size = 0
        res.on('data', (chunk) => {
          size += chunk.length
          if (size > 12 * 1024 * 1024) req.destroy(new Error('response limit'))
          else chunks.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () => {
          let json
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          } catch {}
          resolve({ status: res.statusCode, json })
        })
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}
export function remote(base, token, transport = send) {
  const target = endpoint(base)
  check(typeof token === 'string' && token.trim() && token.length <= 4096, '请输入接口 Token')
  return async (method, path, { params = {}, body } = {}) => {
    const url = new URL(path, target)
    check(url.origin === target.origin && url.pathname.startsWith(target.pathname), '无效的调拨路径')
    url.searchParams.set('token', token.trim())
    for (const [k, v] of Object.entries(params)) {
      for (const value of Array.isArray(v) ? v : [v])
        if (value !== undefined && value !== '') url.searchParams.append(k, String(value))
    }
    let out
    try {
      out = await transport(url, method, body)
    } catch {
      throw new PurchaseError(
        method === 'GET'
          ? '接口连接失败或超时，请检查网络和地址'
          : '请求结果未知，请先刷新并核实，勿重复操作',
      )
    }
    const { status, json } = out
    if (status === 401 || json?.code === 40100) throw new SessionError('鉴权失败，请重新配置 Token')
    check(status >= 200 && status < 300, '调拨接口 HTTP ' + Number(status) + '，请核实权限和接口版本')
    check(typeof json?.code === 'number', '接口返回格式异常，缺少状态码')
    check(json.code === 0, '调拨接口未接受请求（代码 ' + json.code + '），请刷新并核对')
    return json.data ?? {}
  }
}

export const fields = (raw, keys) =>
  Object.fromEntries(
    keys.map((k) => [k, raw?.[k]]).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)),
  )
const goodsKeys = [
  ...productFields,
  'cloud_product_id',
  'supplier_id',
  'supplier_name',
  'batch_code',
  'expiry_date',
  'stock',
  'price',
  'image',
  'quantity',
  'subtotal',
]
export const asGood = (p) => fields(p, goodsKeys)
export const asAddress = (a) =>
  fields(a, [
    'shipping_address_id',
    'collect_goods_company',
    'name',
    'mobile',
    'province',
    'city',
    'zone',
    'address',
    'province_id',
    'city_id',
    'zone_id',
    'is_current',
    'is_default',
    'is_gsp_address',
  ])
export const asPay = (p) => fields(p, ['pay_method_id', 'pay_method_name'])
export function list(data) {
  check(Array.isArray(data?.list), '调拨接口缺少列表，请核对接口版本')
  return data.list
}
export function cartGroups(data) {
  const products = new Set(),
    suppliers = new Set()
  return list(data)
    .map((g) => {
      check(Array.isArray(g?.goods), '购物车商品格式异常')
      check(
        g.supplier_id != null && !suppliers.has(String(g.supplier_id)),
        '购物车供应商编号缺失或重复，请核对',
      )
      suppliers.add(String(g.supplier_id))
      for (const item of g.goods) {
        const id = String(item?.cloud_product_id)
        check(
          item?.cloud_product_id != null && !products.has(id),
          '购物车商品编号缺失或重复，不能确定批次或供应商，请在平台核对',
        )
        products.add(id)
      }
      return {
        ...fields(g, ['supplier_id', 'supplier_name']),
        shipping_plan: fields(g.shipping_plan, [
          'min_purchase',
          'free_shipping_purchase',
          'freight',
          'allow_below_min_purchase',
        ]),
        goods: g.goods.map(asGood),
      }
    })
    .filter((g) => g.goods.length)
}
export function history(data) {
  const rows = list(data).map((o) => ({
    ...fields(o, [
      'order_sn',
      'created_at',
      'supplier_name',
      'order_status',
      'order_status_name',
      'goods_total_fee',
      'shipping_fee',
      'order_total_fee',
      'pay_method_name',
    ]),
    receiving_info: asAddress(o.receiving_info),
    goods: Array.isArray(o.goods) ? o.goods.map(asGood) : [],
  }))
  return { ...fields(data, ['total', 'current_page', 'per_page', 'total_pages', 'has_more']), list: rows }
}

async function pages(api, names, product, limit) {
  const rows = []
  for (let page = 1; page <= 50; page++) {
    const data = await api('GET', 'alliance-goods', {
      params: { 'standard_names[]': names, 'product_names[]': product, page, page_size: 1000 },
    })
    const batch = list(data)
    limit.left -= batch.length
    check(limit.left >= 0, '货源超过 20000 条，请缩小查询范围')
    rows.push(...batch.map(asGood))
    if (!data.has_more && !(Number(data.total) > rows.length)) return rows
    check(batch.length, '接口未返回完整报价，请重试')
  }
  throw new PurchaseError('报价分页超出限制，请拆分清单')
}
// Keep request-to-row provenance. Paired searches use one product at a time
// because independent arrays of names would create a Cartesian product.
export async function quote(api, input) {
  const lines = validateLines(input)
  const limit = { left: 20000 }
  const pairs = new Map(),
    names = new Set(),
    results = new Map()
  const key = (p) => JSON.stringify([p.standard_name, p.product_name])
  for (const p of lines) {
    if (p.product_name && p.standard_name && p.product_name !== p.standard_name) pairs.set(key(p), p)
    else names.add(p.standard_name || p.product_name)
  }
  const jobs = [...pairs]
  await Promise.all(
    Array.from({ length: Math.min(4, jobs.length) }, async () => {
      while (jobs.length) {
        const [id, p] = jobs.shift()
        const rows = await pages(api, [p.standard_name], p.product_name, limit)
        if (rows.length) results.set(id, rows)
        else names.add(p.standard_name)
      }
    }),
  )
  // Keep GET URLs reasonably short even with percent-encoded Chinese names.
  let batch = [],
    size = 0
  const batches = []
  for (const name of names) {
    const cost = encodeURIComponent(name).length + 24
    if (batch.length >= 50 || size + cost > 4800) {
      batches.push(batch)
      batch = []
      size = 0
    }
    batch.push(name)
    size += cost
  }
  if (batch.length) batches.push(batch)
  for (const batch of batches) {
    const records = await pages(api, batch, undefined, limit)
    for (const name of batch) results.set(name, records)
  }
  const all = [...new Set(results.values())].flat()
  const unsafe = new Set(
    markAmbiguous(all)
      .filter((r) => r.ambiguous)
      .map((r) => String(r.cloud_product_id)),
  )
  let count = 0
  return lines.map((p, i) => {
    const candidates = results.get(key(p)) ?? results.get(p.standard_name || p.product_name)
    const row = planRow(
      p,
      candidates.map((r) => (unsafe.has(String(r.cloud_product_id)) ? { ...r, ambiguous: true } : r)),
      i,
    )
    count += row.offers.length
    check(count <= 20000, '候选货源过多，请分批查询')
    return row
  })
}
