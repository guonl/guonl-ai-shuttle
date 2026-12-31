import { useState, useRef, memo } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { Copy, X } from 'lucide-react'
import { call, warn, listen } from './api'
import './assistant.css'

export function copy(text: string) {
  return call('copy', { text })
    .then(() => warn('已复制'))
    .catch(warn)
}

export const Answer = memo(function Answer({ text }: { text: string }) {
  return (
    <div className="answer">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ children }) => <span>{children}</span>,
          table: ({ children }) => (
            <div className="gridScroll">
              <table>{children}</table>
            </div>
          ),
          pre: ({ children }) => (
            <div className="snippet">
              <button
                title="复制代码"
                onClick={(e) =>
                  copy(
                    e.currentTarget.nextElementSibling?.textContent?.replace(
                      /\n$/,
                      '',
                    ) ?? '',
                  )
                }
              >
                <Copy />
                复制
              </button>
              <pre>{children}</pre>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  )
})

export function useChatSize() {
  const [width, set] = useState(
    () => Number(localStorage.getItem('chatWidth')) || 400,
  )
  const drag = useRef<{ x: number; width: number }>()
  function resize(w: number, max: number) {
    const value = Math.max(280, Math.min(Math.round(w), max))
    set(value)
    localStorage.setItem('chatWidth', String(value))
  }
  return {
    style: { width, flexBasis: width },
    handle: (
      <div
        role="separator"
        aria-label="调整助手宽度"
        aria-orientation="vertical"
        tabIndex={0}
        title="拖动调整宽度，双击恢复默认"
        className="chatGrip"
        onDoubleClick={() => resize(400, 400)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {
            x: e.clientX,
            width: e.currentTarget.parentElement!.offsetWidth,
          }
        }}
        onLostPointerCapture={() => (drag.current = undefined)}
        onPointerMove={(e) => {
          if (drag.current)
            resize(
              drag.current.width + drag.current.x - e.clientX,
              e.currentTarget.closest('.workspace')!.clientWidth,
            )
        }}
        onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault()
            resize(
              e.currentTarget.parentElement!.offsetWidth +
                (e.key === 'ArrowLeft' ? 24 : -24),
              e.currentTarget.closest('.workspace')!.clientWidth,
            )
          }
        }}
      />
    ),
  }
}

type Run = { command: string; status: string; output?: string }
export function ExecutionLog({ id }: { id: string }) {
  const [runs, set] = useState<Run[]>([])
  listen(id, (e) => {
    if (e.type === 'execution')
      set((old) =>
        [e.data, ...(old[0]?.status === '执行中' ? old.slice(1) : old)].slice(
          0,
          24,
        ),
      )
  })
  if (!runs.length) return null
  return (
    <section className="runLog">
      <header>
        <b className="grow">AI 执行记录 · 独立 SSH 通道</b>
        <button title="收起执行记录" onClick={() => set([])}>
          <X />
        </button>
      </header>
      {runs.map((r, i) => (
        <details key={runs.length - i} open={i === 0 && !!r.output}>
          <summary>
            <small>{r.status}</small> <code>{r.command}</code>
          </summary>
          {r.output && <pre>{r.output}</pre>}
        </details>
      ))}
    </section>
  )
}
