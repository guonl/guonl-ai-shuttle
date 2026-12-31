import { useState } from 'react'
import { Plus, Trash2, ChevronDown, ChevronUp } from 'lucide-react'
import { Skill } from './api'
export function SkillEditor({
  items,
  update,
}: {
  items: Skill[]
  update: (s: Skill[]) => void
}) {
  const [index, pick] = useState(0)
  const current = items[index]
  function change(fields: Partial<Skill>) {
    update(items.map((s, i) => (i === index ? { ...s, ...fields } : s)))
  }
  function swap(i: number, j: number) {
    const steps = [...current.steps]
    ;[steps[i], steps[j]] = [steps[j], steps[i]]
    change({ steps })
  }
  return (
    <details className="skills">
      <summary>自定义技能与工作流 · {items.length}</summary>
      <p>单步技能可复用提示词。多步工作流共享本次对话，每步发送前都可编辑。</p>
      <div className="row">
        <select
          disabled={!items.length}
          value={index}
          onChange={(e) => pick(+e.target.value)}
        >
          {items.map((s, i) => (
            <option key={i} value={i}>
              {s.name || '未命名'}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="outline"
          disabled={items.length >= 20}
          onClick={() => {
            pick(items.length)
            update([...items, { name: '', steps: [''] }])
          }}
        >
          <Plus />
          添加技能
        </button>
      </div>
      {current && (
        <>
          <div className="row">
            <input
              maxLength={48}
              required
              placeholder="技能名称"
              value={current.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            <button
              title="移除技能"
              type="button"
              onClick={() => {
                update(items.filter((_, i) => i !== index))
                pick(0)
              }}
            >
              <Trash2 />
            </button>
          </div>
          {current.steps.map((step, i) => (
            <div key={i}>
              <header>
                <small>第 {i + 1} 步</small>
                <div className="row">
                  <button
                    type="button"
                    disabled={!i}
                    onClick={() => swap(i, i - 1)}
                  >
                    <ChevronUp />
                  </button>
                  <button
                    type="button"
                    disabled={i === current.steps.length - 1}
                    onClick={() => swap(i, i + 1)}
                  >
                    <ChevronDown />
                  </button>
                  <button
                    type="button"
                    disabled={current.steps.length === 1}
                    onClick={() =>
                      change({ steps: current.steps.filter((_, j) => j !== i) })
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              </header>
              <textarea
                rows={3}
                required
                maxLength={4000}
                value={step}
                placeholder="例如，分析已附加的日志，列出可验证的原因"
                onChange={(e) =>
                  change({
                    steps: current.steps.map((v, j) =>
                      i === j ? e.target.value : v,
                    ),
                  })
                }
              />
            </div>
          ))}
          <button
            className="outline"
            type="button"
            disabled={current.steps.length >= 8}
            onClick={() => change({ steps: [...current.steps, ''] })}
          >
            <Plus />
            追加步骤
          </button>
        </>
      )}
    </details>
  )
}
