import { useState } from 'react'
import { History, Save, Trash2, X } from 'lucide-react'
import { call, warn } from './api'
type Message = { role: string; content: string }
type Entry = { key: string; title: string; time: number }
export function Archives({
  id,
  agentId,
  messages,
  restore,
  busy,
}: {
  id: string
  agentId: string
  messages: Message[]
  restore: (m: Message[]) => void
  busy: boolean
}) {
  const [entries, set] = useState<Entry[]>(),
    [pending, wait] = useState(false)
  async function run(op: string, key?: string) {
    wait(true)
    try {
      const result = await call('archive', {
        op,
        key,
        id,
        agentId,
        messages: op === 'save' ? messages : undefined,
      })
      if (op === 'restore') {
        restore(result)
        set(undefined)
      } else if (op === 'save') warn('已加密保存本次对话')
      else set(result)
    } catch (e) {
      warn(e)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="row">
      <button
        disabled={busy || pending || !messages.length}
        title="仅保存问答正文，不保存附件和工具卡片"
        onClick={() => run('save')}
      >
        <Save />
        保存对话
      </button>
      <button disabled={busy || pending} onClick={() => run('list')}>
        <History />
        历史
      </button>
      {entries && (
        <div className="shade">
          <div className="modal">
            <header>
              <h2>对话历史</h2>
              <button onClick={() => set(undefined)}>
                <X />
              </button>
            </header>
            <small>
              仅显示当前主机、角色及模型的存档。恢复会替换本页对话，继续提问时会发送近期问答。
            </small>
            {!entries.length && (
              <p>暂无存档。点击「保存对话」将问答加密保存在本机。</p>
            )}
            {entries.map((e) => (
              <div key={e.key} className="row">
                <div className="grow" title={e.title}>
                  {e.title}
                  <br />
                  <small>{new Date(e.time).toLocaleString()}</small>
                </div>
                <button
                  className="outline"
                  disabled={pending}
                  onClick={() => run('restore', e.key)}
                >
                  恢复
                </button>
                <button disabled={pending} onClick={() => run('delete', e.key)}>
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
