export async function rpc(action, params = {}, signal) {
  let result
  try {
    const response = await fetch('/yesgo-knowledge-doc/rpc', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-YesGo-Knowledge': '1' },
      body: JSON.stringify({ action, params }),
      signal,
    })
    result = await response.json()
  } catch (e) {
    if (signal?.aborted) throw e
    throw Error('连接中断，请刷新核对结果后再操作')
  }
  if (result?.error || !result?.result) throw Error(result?.error || '返回内容异常，请刷新')
  return result.result
}
export function report(r) {
  if (!r || r.status === 'unknown') return '暂无可比对的岗位手册'
  const match = '与「' + r.source + '」的片段覆盖度 ' + Math.round(r.cover * 100) + '%'
  if (r.status === 'duplicate') return match + '，内容重复，已跳过'
  if (r.status === 'partial') return match + '，证据不足，仍可引用'
  return match + '，未发现重复'
}
export function feedback(doc) {
  if (doc.rejected?.length) return '文档已保存，未绑定 ' + doc.rejected.join('、')
  const skipped = Object.entries(doc.reports ?? {})
    .filter(([, r]) => r.status === 'duplicate')
    .map(([id]) => id)
  if (skipped.length) return '与岗位手册重复，已跳过 ' + skipped.join('、')
  return ''
}
export const size = (bytes) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? Math.ceil(bytes / 1024) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB'
export const token = (doc) => ({ id: doc.id, revision: doc.revision })
