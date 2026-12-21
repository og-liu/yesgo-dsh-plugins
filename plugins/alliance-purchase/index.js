import {
  lstatSync,
  readdirSync,
  unlinkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { check, PurchaseError, SessionError } from './shared/domain.js'
import { createService } from './host/service.js'

export const name = '@yesgo-dsh/alliance-purchase'
export const inject = ['webServer']

// Version 0.1.0 kept its local cart and its submission journal separately.
// Real account journals and unrelated files must never be touched.
export function cleanLegacyData(dir) {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^(?:order-)?demo\.json(?:\.tmp-\d+)?$/.test(entry.name)) continue
    try {
      unlinkSync(join(dir, entry.name))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
}

export function storage(dir) {
  const path = (key) => join(dir, key + '.json')
  return {
    load(key) {
      try {
        return JSON.parse(readFileSync(path(key), 'utf8'))
      } catch (e) {
        if (e.code === 'ENOENT') return null
        throw new PurchaseError('无法读取采购记录，请检查本机存储，勿重复提交')
      }
    },
    save(key, data) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const target = path(key),
        tmp = target + '.tmp-' + process.pid
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
      renameSync(tmp, target)
    },
  }
}
export function route(service) {
  return {
    kind: 'exact',
    path: '/yesgo-alliance-purchase/rpc',
    async handler(req, res) {
      const reply = (status, out) => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify(out))
      }
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress))
        return reply(403, { error: '仅本机可访问' })
      if (req.method !== 'POST') return reply(405, { error: '仅支持 POST' })
      if (
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
        req.headers['x-yesgo-purchase'] !== '1' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        (req.headers.origin &&
          !['http://' + req.headers.host, 'https://' + req.headers.host].includes(req.headers.origin))
      )
        return reply(403, { error: '无效的请求来源' })
      try {
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 4 * 1024 * 1024) return reply(413, { error: '清单过大，请分批导入' })
          chunks.push(chunk)
        }
        const { action, params } = JSON.parse(Buffer.concat(chunks).toString())
        check(typeof action === 'string' && params && typeof params === 'object', '请求格式错误')
        const result = await service(action, params)
        reply(200, { result })
      } catch (e) {
        reply(400, {
          expired: e instanceof SessionError,
          error: e instanceof PurchaseError ? e.message : '采购服务处理失败，请核对数据并刷新',
        })
      }
    },
  }
}
export function apply(ctx) {
  const server = ctx.webServer ?? ctx.get('webServer')
  const dir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'yesgo-alliance-purchase')
  cleanLegacyData(dir)
  const service = createService({
    ...storage(dir),
    writeOrigin: process.env.YESGO_PURCHASE_WRITE_ORIGIN,
    deleteOrigin: process.env.YESGO_PURCHASE_DELETE_ORIGIN,
  })
  ctx.effect(() => server.register(route(service)))
}
