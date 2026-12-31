import { useSyncExternalStore } from 'react'
import { CheckCircle2 } from 'lucide-react'
import './theme.css'

const labels = {
  deep: '深海',
  nord: 'Nord',
  warm: '暖白',
  system: '跟随系统',
} as const
type Choice = keyof typeof labels
const key = 'shuttle.ui.theme'
const media = window.matchMedia('(prefers-color-scheme: light)')
const stored = localStorage.getItem(key)
let choice: Choice =
  stored && Object.hasOwn(labels, stored) ? (stored as Choice) : 'deep'
const listeners = new Set<() => void>()
function resolve(value: Choice) {
  return value === 'system' ? (media.matches ? 'warm' : 'deep') : value
}
function sync() {
  document.documentElement.dataset.theme = resolve(choice)
  listeners.forEach((fn) => fn())
}
sync()
media.addEventListener('change', sync)
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useAppTheme() {
  return useSyncExternalStore(subscribe, () => resolve(choice))
}
export function AppThemePicker() {
  const selected = useSyncExternalStore(subscribe, () => choice)
  const system = useSyncExternalStore(subscribe, () => resolve('system'))
  return (
    <section className="settings themeSettings">
      <header>
        <h2>应用主题</h2>
        <small>当前 · {labels[resolve(selected)]}</small>
      </header>
      <div className="themeChoices" role="group" aria-label="应用主题">
        {(Object.keys(labels) as Choice[]).map((id) => (
          <button
            key={id}
            aria-pressed={selected === id}
            onClick={() => {
              localStorage.setItem(key, id)
              choice = id
              sync()
            }}
          >
            <span
              aria-hidden="true"
              className="themeSample"
              data-theme={id === 'system' ? system : id}
            >
              <i />
              <b />
            </span>
            {labels[id]}
            {selected === id && <CheckCircle2 />}
          </button>
        ))}
      </div>
      <p>
        切换后立即应用到所有工作区。跟随系统时，浅色使用暖白，深色使用深海。
      </p>
    </section>
  )
}
