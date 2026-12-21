const { useEffect, useRef } = React
const paths = {
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  file: 'M14 2H5v20h14V7l-5-5v5h5M8 12h8m-8 4h6',
  search: 'M19 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 5 6',
  upload: 'M12 16V3m-6 6 6-6 6 6M3 15v5h18v-5',
  download: 'M12 3v13m-6-6 6 6 6-6M3 16v5h18v-5',
  star: 'm10 3 2.5 7L19 12l-6.5 2-2.5 7-2.5-7L1 12l6.5-2ZM19 2v6m-3-3h6',
  folder: 'M2 5h8l2 3h10v12H2ZM2 10h20',
  user: 'M15 20v-3a6 4 0 0 0-12 0v3M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM19 8v6m-3-3h6',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  edit: 'M4 16 17 3l4 4L8 20l-5 1Zm10-10 4 4',
  start: 'M6 4v16l14-8Z',
  pause: 'M8 5v14M16 5v14',
  close: 'M6 6l12 12M6 18 18 6',
  refresh: 'M20 10a8 8 0 1 0-.8 6M20 4v6h-6',
  check: 'M4 12l5 5L20 6',
  eye: 'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
}
export function Icon({ name, size = 16 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'pause' ? 3 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function Action({ label, icon, ...props }) {
  return (
    <button type="button" title={label} aria-label={label} className="kd-icon" {...props}>
      <Icon name={icon} />
    </button>
  )
}
export function Dialog({ ui, title, children, footer, wide }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      className={wide ? 'kd-wide' : ''}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!ui.busy) ui.close()
      }}
    >
      <header>
        <strong>{title}</strong>
        <Action label="关闭" icon="close" disabled={!!ui.busy} onClick={ui.close} />
      </header>
      <fieldset disabled={!!ui.busy}>{children}</fieldset>
      {ui.error && (
        <div className="kd-alert" role="alert">
          {ui.error}
        </div>
      )}
      <footer>
        {ui.busy && <span role="status">{ui.busy}…</span>}
        <button disabled={!!ui.busy} onClick={ui.close}>
          取消
        </button>
        {footer}
      </footer>
    </dialog>
  )
}
export function Folder({ value, set, folders }) {
  const id = React.useId()
  return (
    <label>
      文件夹
      <input
        maxLength={64}
        value={value}
        list={id}
        onChange={(e) => set(e.target.value)}
        placeholder="未分类，可输入新文件夹名称"
      />
      <datalist id={id}>
        {folders.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
    </label>
  )
}
export function Picker({ agents, ids, set, reports }) {
  return (
    <div className="kd-pick">
      {!agents.length && <p>没有可用的智能体。</p>}
      {agents.map((a) => (
        <label key={a.id}>
          <input type="checkbox" checked={ids.includes(a.id)} onChange={() => set(a.id)} />
          <span>
            <strong>{a.name}</strong>
            <small>{a.id}</small>
            {reports?.[a.id] && (
              <div className={reports[a.id].status === 'duplicate' ? 'kd-warn' : 'kd-note'}>
                {reports[a.id].text}
              </div>
            )}
          </span>
        </label>
      ))}
    </div>
  )
}
