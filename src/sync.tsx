import { useState } from 'react'
import { call, warn } from './api'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
type Chunk = { kind: string; text: string }
type Plan = {
  key: string
  total: number
  existing: number
  skipped: number
  up: boolean
  items: { name: string; size: number; dir: boolean }[]
}
export function Sync({
  id,
  local,
  remote,
  name,
}: {
  id: string
  local?: string
  remote?: string
  name?: string
}) {
  const [diff, show] = useState<Chunk[]>(),
    [plan, set] = useState<Plan>(),
    [busy, wait] = useState(false),
    [open, toggle] = useState(false)
  const usable = !!local && !!remote && !busy
  async function run(op: string, side?: string) {
    wait(true)
    try {
      const result = await call(op, {
        id,
        local,
        remote,
        name,
        side,
        key: plan?.key,
      })
      if (op === 'compareText') show(result)
      if (op === 'preview') set(result)
      if (op === 'sync') {
        toggle(false)
        set(undefined)
      }
    } catch (e) {
      warn(e)
      set(undefined)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        className="outline"
        disabled={!usable || !name}
        onClick={() => run('compareText')}
        title="选择两侧同名的 UTF-8 文件"
      >
        内容差异
      </button>
      <button
        className="outline"
        disabled={!usable}
        onClick={() => toggle(true)}
      >
        同步目录
      </button>
      {diff && (
        <div className="shade">
          <section className="modal editor">
            <header>
              <h2>{name}</h2>
              <button onClick={() => show(undefined)}>
                <X />
              </button>
            </header>
            <div className="row">
              <span className="minus">− 本地</span>
              <span className="plus">＋ 远端</span>
              <small>按原始换行符比较</small>
            </div>
            <div className="diff">
              {!diff.length ? (
                <p>两个文件内容一致</p>
              ) : (
                diff.map((c, i) => (
                  <pre
                    className={
                      c.kind === 'add'
                        ? 'plus'
                        : c.kind === 'remove'
                          ? 'minus'
                          : ''
                    }
                    key={i}
                  >
                    {c.text
                      .split(/(?<=\n)/)
                      .map(
                        (l) =>
                          (c.kind === 'add'
                            ? '+ '
                            : c.kind === 'remove'
                              ? '- '
                              : '  ') + l.replace(/\r/g, '␍'),
                      )
                      .join('')}
                  </pre>
                ))
              )}
            </div>
          </section>
        </div>
      )}
      {open && (
        <div className="shade">
          <section className="modal sync">
            <header>
              <h2>增量同步</h2>
              <button
                disabled={busy}
                onClick={() => {
                  toggle(false)
                  set(undefined)
                }}
              >
                <X />
              </button>
            </header>
            <small>
              按当前目录列表递归补齐缺失项，包括隐藏文件。搜索过滤和勾选不限制范围。同名文件跳过。
            </small>
            <div className="row">
              <button
                disabled={!usable}
                className="outline"
                onClick={() => run('preview', 'local')}
              >
                本地 <ArrowRight /> 远端
              </button>
              <button
                disabled={!usable}
                className="outline"
                onClick={() => run('preview', 'remote')}
              >
                本地 <ArrowLeft /> 远端
              </button>
            </div>
            {busy ? (
              <p>正在检查目录…</p>
            ) : (
              plan && (
                <>
                  <b>
                    {plan.up ? '上传' : '下载'} {plan.items.length} 项 ·{' '}
                    {plan.total.toLocaleString()} 字节
                  </b>
                  <small>
                    已有文件 {plan.existing} · 其他跳过 {plan.skipped}
                  </small>
                  <div className="diff">
                    {plan.items.map((i) => (
                      <div key={i.name} className="row">
                        <span className="grow" title={i.name}>
                          {i.name}
                        </span>
                        <small>{i.dir ? '目录' : i.size + ' B'}</small>
                      </div>
                    ))}
                  </div>
                  <button
                    className="primary"
                    disabled={!plan.items.length}
                    onClick={() => run('sync')}
                  >
                    核对同步目标
                  </button>
                </>
              )
            )}
          </section>
        </div>
      )}
    </>
  )
}
