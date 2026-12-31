import { useState, useEffect, useRef } from 'react'
import { Search } from 'lucide-react'
import { call, Tab, warn } from './api'
export type Action = { name: string; group: string; run: () => void }
export function Quick({
  items,
  close,
}: {
  items: Action[]
  close: () => void
}) {
  const [query, set] = useState(''),
    [index, pick] = useState(0)
  const rows = items.filter((a) =>
    (a.group + ' ' + a.name).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  const run = (a?: Action) => {
    if (a) {
      close()
      a.run()
    }
  }
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        role="dialog"
        aria-label="命令面板"
        className="modal quick"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') close()
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault()
            run(rows[index])
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            pick(
              (index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) %
                (rows.length || 1),
            )
          }
        }}
      >
        <div className="row">
          <Search />
          <input
            autoFocus
            placeholder="搜索操作、会话、主机…"
            value={query}
            onChange={(e) => {
              set(e.target.value)
              pick(0)
            }}
          />
          <button onClick={close}>Esc</button>
        </div>
        <div ref={list} className="quicklist">
          {rows.map((a, i) => (
            <button
              key={i}
              className={i === index ? 'active' : ''}
              onClick={() => run(a)}
            >
              <span className="grow">{a.name}</span>
              <small>{a.group}</small>
            </button>
          ))}
          {!rows.length && <p>没有匹配的操作</p>}
        </div>
        <small>↑ ↓ 选择　Enter 打开　Esc 关闭</small>
      </div>
    </div>
  )
}
export function Broadcast({ tabs, close }: { tabs: Tab[]; close: () => void }) {
  const [ids, pick] = useState<string[]>([]),
    [text, set] = useState(''),
    [busy, wait] = useState(false)
  const live = tabs.filter((t) => t.kind === 'terminal' && !t.closed)
  const selected = ids.filter((id) => live.some((t) => t.id === id))
  async function send(enter: boolean) {
    wait(true)
    try {
      if (await call('broadcast', { ids: selected, text, enter })) {
        close()
        warn('已写入 ' + selected.length + ' 个终端')
      }
    } catch (e) {
      warn(e)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="shade">
      <div
        className="modal quick"
        onKeyDown={(e) => {
          if (!busy && e.key === 'Escape') close()
        }}
      >
        <header>
          <h2>同步输入 · {selected.length} 个终端</h2>
          <button disabled={busy} onClick={close}>
            关闭
          </button>
        </header>
        <small>
          仅广播下方的单行文本。请先核对各会话的输入位置，勿发送敏感信息。
        </small>
        {live.length < 2 && <p>请先打开至少两个 SSH 终端。</p>}
        {live.map((t) => (
          <label key={t.id} className="check">
            <input
              type="checkbox"
              disabled={busy}
              checked={selected.includes(t.id)}
              onChange={(e) =>
                pick(
                  e.target.checked
                    ? [...selected, t.id]
                    : selected.filter((id) => id !== t.id),
                )
              }
            />
            {t.host.name} · {t.host.user}@{t.host.address}:{t.host.port} ·{' '}
            {t.id.slice(0, 6)}
          </label>
        ))}
        <input
          disabled={busy}
          value={text}
          autoFocus
          maxLength={2048}
          placeholder="输入广播内容"
          onChange={(e) => set(e.target.value)}
        />
        <footer>
          {[false, true].map((enter) => (
            <button
              key={String(enter)}
              disabled={
                busy ||
                selected.length < 2 ||
                selected.length > 20 ||
                !text.trim()
              }
              className={enter ? 'outline' : 'primary'}
              onClick={() => send(enter)}
            >
              {enter ? '发送并回车' : '仅同步填入'}
            </button>
          ))}
        </footer>
      </div>
    </div>
  )
}
