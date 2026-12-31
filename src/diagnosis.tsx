import { useState } from 'react'
import { call, warn } from './api'
export type Step = { key: string; command: string }
export function Diagnosis({
  id,
  agentId,
  steps,
  checking,
  check,
  busy,
  send,
}: {
  id: string
  agentId: string
  steps: Step[]
  checking: boolean
  check: (b: boolean) => void
  busy: boolean
  send: (content: string) => void
}) {
  const [results, set] = useState<Record<string, string>>({})
  const collected = steps
    .filter((s) => results[s.key]?.trim())
    .map((s) => s.command + '\n' + results[s.key])
    .join('\n\n')
  const bytes = new TextEncoder().encode(JSON.stringify(collected)).length
  async function inspect(step: Step) {
    check(true)
    try {
      const result = await call('diagnose', { id, agentId, key: step.key })
      if (result)
        set((prev) => ({
          ...prev,
          [step.key]: result.slice(step.command.length + 1) || '（无输出）',
        }))
    } catch (e) {
      warn(e)
    } finally {
      check(false)
    }
  }
  return (
    <article className="diagnosis">
      <b>诊断计划 · {steps.length} 项</b>
      <p>逐项确认后运行。可直接编辑或清空结果，只有点击下方按钮才发送。</p>
      {steps.map((step, i) => (
        <div key={step.key}>
          <header>
            <code>
              {i + 1}. {step.command}
            </code>
            <button disabled={checking || busy} onClick={() => inspect(step)}>
              {results[step.key] ? '重查' : '核对并运行'}
            </button>
          </header>
          {results[step.key] != null && (
            <textarea
              aria-label={step.command + ' 结果'}
              rows={4}
              value={results[step.key]}
              onChange={(e) => set({ ...results, [step.key]: e.target.value })}
            />
          )}
        </div>
      ))}
      {collected && (
        <>
          <small>{bytes} / 16384 字节 · 超限请删减</small>
          <button
            className="outline"
            disabled={checking || busy || bytes > 16384}
            onClick={() => send(collected)}
          >
            发送以上结果并继续分析
          </button>
        </>
      )}
    </article>
  )
}
