// Resolve only immutable commits from the public monorepo. Never run plugin code.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { safePath } from './src/drafts.js'
import { slug } from './src/market.js'

const repo = 'git+https://github.com/og-liu/yesgo-dsh-plugins'
const git = (...args) => execFileSync('git', args, { maxBuffer: 8 * 1024 * 1024 })

export async function sourceFor(pkg, directory, get) {
  if (
    !slug.test(directory) ||
    pkg.repository?.directory !== 'plugins/' + directory ||
    pkg.repository?.url !== repo + '.git'
  )
    return
  let commit = pkg.gitHead
  if (pkg.dist?.attestations) {
    const path = '/-/npm/v1/attestations/' + pkg.name.replace('/', '%2f') + '@' + pkg.version
    const { attestations } = await get(path)
    const sha = pkg.dist.integrity
    const statements = attestations.map((a) =>
      JSON.parse(Buffer.from(a.bundle.dsseEnvelope.payload, 'base64')),
    )
    const provenance = statements.find(
      (s) =>
        s.predicateType === 'https://slsa.dev/provenance/v1' &&
        s.subject.some(
          (x) =>
            x.digest.sha512 && 'sha512-' + Buffer.from(x.digest.sha512, 'hex').toString('base64') === sha,
        ),
    )
    commit = provenance?.predicate.buildDefinition.resolvedDependencies.find(
      (d) => d.uri === repo + '@refs/heads/main',
    )?.digest.gitCommit
  }
  if (!/^[a-f0-9]{40}$/.test(commit)) return
  const tree = commit + ':plugins/' + directory
  const manifest = JSON.parse(git('show', tree + '/package.json'))
  if (manifest.name !== pkg.name || manifest.version !== pkg.version) throw Error('源码与发布版本不符')
  const files = {}
  let size = 0
  for (const line of git('ls-tree', '--full-tree', '-r', '-z', tree).toString().split('\0').filter(Boolean)) {
    const [mode, path, extra] = line.split('\t')
    if (!mode.startsWith('100') || extra !== undefined || !safePath(path)) throw Error('不支持的源码路径')
    const bytes = git('show', tree + '/' + path)
    size += bytes.length
    if (size > 8 * 1024 * 1024 || Object.keys(files).length >= 300) throw Error('源码超过编辑限制')
    files[path] = createHash('sha256').update(bytes).digest('hex')
  }
  return { commit, files }
}
