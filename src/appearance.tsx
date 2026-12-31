import { useAppTheme } from './theme'
import { useSyncExternalStore, useState } from 'react'
const themes = {
  深海: { background: '#0c1017', foreground: '#d5e0eb', cursor: '#58e0bd' },
  Nord: {
    background: '#2e3440',
    foreground: '#eceff4',
    cursor: '#88c0d0',
    blue: '#81a1c1',
    green: '#a3be8c',
  },
  暖白: {
    background: '#faf8f2',
    foreground: '#29343c',
    cursor: '#12655c',
    cursorAccent: '#faf8f2',
    selectionBackground: '#b9ddd3',
    green: '#056449',
    yellow: '#8c5906',
    cyan: '#026e80',
    white: '#565e66',
    brightWhite: '#303640',
  },
}
const defaults = {
  palette: '跟随应用' as keyof typeof themes | '自定义' | '跟随应用',
  custom: {
    ...themes.深海,
    red: '#ff7b83',
    green: '#63e0c1',
    blue: '#88afff',
    yellow: '#f4ce74',
  },
  cursorStyle: 'block' as 'block' | 'bar' | 'underline',
  blink: true,
  line: 1.24,
  font: 'Menlo',
  size: 14,
  find: 'F',
  zoom: true,
}
const key = 'shuttle.terminal.v1'
let prefs = defaults
try {
  // The old default was deep. Preserve explicit palettes and existing custom colors.
  const { independentPalette, ...saved } = JSON.parse(
    localStorage.getItem(key) || '{}',
  )
  prefs = { ...defaults, ...saved }
  if (!independentPalette && prefs.palette === '深海')
    prefs.palette = '跟随应用'
} catch {}
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function update(patch: Partial<typeof prefs>) {
  prefs = { ...prefs, ...patch }
  prefs.size = Math.max(10, Math.min(28, prefs.size))
  localStorage.setItem(
    key,
    JSON.stringify({ ...prefs, independentPalette: true }),
  )
  listeners.forEach((fn) => fn())
}
export function useTerminalPrefs() {
  const value = useSyncExternalStore(subscribe, () => prefs)
  const app = useAppTheme()
  const resolved =
    value.palette === '跟随应用'
      ? ({ deep: '深海', warm: '暖白', nord: 'Nord' } as const)[app]
      : value.palette
  return {
    ...value,
    theme: resolved === '自定义' ? value.custom : themes[resolved],
  }
}
export function shortcut(event: KeyboardEvent, find: () => void) {
  if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey)
    return true
  if (event.code === 'Key' + prefs.find) {
    if (event.type === 'keydown') find()
    return false
  }
  if (prefs.zoom && ['Equal', 'Minus', 'Digit0'].includes(event.code)) {
    if (event.type === 'keydown')
      update({
        size:
          event.code === 'Digit0'
            ? 14
            : prefs.size + (event.code === 'Equal' ? 1 : -1),
      })
    return false
  }
  return true
}
export function Appearance() {
  const p = useTerminalPrefs()
  type Profile = { name: string; style: Omit<typeof defaults, 'zoom' | 'find'> }
  const [name, rename] = useState('')
  const [profiles, set] = useState<Profile[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('shuttle.appearance') || '[]')
    } catch {
      return []
    }
  })
  function save(list: Profile[]) {
    localStorage.setItem('shuttle.appearance', JSON.stringify(list))
    set(list)
  }
  function store() {
    const { zoom, find, ...style } = prefs
    save([...profiles, { name: name.trim(), style }])
    rename('')
  }
  return (
    <div className="settings">
      <header>
        <h2>终端外观与快捷键</h2>
        <button onClick={() => update(defaults)}>恢复默认</button>
      </header>
      <small style={{ display: 'block', margin: '12px 0' }}>
        终端配色 ·{' '}
        {p.palette === '跟随应用'
          ? '与应用主题同步'
          : '已独立设置，切换应用主题时保持不变'}
      </small>
      <div className="row">
        <select
          aria-label="终端配色"
          value={p.palette}
          onChange={(e) =>
            update({ palette: e.target.value as typeof p.palette })
          }
        >
          <option>跟随应用</option>
          {Object.keys(themes)
            .concat('自定义')
            .map((t) => (
              <option key={t}>{t}</option>
            ))}
        </select>
        <input
          list="families"
          aria-label="字体"
          placeholder="本机等宽字体"
          maxLength={80}
          value={p.font}
          onChange={(e) => update({ font: e.target.value })}
          onBlur={() => {
            if (!p.font.trim()) update({ font: defaults.font })
          }}
        />
        <datalist id="families">
          {[
            'Menlo',
            'Consolas',
            'Monaco',
            'Courier New',
            'JetBrains Mono',
            'monospace',
          ].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </datalist>
        <button onClick={() => update({ size: p.size - 1 })}>−</button>
        {p.size}px
        <button onClick={() => update({ size: p.size + 1 })}>＋</button>
      </div>
      <div className="row pref">
        <label>
          光标
          <select
            value={p.cursorStyle}
            onChange={(e) =>
              update({ cursorStyle: e.target.value as typeof p.cursorStyle })
            }
          >
            <option value="block">方块</option>
            <option value="bar">竖线</option>
            <option value="underline">下划线</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={p.blink}
            onChange={(e) => update({ blink: e.target.checked })}
          />
          闪烁
        </label>
        <label>
          行高 {p.line.toFixed(2)}
          <input
            type="range"
            min={1}
            max={1.6}
            step={0.02}
            value={p.line}
            onChange={(e) => update({ line: +e.target.value })}
          />
        </label>
      </div>
      {p.palette === '自定义' && (
        <div className="row colors">
          {(Object.keys(p.custom) as (keyof typeof p.custom)[]).map((k, i) => (
            <label key={k}>
              {['背景', '文字', '光标', '红', '绿', '蓝', '黄'][i]}
              <input
                type="color"
                value={p.custom[k]}
                onChange={(e) =>
                  update({ custom: { ...p.custom, [k]: e.target.value } })
                }
              />
            </label>
          ))}
        </div>
      )}
      <pre
        className="card"
        style={{
          background: p.theme.background,
          color: p.theme.foreground,
          fontFamily: p.font + ', monospace',
          fontSize: p.size,
          lineHeight: p.line,
        }}
      >
        user@shuttle ~ ${' '}
        <span style={{ color: p.theme.cursor }}>
          {p.cursorStyle === 'block'
            ? '█'
            : p.cursorStyle === 'bar'
              ? '▏'
              : '▁'}
        </span>
      </pre>
      <div className="row">
        <input
          value={name}
          maxLength={32}
          placeholder="给当前外观方案命名"
          onChange={(e) => rename(e.target.value)}
        />
        <button
          className="outline"
          disabled={
            !name.trim() || profiles.some((x) => x.name === name.trim())
          }
          onClick={store}
        >
          保存外观方案
        </button>
      </div>
      {profiles.map((x) => (
        <div className="row" key={x.name}>
          <span className="grow">{x.name}</span>
          <small>
            {x.style.palette} · {x.style.font} · {x.style.size}px
          </small>
          <button onClick={() => update(x.style)}>应用</button>
          <button
            onClick={() => {
              if (window.confirm('删除外观方案「' + x.name + '」？'))
                save(profiles.filter((item) => item !== x))
            }}
          >
            删除
          </button>
        </div>
      ))}

      <div className="row">
        <label className="check">
          <input
            type="checkbox"
            checked={p.zoom}
            onChange={(e) => update({ zoom: e.target.checked })}
          />
          Ctrl / ⌘ + Shift + 加减号调整字号，0 重置
        </label>
        <select
          style={{ width: 200 }}
          value={p.find}
          onChange={(e) => update({ find: e.target.value })}
        >
          {['F', 'K', 'G'].map((k) => (
            <option key={k} value={k}>
              查找 · Ctrl / ⌘ + Shift + {k}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
