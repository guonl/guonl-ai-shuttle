import { useState } from 'react'
import { Bookmark, Pencil, Trash2, X, Plus } from 'lucide-react'
import { call, warn } from './api'

type Item = { id: string; name: string; value: string }
export function Commands({
  id,
  insert,
}: {
  id: string
  insert: (text: string) => void
}) {
  const [items, set] = useState<Item[]>([]),
    [open, show] = useState(false),
    [edit, change] = useState<Item>(),
    [q, search] = useState('')
  async function run(op: string, item?: Item) {
    try {
      set(await call('commands', { id, op, item }))
      show(true)
      change(undefined)
    } catch (e) {
      warn(e)
    }
  }
  return (
    <>
      <button title="常用命令" onClick={() => run('list')}>
        <Bookmark />
        常用命令
      </button>
      {open && (
        <div className="shade">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault()
              if (edit) run('save', edit)
            }}
          >
            <header>
              <h2>常用命令</h2>
              <button type="button" onClick={() => show(false)}>
                <X />
              </button>
            </header>
            {edit ? (
              <>
                <label>
                  名称
                  <input
                    autoFocus
                    required
                    maxLength={64}
                    value={edit.name}
                    onChange={(e) => change({ ...edit, name: e.target.value })}
                  />
                </label>
                <label>
                  单行命令
                  <input
                    required
                    maxLength={4096}
                    value={edit.value}
                    onChange={(e) => change({ ...edit, value: e.target.value })}
                  />
                </label>
                <small>
                  仅保存到这台主机的本地命令库。请勿包含密码或令牌。
                </small>
                <footer>
                  <button type="button" onClick={() => change(undefined)}>
                    返回
                  </button>
                  <button className="primary">保存</button>
                </footer>
              </>
            ) : (
              <>
                <div className="row">
                  <input
                    value={q}
                    onChange={(e) => search(e.target.value)}
                    placeholder="搜索名称或命令"
                  />
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      search('')
                      change({ id: '', name: '', value: '' })
                    }}
                  >
                    <Plus />
                    新增
                  </button>
                </div>
                {items
                  .filter((i) =>
                    (i.name + ' ' + i.value)
                      .toLowerCase()
                      .includes(q.toLowerCase()),
                  )
                  .map((i) => (
                    <div className="row" key={i.id}>
                      <div className="grow">
                        <b>{i.name}</b>
                        <pre className="snippet">{i.value}</pre>
                      </div>
                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          show(false)
                          insert(i.value)
                        }}
                      >
                        填入
                      </button>
                      <button type="button" onClick={() => change(i)}>
                        <Pencil />
                      </button>
                      <button type="button" onClick={() => run('delete', i)}>
                        <Trash2 />
                      </button>
                    </div>
                  ))}
                <small>
                  填入当前终端，不附加回车。请在 Shell 提示符下使用。
                </small>
              </>
            )}
          </form>
        </div>
      )}
    </>
  )
}
