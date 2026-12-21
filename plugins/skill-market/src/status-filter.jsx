import { Icon } from './icons.jsx'

export function StatusFilter({ value, options, onSelect }) {
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef(null)
  const list = React.useRef(null)
  const id = React.useId()

  function close() {
    setOpen(false)
    trigger.current.focus({ preventScroll: true })
  }

  React.useLayoutEffect(() => {
    if (!open) return
    const button = trigger.current
    const doc = button.ownerDocument
    list.current.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true })
    function outside(event) {
      const path = event.composedPath()
      if (path.includes(button.parentElement)) return
      // Dismiss without also triggering a card or a bulk action underneath.
      if (path.includes(button.closest('.ym-root'))) {
        event.preventDefault()
        event.stopPropagation()
      }
      setOpen(false)
    }
    function escape(event) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    doc.addEventListener('click', outside, true)
    doc.addEventListener('keydown', escape, true)
    return () => {
      doc.removeEventListener('click', outside, true)
      doc.removeEventListener('keydown', escape, true)
    }
  }, [open])

  function move(event) {
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    const items = list.current.children
    const i = Array.prototype.indexOf.call(items, event.target)
    const next = {
      ArrowDown: (i + 1) % items.length,
      ArrowUp: (i + items.length - 1) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (open) items[next].focus()
    else setOpen(true)
  }

  return (
    <div className="ym-filter" onKeyDown={move}>
      <button
        type="button"
        ref={trigger}
        aria-haspopup="listbox"
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{value || '全部状态'}</span>
        <Icon name="chevron" size={16} />
      </button>
      <div role="listbox" ref={list} id={id} aria-label="状态筛选" aria-hidden={!open}>
        {['', ...options].map((status) => (
          <button
            key={status}
            type="button"
            role="option"
            tabIndex={-1}
            aria-label={status || '全部状态'}
            aria-selected={value === status}
            onClick={() => {
              onSelect(status)
              close()
            }}
          >
            {status || '全部状态'}
          </button>
        ))}
      </div>
    </div>
  )
}
