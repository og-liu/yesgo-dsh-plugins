// A cached status can supply the label, but never authorizes an operation.
export function cardActions(row, blocked) {
  const primary = row.action || (row.status === '未安装' ? '安装' : row.current ? '已安装' : '安装')
  return {
    primary,
    canApply: !blocked && (row.action === '安装' || row.action === '更新'),
    canRemove: !blocked && row.removable === true,
    canEdit: !blocked && !row.withdrawn && Object.keys(row.sources ?? {}).length > 0,
  }
}
