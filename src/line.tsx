import { useState } from 'react'
import { call, warn } from './api'
import { History, Send, X } from 'lucide-react'
export function CommandLine({ id }: { id: string }) {
  const [value, edit] = useState(''),
    [history, set] = useState<string[]>([]),
    [saved, load] = useState<string[]>([]),
    [open, show] = useState(false),
    [cursor, move] = useState(0),
    [remember, keep] = useState(true)
  const q = value.trim().toLowerCase()
  const choices = [...new Set([...history, ...saved])]
    .filter((v) => v.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(b.toLowerCase().startsWith(q)) -
        Number(a.toLowerCase().startsWith(q)),
    )
    .slice(0, 10)
  function pick(text: string) {
    edit(text)
    show(false)
    move(0)
  }
  async function submit() {
    if (!value.trim() || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value))
      return warn('请使用单行命令')
    try {
      await call('input', { id, value: value + '\r' })
      if (remember && !value.startsWith(' '))
        set((old) => [value, ...old.filter((x) => x !== value)].slice(0, 100))
      pick('')
    } catch (e) {
      warn(e)
    }
  }
  return (
    <div
      className="line row"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false)
      }}
    >
      {open && (
        <div className="options">
          <header>
            <small>当前标签历史与常用命令 · ↑ ↓ 选择 · Tab 补全</small>
            <button onClick={() => set([])}>清空历史</button>
          </header>
          {!choices.length && <small>暂无匹配命令</small>}
          {choices.map((v, i) => (
            <div className="row" key={v}>
              <button
                className={'grow ' + (i === cursor ? 'active' : '')}
                title={v}
                onClick={() => pick(v)}
              >
                {v}
              </button>
              {history.includes(v) && (
                <button
                  title="移除历史"
                  onClick={() => set(history.filter((x) => x !== v))}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <button
        title="历史与补全"
        onClick={() => {
          show(!open)
          move(0)
          call('commands', { id, op: 'list' })
            .then((r) => load(r.map((i: { value: string }) => i.value)))
            .catch(warn)
        }}
      >
        <History />
      </button>
      <input
        placeholder="Shell 单行命令 · Enter 执行"
        value={value}
        maxLength={4096}
        onFocus={() =>
          call('commands', { id, op: 'list' })
            .then((r) => load(r.map((i: { value: string }) => i.value)))
            .catch(warn)
        }
        onChange={(e) => {
          edit(e.target.value)
          show(!!e.target.value)
          move(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') show(false)
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
          if (e.key === 'Tab' && open && choices[cursor]) {
            e.preventDefault()
            pick(choices[cursor])
          }
          if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
            e.preventDefault()
            show(true)
            move(
              open && choices.length
                ? (cursor + choices.length + (e.key === 'ArrowDown' ? 1 : -1)) %
                    choices.length
                : 0,
            )
          }
        }}
      />
      <label title="仅记录此输入栏提交的命令，前置空格跳过">
        <input
          type="checkbox"
          checked={remember}
          onChange={(e) => keep(e.target.checked)}
        />{' '}
        记录
      </label>
      <button title="执行命令" disabled={!value.trim()} onClick={submit}>
        <Send />
      </button>
    </div>
  )
}
