/**
 * @yesgo-dsh/brand — Client half.
 *
 * Standard slots for the sidebar and Hero logo, plus a small controlled CSS
 * layer so the official sidebar can fit the legacy YesGo brand size. The
 * settings section ports the legacy brand form (preview, name, logo, sizes,
 * welcome text). The Hero mark slot renders the brand line, and a
 * CSS rule hides the original title group.
 */
window.__ModuleLoader__.load({
  id: '@yesgo-dsh/brand',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useSyncExternalStore } = React

    const API = '/yesgo-brand'
    const DEFAULT_CFG = Object.freeze({
      name: 'YesGo',
      fontSize: 28,
      welcome: '一切皆可配置',
      welcomeFontSize: 28,
      heroLogoSize: 72,
      heroNameSize: 38,
      sidebarLogoSize: 50,
      hasLogo: false,
      logoUrl: `${API}/logo?v=default`,
    })

    const PANEL_CSS = [
      '.twb-section{box-sizing:border-box;max-width:720px}',
      '.twb-mb{margin-bottom:20px}',
      '.twb-secTitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary,#5c6470);margin-bottom:4px}',
      '.twb-muted{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a929c);margin:0 0 14px;line-height:1.6}',
      '.twb-field{margin-bottom:14px}',
      '.twb-field .lab{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#5c6470);margin-bottom:5px}',
      '.twb-input{box-sizing:border-box;width:100%;height:34px;border:1px solid var(--dsw-alias-border-l2,#e2e6ea);border-radius:10px;padding:0 12px;font-size:13px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2833);outline:none;transition:.15s}',
      '.twb-input:focus{border-color:var(--dsw-alias-state-business-primary,#4c7dff);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c7dff) 18%,transparent)}',
      '.twb-row{display:flex;align-items:center;gap:10px}',
      '.twb-fileName{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a929c)}',
      '.twb-slider{flex:1;min-width:0;accent-color:var(--dsw-alias-state-business-primary,#4c7dff)}',
      '.twb-sliderVal{flex:none;min-width:38px;text-align:right;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2833)}',
      '.twb-actions{display:flex;gap:10px;align-items:center;margin-top:6px;flex-wrap:wrap}',
      '.twb-btn{height:34px;padding:0 16px;border-radius:10px;font-size:13px;font-weight:600;border:1px solid transparent;cursor:pointer;transition:.15s}',
      '.twb-btn.primary{background:var(--dsw-alias-button-primary-fill,#1f2833);color:var(--dsw-alias-label-primary-foreground,#fff)}',
      '.twb-btn.primary:hover{background:var(--dsw-alias-button-primary-hover,#43454a)}',
      '.twb-btn.ghost{background:var(--dsw-alias-bg-base,#fff);border-color:var(--dsw-alias-border-l2,#e2e6ea);color:var(--dsw-alias-label-secondary,#5c6470)}',
      '.twb-btn.ghost:hover{border-color:var(--dsw-alias-state-business-primary,#4c7dff);color:var(--dsw-alias-state-business-primary,#4c7dff)}',
      '.twb-btn:disabled{opacity:.5;cursor:not-allowed}',
      '.twb-status{font-size:12px;display:flex;align-items:center;gap:6px;min-height:20px}',
      '.twb-status .s-ok{color:var(--dsw-alias-state-success-primary,#1f9d57)}',
      '.twb-status .s-err{color:var(--dsw-alias-state-error-primary,#d64545)}',
      '.ygb-heroLine{display:flex;align-items:flex-end;gap:12px;flex-wrap:nowrap;height:auto;min-width:0;color:var(--dsw-alias-label-primary,#1f2833)}',
      '.ygb-heroLine img{display:block;object-fit:contain;flex:none}',
      '.ygb-heroLineName{font-weight:700;letter-spacing:.01em;color:inherit;white-space:nowrap}',
      '.ygb-heroLineWelcome{font-weight:400;color:inherit;white-space:nowrap}',
    ].join('\n')

    // Controlled compatibility layer: the official sidebar brand row is 24px
    // high, so larger legacy sizes would be clipped. These structural selectors
    // use the slot anchors rather than hashed CSS-module class names.
    const SIDEBAR_CSS = [
      ':has(> [data-slot="sidebar.brand.mark"]){height:auto!important;min-height:24px!important}',
      ':has(> * > [data-slot="sidebar.brand.mark"]){height:auto!important;min-height:24px!important;align-items:flex-end!important}',
      ':has(> * > * > [data-slot="sidebar.brand.mark"]){height:auto!important;overflow:visible!important}',
      ':has(> * > * > * > [data-slot="sidebar.brand.mark"]){height:auto!important;min-height:50px!important;padding:8px 0!important;overflow:visible!important}',
      ':has(> [data-slot="sidebar.brand.name"]){height:auto!important;line-height:1.15!important}',
      // The Hero mark slot is the official Logo position; render the legacy
      // logo + name + welcome line there and hide the official title group.
      ':has(> [data-slot="conversation.hero.brand.mark"]){width:auto!important;height:auto!important;flex:none!important;overflow:visible!important}',
      ':has(> span > [data-slot="conversation.hero.brand.mark"])>span:last-child{display:none!important}',
    ].join('\n')

    let current = DEFAULT_CFG
    const listeners = new Set()

    function subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }

    function getSnapshot() {
      return current
    }

    function publish(cfg) {
      if (cfg === undefined || cfg === null) return
      current = { ...DEFAULT_CFG, ...cfg }
      for (const listener of listeners) listener()
    }

    async function request(path, options) {
      const response = await fetch(`${API}${path}`, {
        cache: 'no-store',
        ...options,
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error('服务返回了无法解析的内容')
      }
      if (!response.ok || payload?.ok !== true) {
        throw new Error(payload?.error || `请求失败（${response.status}）`)
      }
      publish(payload.cfg)
      return payload.cfg
    }

    function load() {
      fetch(`${API}/get`, { cache: 'no-store' })
        .then((response) => response.json())
        .then((payload) => {
          if (payload?.ok === true) publish(payload.cfg)
        })
        .catch(() => {
          // Keep the bundled defaults; the UI still renders.
        })
    }

    function useCfg() {
      return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    }

    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      const existing = document.querySelector('style[data-yesgo-brand-ui]')
      if (existing !== null) {
        existing.textContent = `${PANEL_CSS}\n${SIDEBAR_CSS}`
        return () => existing.remove()
      }
      const style = document.createElement('style')
      style.setAttribute('data-yesgo-brand-ui', '1')
      style.textContent = `${PANEL_CSS}\n${SIDEBAR_CSS}`
      document.head.appendChild(style)
      return () => style.remove()
    }

    function SidebarMark() {
      const cfg = useCfg()
      const edge = Number(cfg.sidebarLogoSize) || 50
      return h('img', {
        src: cfg.logoUrl,
        alt: '',
        width: edge,
        height: edge,
        draggable: false,
        style: {
          display: 'block',
          width: `${edge}px`,
          height: `${edge}px`,
          objectFit: 'contain',
          flex: 'none',
        },
      })
    }

    function SidebarName() {
      const cfg = useCfg()
      const fontSize = Number(cfg.fontSize) || 28
      return h('span', {
        style: {
          display: 'block',
          maxWidth: '180px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontWeight: 700,
          fontSize: `${fontSize}px`,
          lineHeight: `${fontSize + 8}px`,
          letterSpacing: '0.04em',
        },
      }, cfg.name)
    }

    function HeroLine() {
      const cfg = useCfg()
      const logoSize = Number(cfg.heroLogoSize) || 72
      const nameSize = Number(cfg.heroNameSize) || 38
      const welcomeSize = Number(cfg.welcomeFontSize) || 28
      return h('div', {
        className: 'ygb-heroLine',
        'data-yesgo-hero-line': true,
      }, [
        h('img', {
          key: 'logo',
          src: cfg.logoUrl,
          alt: '',
          draggable: false,
          style: { height: `${logoSize}px`, width: 'auto', maxWidth: '200px', objectFit: 'contain' },
        }),
        h('span', {
          key: 'name',
          className: 'ygb-heroLineName',
          style: { fontSize: `${nameSize}px`, lineHeight: `${nameSize + 8}px` },
        }, cfg.name),
        h('span', {
          key: 'welcome',
          className: 'ygb-heroLineWelcome',
          style: { fontSize: `${welcomeSize}px`, lineHeight: `${welcomeSize + 8}px` },
        }, cfg.welcome),
      ])
    }

    function BrandIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
      }, [
        h('path', {
          key: 'palette',
          d: 'M8 1.8a6.2 6.2 0 1 0 6.2 6.2c0-.7-.6-1.2-1.2-1.2h-1.3a1.3 1.3 0 0 1 0-2.6H12A6.2 6.2 0 0 0 8 1.8Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('circle', { key: 'dot-1', cx: 5.8, cy: 5.4, r: 1.1, fill: 'currentColor' }),
        h('circle', { key: 'dot-2', cx: 9.6, cy: 4.1, r: 0.85, fill: 'currentColor' }),
        h('circle', { key: 'dot-3', cx: 5.0, cy: 9.2, r: 0.85, fill: 'currentColor' }),
        h('path', {
          key: 'brush',
          d: 'M9.2 12.6l3.4-3.4M9.6 12.8l1.2 1.2',
          stroke: 'currentColor',
          strokeWidth: 1.1,
          strokeLinecap: 'round',
        }),
      ])
    }

    function BrandSettings() {
      const [cfg, setCfg] = useState(() => ({ ...DEFAULT_CFG, ...getSnapshot() }))
      const [busy, setBusy] = useState(false)
      const [status, setStatus] = useState({ cls: '', text: '' })
      const [fileName, setFileName] = useState('')
      const fileRef = useRef(null)

      useEffect(() => {
        let alive = true
        fetch(`${API}/get`, { cache: 'no-store' })
          .then((response) => response.json())
          .then((payload) => {
            if (!alive) return
            if (payload?.ok === true) {
              publish(payload.cfg)
              setCfg((previous) => ({ ...previous, ...payload.cfg }))
            }
          })
          .catch(() => {})
        return () => { alive = false }
      }, [])

      function update(key, value) {
        setCfg((previous) => ({ ...previous, [key]: value }))
      }

      async function run(operation) {
        setBusy(true)
        setStatus({ cls: '', text: '' })
        try {
          await operation()
        } catch (error) {
          setStatus({ cls: 's-err', text: error instanceof Error ? error.message : String(error) })
        } finally {
          setBusy(false)
        }
      }

      function save() {
        const name = String(cfg.name || '').trim()
        if (name.length === 0) {
          setStatus({ cls: 's-err', text: '品牌名不能为空' })
          return
        }
        setBusy(true)
        setStatus({ cls: '', text: '' })
        request('/save', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name,
            fontSize: cfg.fontSize,
            welcome: cfg.welcome,
            welcomeFontSize: cfg.welcomeFontSize,
            heroLogoSize: cfg.heroLogoSize,
            heroNameSize: cfg.heroNameSize,
            sidebarLogoSize: cfg.sidebarLogoSize,
          }),
        }).then((next) => {
          setCfg((previous) => ({ ...previous, ...next }))
          setStatus({ cls: 's-ok', text: '品牌已保存。' })
        }).catch((error) => {
          setStatus({ cls: 's-err', text: error instanceof Error ? error.message : String(error) })
        }).finally(() => setBusy(false))
      }

      function upload(file) {
        if (file === undefined) return
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
          setStatus({ cls: 's-err', text: '只支持 PNG/JPEG/WebP 图片' })
          return
        }
        if (file.size > 2 * 1024 * 1024) {
          setStatus({ cls: 's-err', text: '图片不能超过 2MB' })
          return
        }
        setFileName(file.name || '')
        const reader = new FileReader()
        reader.onerror = () => setStatus({ cls: 's-err', text: '读取图片失败' })
        reader.onload = () => {
          run(async () => {
            const next = await request('/logo', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ dataUrl: reader.result }),
            })
            setCfg((previous) => ({ ...previous, ...next }))
            setStatus({ cls: 's-ok', text: 'Logo 已上传。' })
          })
        }
        reader.readAsDataURL(file)
      }

      function reset() {
        run(async () => {
          const next = await request('/reset', { method: 'POST' })
          setCfg({ ...DEFAULT_CFG, ...next })
          setStatus({ cls: 's-ok', text: '已恢复默认品牌。' })
        })
      }

      const previewLogo = Number(cfg.sidebarLogoSize) || 50
      const previewFont = Number(cfg.fontSize) || 28
      const uploadHint = cfg.hasLogo
        ? '已上传自定义 Logo，可点击更换'
        : (fileName ? `已选：${fileName}` : '未上传则使用默认 Logo（PNG/JPEG/WebP，≤2MB）')

      return h('section', { className: 'twb-section', 'aria-label': 'YesGo 品牌配置' }, [
        h('div', { key: 'title', style: { fontSize: '18px', fontWeight: 600, margin: '0 0 12px' } }, '品牌配置'),
        h('p', { key: 'intro', className: 'twb-muted' },
          '上传平台的 Logo、设置品牌名与名称字号、自定义欢迎语。保存后，侧边栏与首页品牌区会按此展示；客户交接后可自行修改。'),
        h('div', { key: 'preview', className: 'twb-mb' }, [
          h('div', { key: 'label', className: 'twb-secTitle' }, '当前品牌预览'),
          h('div', { key: 'row', style: { display: 'flex', alignItems: 'flex-end', gap: '6px' } }, [
            h('img', {
              key: 'logo',
              src: cfg.logoUrl,
              alt: '',
              draggable: false,
              style: {
                height: `${previewLogo}px`,
                width: 'auto',
                maxWidth: '160px',
                objectFit: 'contain',
                display: 'block',
                transform: `translateY(${Math.round(previewFont * -0.16)}px)`,
              },
            }),
            h('span', {
              key: 'name',
              style: {
                fontWeight: 700,
                color: 'var(--dsw-alias-label-primary,#0f1115)',
                letterSpacing: '0.04em',
                fontSize: `${previewFont}px`,
                lineHeight: `${previewFont + 8}px`,
              },
            }, cfg.name || 'YesGo'),
          ]),
        ]),
        h('div', { key: 'fields', className: 'twb-mb' }, [
          h('div', { key: 'logo-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-brand-logo' }, '品牌 Logo'),
            h('input', {
              key: 'file',
              id: 'yesgo-brand-logo',
              ref: fileRef,
              type: 'file',
              accept: 'image/png,image/jpeg,image/webp',
              style: { display: 'none' },
              onChange: (event) => {
                upload(event.target.files?.[0])
                event.target.value = ''
              },
            }),
            h('div', { key: 'row', className: 'twb-row' }, [
              h('button', {
                key: 'upload',
                type: 'button',
                className: 'twb-btn ghost',
                disabled: busy,
                onClick: () => fileRef.current?.click(),
              }, cfg.hasLogo ? '更换自定义 Logo' : '上传自定义 Logo'),
              h('span', { key: 'hint', className: 'twb-fileName' }, uploadHint),
            ]),
          ]),
          h('div', { key: 'name-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-brand-name' }, '品牌名称'),
            h('input', {
              key: 'input',
              id: 'yesgo-brand-name',
              className: 'twb-input',
              value: cfg.name || '',
              placeholder: '如：YesGo',
              maxLength: 40,
              disabled: busy,
              onChange: (event) => update('name', event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') save() },
            }),
          ]),
          h('div', { key: 'side-logo-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-sidebar-logo-size' }, '侧边栏 Logo 大小'),
            h('div', { key: 'row', className: 'twb-row' }, [
              h('input', {
                key: 'range',
                id: 'yesgo-sidebar-logo-size',
                className: 'twb-slider',
                type: 'range',
                min: 16,
                max: 64,
                step: 1,
                value: cfg.sidebarLogoSize || 50,
                disabled: busy,
                onChange: (event) => update('sidebarLogoSize', Number(event.target.value)),
              }),
              h('span', { key: 'value', className: 'twb-sliderVal' }, `${cfg.sidebarLogoSize || 50}px`),
            ]),
          ]),
          h('div', { key: 'font-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-name-size' }, '名称字号'),
            h('div', { key: 'row', className: 'twb-row' }, [
              h('input', {
                key: 'range',
                id: 'yesgo-name-size',
                className: 'twb-slider',
                type: 'range',
                min: 12,
                max: 28,
                step: 1,
                value: cfg.fontSize || 28,
                disabled: busy,
                onChange: (event) => update('fontSize', Number(event.target.value)),
              }),
              h('span', { key: 'value', className: 'twb-sliderVal' }, `${cfg.fontSize || 28}px`),
            ]),
          ]),
          h('div', { key: 'welcome-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-welcome' }, '欢迎语'),
            h('input', {
              key: 'input',
              id: 'yesgo-welcome',
              className: 'twb-input',
              value: cfg.welcome || '',
              placeholder: '如：一切皆可配置',
              maxLength: 40,
              disabled: busy,
              onChange: (event) => update('welcome', event.target.value),
            }),
          ]),
          h('div', { key: 'welcome-size-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-welcome-size' }, '欢迎语字号'),
            h('div', { key: 'row', className: 'twb-row' }, [
              h('input', {
                key: 'range',
                id: 'yesgo-welcome-size',
                className: 'twb-slider',
                type: 'range',
                min: 12,
                max: 44,
                step: 1,
                value: cfg.welcomeFontSize || 28,
                disabled: busy,
                onChange: (event) => update('welcomeFontSize', Number(event.target.value)),
              }),
              h('span', { key: 'value', className: 'twb-sliderVal' }, `${cfg.welcomeFontSize || 28}px`),
            ]),
          ]),
          h('div', { key: 'hero-logo-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-hero-logo-size' }, 'Logo 大小（欢迎页）'),
            h('div', { key: 'row', className: 'twb-row' }, [
              h('input', {
                key: 'range',
                id: 'yesgo-hero-logo-size',
                className: 'twb-slider',
                type: 'range',
                min: 16,
                max: 72,
                step: 1,
                value: cfg.heroLogoSize || 72,
                disabled: busy,
                onChange: (event) => update('heroLogoSize', Number(event.target.value)),
              }),
              h('span', { key: 'value', className: 'twb-sliderVal' }, `${cfg.heroLogoSize || 72}px`),
            ]),
          ]),
          h('div', { key: 'hero-name-field', className: 'twb-field' }, [
            h('label', { key: 'label', className: 'lab', htmlFor: 'yesgo-hero-name-size' }, '品牌名称大小（欢迎页）'),
            h('div', { key: 'row', className: 'twb-row' }, [
              h('input', {
                key: 'range',
                id: 'yesgo-hero-name-size',
                className: 'twb-slider',
                type: 'range',
                min: 12,
                max: 56,
                step: 1,
                value: cfg.heroNameSize || 38,
                disabled: busy,
                onChange: (event) => update('heroNameSize', Number(event.target.value)),
              }),
              h('span', { key: 'value', className: 'twb-sliderVal' }, `${cfg.heroNameSize || 38}px`),
            ]),
          ]),
        ]),
        h('div', { key: 'actions', className: 'twb-actions' }, [
          h('button', {
            key: 'save',
            type: 'button',
            className: 'twb-btn primary',
            disabled: busy,
            onClick: save,
          }, busy ? '保存中…' : '保存品牌'),
          h('button', {
            key: 'reset',
            type: 'button',
            className: 'twb-btn ghost',
            disabled: busy,
            onClick: reset,
          }, '恢复默认'),
        ]),
        h('div', { key: 'status', className: 'twb-status' },
          status.text ? h('span', { className: status.cls, role: status.cls === 's-err' ? 'alert' : 'status' }, status.text) : null),
      ])
    }

    function apply(ctx) {
      installStyles()
      if (typeof ctx.effect === 'function') ctx.effect(installStyles)

      // Register every slot synchronously. The DSH boot kernel mounts the React
      // application only after the complete client roster settles, so the first
      // frame already has these occupants.
      ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({
        name: 'sidebar.brand.mark',
        id: 'yesgo-brand',
      }, SidebarMark))

      ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({
        name: 'sidebar.brand.name',
        id: 'yesgo-brand',
      }, SidebarName))

      ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
        name: 'conversation.hero.brand.mark',
        id: 'yesgo-brand',
      }, HeroLine))

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'yesgo-brand',
        order: 13,
        label: () => '品牌配置',
      }, BrandSettings))

      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: 'yesgo-brand',
      }, BrandIcon))

      load()
    }

    return {
      inject: ['slots'],
      apply,
    }
  },
})
