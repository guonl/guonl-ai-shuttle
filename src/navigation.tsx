import { useEffect, useState } from 'react'
const pages = [
  ['hosts', '主机'],
  ['terminal', '终端'],
  ['sftp', 'SFTP'],
  ['ops', '运维'],
  ['settings', '设置'],
]
const defaults = ['1', '2', '3', '4', '5']
const storage = 'shuttle.shortcuts'
function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(storage) || 'null')
    if (
      Array.isArray(v) &&
      v.length === pages.length &&
      v.every((k) => typeof k === 'string' && /^[1-9]?$/.test(k))
    )
      return v
  } catch {}
  return defaults
}
export function useNavigation(go: (key: string) => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        !(e.ctrlKey || e.metaKey) ||
        !e.shiftKey ||
        e.altKey ||
        e.isComposing ||
        !/^Digit[1-9]$/.test(e.code) ||
        (document.querySelector('.shade:not([hidden])') &&
          Array.from(document.querySelectorAll<HTMLElement>('.shade')).some(
            (n) => n.offsetWidth,
          ))
      )
        return
      const index = load().indexOf(e.code.slice(-1))
      if (index < 0) return
      e.preventDefault()
      e.stopPropagation()
      go(pages[index][0])
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [go])
}
export function Navigation() {
  const [keys, set] = useState(load)
  function save(next: string[]) {
    localStorage.setItem(storage, JSON.stringify(next))
    set(next)
  }
  return (
    <div className="settings">
      <header>
        <h2>工作区快捷键</h2>
        <button onClick={() => save(defaults)}>恢复默认</button>
      </header>
      <p>按 Ctrl / ⌘ + Shift + 数字切换。已使用的按键会与当前项交换。</p>
      <div className="keygrid">
        {pages.map(([key, name], i) => (
          <label key={key}>
            {name}
            <select
              value={keys[i]}
              onChange={(e) => {
                const next = [...keys],
                  v = e.target.value,
                  occupied = next.indexOf(v)
                if (v && occupied >= 0) next[occupied] = next[i]
                next[i] = v
                save(next)
              }}
            >
              <option value="">关闭</option>
              {defaults.concat(['6', '7', '8', '9']).map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  )
}
