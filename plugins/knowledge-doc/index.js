import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Library, LibraryError, check } from './host/library.js'
import { roster, skills, tools } from './host/bridge.js'
import { sources } from './host/dedup.js'
import { author } from './host/author.js'
import { features } from './host/features.js'

export const name = '@yesgo-dsh/knowledge-doc'
export const inject = [
  'profileContext',
  'webServer',
  'agentPresets',
  'tools',
  'skills',
  'userQuestions',
  'agentDefaultModel',
  'llm',
]

export function service(ctx, db) {
  return async (action, params, signal) => {
    switch (action) {
      case 'list': {
        const agents = await db.roster()
        // A temporarily broken declaration is hidden, not treated as a removed preset.
        const registered = await ctx.agentPresets.list()
        db.prune(registered.map((a) => a.id))
        return { agents, features: db.features(), docs: db.list(params.q, agents) }
      }
      case 'read':
        return db.read(params.id)
      case 'upload':
        return db.create(params)
      case 'compose':
        return db.create(params, 'draft')
      case 'hints':
      case 'draft':
        return author(ctx, db, action, params, signal)
      case 'save':
      case 'ref':
      case 'bind':
      case 'dedup':
      case 'folder':
      case 'delete':
        return db.change(action, params)
      default:
        throw new LibraryError('未知操作')
    }
  }
}

export function route(call) {
  return {
    kind: 'exact',
    path: '/yesgo-knowledge-doc/rpc',
    async handler(req, res) {
      function reply(status, data) {
        if (res.destroyed) return
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        res.end(JSON.stringify(data))
      }
      const h = req.headers
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress))
        return reply(403, { error: '仅本机可访问' })
      if (req.method !== 'POST') return reply(405, { error: '仅支持 POST' })
      if (
        !/^application\/json(?:;|$)/i.test(h['content-type'] || '') ||
        h['x-yesgo-knowledge'] !== '1' ||
        (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') ||
        (h.origin && !['http://' + h.host, 'https://' + h.host].includes(h.origin))
      )
        return reply(403, { error: '无效的请求来源' })
      try {
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 50 * 1024 * 1024) return reply(413, { error: '请求超过 50 MB' })
          chunks.push(chunk)
        }
        const { action, params } = JSON.parse(Buffer.concat(chunks).toString())
        check(params && typeof params === 'object' && !Array.isArray(params), '请求参数错误')
        const abort = new AbortController()
        res.once('close', () => abort.abort())
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(180000)])
        reply(200, { result: await call(action, params, signal) })
      } catch (e) {
        reply(400, { error: e instanceof LibraryError ? e.message : '知识文档操作失败，请刷新后核对结果' })
      }
    },
  }
}

export function apply(ctx) {
  const dir = join(ctx.profileContext.dir, 'yesgo-knowledge-doc')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  let control
  const db = new Library(
    join(dir, 'library.sqlite'),
    () => roster(ctx),
    (id) => sources(ctx, id),
    () => control?.invalidate(),
  )
  ctx.on('dispose', () => db.close())
  ctx.provide('yesgoKnowledge', features(db))
  ctx.skills.registerProvider((registration) => {
    control = registration
    return skills(ctx, db)
  })
  ctx.tools.include(tools(ctx, db))
  ctx.effect(() => ctx.webServer.register(route(service(ctx, db))))
}
