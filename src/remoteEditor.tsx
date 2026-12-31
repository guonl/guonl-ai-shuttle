import { useAppTheme } from './theme'
import { useEffect, useRef, useState } from 'react'
import { basicSetup, EditorView } from 'codemirror'
import { Compartment, EditorState, Extension } from '@codemirror/state'
import { StreamLanguage } from '@codemirror/language'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { oneDark } from '@codemirror/theme-one-dark'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import { markdown } from '@codemirror/lang-markdown'
import { sql } from '@codemirror/lang-sql'
import { yaml } from '@codemirror/lang-yaml'
const modes: Record<string, Extension> = {
  text: [],
  json: json(),
  yaml: yaml(),
  sql: sql(),
  py: python(),
  sh: StreamLanguage.define(shell),
  js: javascript({ jsx: true }),
  ts: javascript({ typescript: true, jsx: true }),
  md: markdown(),
}
const aliases: Record<string, string> = {
  yml: 'yaml',
  bash: 'sh',
  zsh: 'sh',
  bashrc: 'sh',
  tsx: 'ts',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  markdown: 'md',
}
export default function RemoteEditor({
  file,
  text,
  saving,
  save,
  close,
}: {
  file: string
  text: string
  saving: boolean
  save: (value: string) => void
  close: () => void
}) {
  const ext = file.split('.').at(-1)!.toLowerCase()
  const initial = Object.hasOwn(aliases, ext)
    ? aliases[ext]
    : Object.hasOwn(modes, ext)
      ? ext
      : 'text'
  const el = useRef<HTMLDivElement>(null),
    view = useRef<EditorView>()
  const app = useAppTheme()
  const [palette] = useState(() => new Compartment())
  const [language] = useState(() => new Compartment()),
    [lock] = useState(() => new Compartment()),
    [dirty, mark] = useState(false)
  useEffect(() => {
    const editor = (view.current = new EditorView({
      parent: el.current!,
      doc: text,
      extensions: [
        basicSetup,
        palette.of([]),
        EditorView.theme({
          '&': { backgroundColor: 'var(--canvas)', color: 'var(--ink)' },
          '.cm-gutters,.cm-panels': {
            backgroundColor: 'var(--panel)',
            color: 'var(--secondary)',
            borderColor: 'var(--stroke)',
          },
          '.cm-activeLine,.cm-activeLineGutter': {
            backgroundColor: 'var(--raised)',
          },
        }),
        language.of(modes[initial]),
        lock.of([]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) mark(u.state.doc.toString() !== text)
        }),
      ],
    }))
    editor.focus()
    return () => editor.destroy()
  }, [])
  useEffect(
    () =>
      view.current?.dispatch({
        effects: lock.reconfigure(EditorState.readOnly.of(saving)),
      }),
    [saving],
  )
  useEffect(() => {
    view.current?.dispatch({
      effects: palette.reconfigure(app === 'warm' ? [] : oneDark),
    })
  }, [app, palette])
  function submit() {
    if (!saving && dirty) save(view.current!.state.doc.toString())
  }
  return (
    <div className="shade">
      <div
        className="modal editor"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            submit()
          }
        }}
      >
        <header>
          <h2>编辑远程文件{dirty ? ' · 已修改' : ''}</h2>
          <select
            aria-label="语法高亮"
            defaultValue={initial}
            onChange={(e) =>
              view.current?.dispatch({
                effects: language.reconfigure(modes[e.target.value]),
              })
            }
          >
            {Object.keys(modes).map((k) => (
              <option key={k} value={k}>
                {k.toUpperCase()}
              </option>
            ))}
          </select>
        </header>
        <small>{file}</small>
        <div className="codebox" ref={el} />
        <footer>
          <small className="grow">
            UTF-8 · 512 KiB · Ctrl / ⌘ + F 查找替换 · Ctrl / ⌘ + S 保存并备份
          </small>
          <button
            disabled={saving}
            onClick={() => {
              if (!dirty || window.confirm('放弃未保存的修改？')) close()
            }}
          >
            关闭
          </button>
          <button
            className="primary"
            disabled={saving || !dirty}
            onClick={submit}
          >
            {saving ? '正在保存…' : '保存'}
          </button>
        </footer>
      </div>
    </div>
  )
}
