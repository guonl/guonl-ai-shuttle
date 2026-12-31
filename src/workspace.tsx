import { Answer, ExecutionLog, copy, useChatSize } from './assistant'
import { Recorder } from './library'
import { lazy, Suspense } from 'react'
const RemoteEditor = lazy(() => import('./remoteEditor'))
import { Sync } from './sync'
import { Diagnosis, Step } from './diagnosis'
import { CommandLine } from './line'
import { shortcut, useTerminalPrefs } from './appearance'
import { Archives } from './history'
import { Commands } from './commands'
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import '@xterm/xterm/css/xterm.css'
import {
  HardDrive,
  Server,
  ArrowLeftRight,
  ArrowUp,
  ArrowDown,
  Folder,
  FolderOpen,
  File,
  FolderPlus,
  FilePenLine,
  Pencil,
  Trash2,
  RefreshCw,
  X,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Send,
  Square,
  Copy,
  Paperclip,
  Search,
} from 'lucide-react'
import { call, Data, Tab, listen, warn, Skill } from './api'
type Side = 'local' | 'remote'
type View = {
  token: string
  base: string
  parent: string
  files: { name: string; dir: boolean; size?: number }[]
}
type Job = {
  id: string
  name: string
  status: string
  resumable?: boolean
  bytes?: number
  total?: number
  up: boolean
}
type Selection = { names: string[]; side: Side; local: string; remote: string }
const empty: Selection = { names: [], side: 'local', local: '', remote: '' }
const size = (n?: number) =>
  n == null
    ? ''
    : n < 1024
      ? n + ' B'
      : n < 1048576
        ? (n / 1024).toFixed(1) + ' KB'
        : (n / 1048576).toFixed(1) + ' MB'
function Shell({
  tab,
  active,
  attach,
}: {
  tab: Tab
  active: boolean
  attach: (s: string) => void
}) {
  const el = useRef<HTMLDivElement>(null),
    term = useRef<Terminal>(),
    fit = useRef<FitAddon>(),
    search = useRef<SearchAddon>()
  const prefs = useTerminalPrefs(),
    finder = useRef<HTMLInputElement>(null)
  const [query, set] = useState('')
  const id = tab.id
  listen(id, (e) => {
    if (e.type === 'output')
      term.current?.write(e.data, () =>
        call('ack', { id, bytes: e.data.length }).catch(() => {}),
      )
  })
  useEffect(() => {
    const t = (term.current = new Terminal({
      fontFamily: 'Menlo, Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.24,
      cursorBlink: true,
      scrollback: 5000,
      theme: prefs.theme,
    }))
    t.loadAddon((fit.current = new FitAddon()))
    t.loadAddon((search.current = new SearchAddon()))
    t.open(el.current!)
    t.attachCustomKeyEventHandler((e) =>
      shortcut(e, () => finder.current?.focus()),
    )
    t.onData((value) => call('input', { id, value }).catch(() => {}))
    t.onResize(({ cols, rows }) =>
      call('resize', { id, cols, rows }).catch(() => {}),
    )
    const ob = new ResizeObserver(() => {
      if (el.current?.offsetWidth) fit.current?.fit()
    })
    ob.observe(el.current!)
    call('ack', { id, bytes: 0 }).catch(warn)
    return () => {
      ob.disconnect()
      t.dispose()
    }
  }, [])
  useEffect(() => {
    if (active) {
      fit.current?.fit()
      term.current?.focus()
    }
  }, [active])
  useEffect(() => {
    const t = term.current
    if (!t) return
    t.options.cursorBlink = prefs.blink
    t.options.cursorStyle = prefs.cursorStyle
    t.options.lineHeight = prefs.line
    t.options.theme = prefs.theme
    t.options.fontSize = prefs.size
    t.options.fontFamily = (prefs.font.trim() || 'monospace') + ', monospace'
    if (active) fit.current?.fit()
  }, [
    prefs.theme,
    prefs.blink,
    prefs.cursorStyle,
    prefs.line,
    prefs.size,
    prefs.font,
    active,
  ])
  return (
    <div className="shell">
      <div className="tools">
        <Search />
        <input
          ref={finder}
          value={query}
          placeholder="搜索终端 · Enter"
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') search.current?.findNext(query)
          }}
        />
        <button
          title="上一个匹配"
          onClick={() => search.current?.findPrevious(query)}
        >
          <ArrowUp />
        </button>
        <button
          title="下一个匹配"
          onClick={() => search.current?.findNext(query)}
        >
          <ArrowDown />
        </button>
        <Commands
          id={id}
          insert={(text) => {
            term.current?.paste(text)
            term.current?.focus()
          }}
        />
        {tab.host.ai && (
          <button
            onClick={() => {
              const text = term.current?.getSelection()
              if (text) attach(text)
              else warn('请先选中终端输出')
            }}
          >
            <Paperclip />
            附加选区
          </button>
        )}
      </div>
      <div
        className="term"
        style={{ background: prefs.theme.background }}
        ref={el}
      />
      <ExecutionLog id={id} />
      <CommandLine id={id} />
    </div>
  )
}

function Files({ tab, attach }: { tab: Tab; attach: (s: Selection) => void }) {
  const id = tab.id
  const [views, setViews] = useState<Partial<Record<Side, View>>>({}),
    [sel, select] = useState(empty),
    [jobs, setJobs] = useState<Job[]>([]),
    [op, setOp] = useState('')
  const [editor, edit] = useState<{
      key: string
      file: string
      text: string
    }>(),
    [saving, save] = useState(false)
  async function saveEditor(text: string) {
    save(true)
    try {
      const backup = await call('saveText', { id, key: editor?.key, text })
      if (backup) {
        warn('保存成功，原文件备份在 ' + backup)
        edit(undefined)
        refresh()
      }
    } catch (e) {
      warn(e)
    } finally {
      save(false)
    }
  }
  const [query, search] = useState(''),
    [compare, toggleCompare] = useState(false),
    [drag, hover] = useState(false)
  const paired = !!views.local && !!views.remote
  const maps = {
    local: new Map(views.local?.files.map((f) => [f.name, f])),
    remote: new Map(views.remote?.files.map((f) => [f.name, f])),
  }
  async function drop(e: React.DragEvent) {
    e.preventDefault()
    hover(false)
    if (!views.remote || scanning) return
    scan(true)
    try {
      const files = Array.from(e.dataTransfer.files)
      if (files.length) await window.shuttle.drop(id, views.remote.token, files)
      else if (
        e.dataTransfer.types.includes('application/x-shuttle') &&
        views.local
      ) {
        const data = JSON.parse(e.dataTransfer.getData('application/x-shuttle'))
        if (data.token !== views.local.token) throw Error('本地目录已改变')
        await call('transfer', {
          id,
          side: 'local',
          names: data.names,
          local: views.local.token,
          remote: views.remote.token,
        })
      }
    } catch (e) {
      warn(e)
    } finally {
      scan(false)
    }
  }
  const [scanning, scan] = useState(false)
  async function submit() {
    scan(true)
    try {
      await call('transfer', { id, ...sel })
    } catch (e) {
      warn(e)
    } finally {
      scan(false)
    }
  }
  const seq = useRef({ local: 0, remote: 0 })
  async function load(side: Side, dir?: string, action = 'list', extra = {}) {
    const version = ++seq.current[side]
    try {
      const view = await call(action, { id, side, dir, ...extra })
      if (view && version === seq.current[side]) {
        setViews((v) => ({ ...v, [side]: view }))
        select(empty)
      }
    } catch (e) {
      warn(e)
    }
  }
  const refresh = () => {
    for (const side of ['remote', 'local'] as const)
      if (views[side]) load(side, views[side]?.base)
  }
  listen(id, (e) => {
    if (e.type === 'job')
      setJobs((old) => [e.data, ...old.filter((j) => j.id !== e.data.id)])
    if (e.type === 'refresh') refresh()
  })
  useEffect(() => {
    load('remote')
  }, [])
  const selected = views.remote?.files.find((f) => f.name === sel.names[0])
  const one = sel.side === 'remote' && sel.names.length === 1
  const transfer = !!(sel.local && sel.remote && sel.names.length)
  function change(op: string, next = '') {
    load('remote', '', 'change', {
      op,
      name: op === 'mkdir' ? next : sel.names[0],
      next,
      token: views.remote?.token,
    })
    setOp('')
  }
  return (
    <div className="files">
      <div className="tools">
        <button onClick={() => setOp('mkdir')} disabled={!views.remote}>
          <FolderPlus />
          远端新建
        </button>
        <button
          disabled={!one || !selected || selected.dir}
          title="编辑远程 UTF-8 文本"
          onClick={() =>
            call('readText', {
              id,
              token: views.remote?.token,
              name: selected?.name,
            })
              .then(edit)
              .catch(warn)
          }
        >
          <FilePenLine />
          编辑
        </button>
        <button title="重命名" disabled={!one} onClick={() => setOp('rename')}>
          <Pencil />
        </button>
        <button
          title="删除远程条目"
          disabled={!one}
          onClick={() => change('remove')}
        >
          <Trash2 />
        </button>
        <span className="grow" />
        {tab.host.ai && (
          <button disabled={!transfer} onClick={() => attach(sel)}>
            <Sparkles />
            筛选
          </button>
        )}
        <button
          className="primary"
          disabled={!transfer || scanning}
          onClick={submit}
        >
          {scanning ? (
            '正在统计…'
          ) : sel.side === 'local' ? (
            <>
              上传
              <ArrowRight />
            </>
          ) : (
            <>
              <ArrowLeft />
              下载
            </>
          )}
          {sel.names.length || ''}
        </button>
      </div>
      {editor && (
        <Suspense fallback={<div className="shade">加载编辑器…</div>}>
          <RemoteEditor
            file={editor.file}
            text={editor.text}
            saving={saving}
            save={saveEditor}
            close={() => edit(undefined)}
          />
        </Suspense>
      )}
      <div className="tools compare">
        <Search />
        <input
          value={query}
          onChange={(e) => {
            search(e.target.value)
            select(empty)
          }}
          placeholder="搜索两侧当前目录"
        />
        <button
          disabled={!paired}
          className={compare ? 'active' : ''}
          onClick={() => toggleCompare(!compare)}
        >
          {compare ? '退出比较' : '比较目录'}
        </button>
        <Sync
          id={id}
          local={views.local?.token}
          remote={views.remote?.token}
          name={
            sel.names.length === 1 &&
            maps.local.get(sel.names[0])?.dir === false &&
            maps.remote.get(sel.names[0])?.dir === false
              ? sel.names[0]
              : undefined
          }
        />
        <small>
          {compare ? '按名称、类型、大小比较当前层' : '拖入远程栏上传'}
        </small>
      </div>
      <div className="panes">
        {(['local', 'remote'] as const).map((side) => {
          const local = side === 'local',
            v = views[side]
          const enter = (name: string) =>
            load(side, v!.base.replace(/[\\/]$/, '') + '/' + name)
          const matches =
            v?.files.filter((f) =>
              f.name.toLowerCase().includes(query.toLowerCase()),
            ) || []
          return (
            <div
              className={'pane ' + (!local && drag ? 'drop' : '')}
              key={side}
              onDragOver={
                local
                  ? undefined
                  : (e) => {
                      e.preventDefault()
                      hover(true)
                    }
              }
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  hover(false)
              }}
              onDrop={local ? undefined : drop}
            >
              <div className="tools">
                {local ? <HardDrive /> : <Server />}
                <b>{local ? '本地' : '远程'}</b>
                <span className="grow" />
                {local && (
                  <button
                    title="选择本地目录"
                    onClick={() => load(side, '', 'folder')}
                  >
                    <FolderOpen />
                  </button>
                )}
                <button
                  title="返回上级目录"
                  disabled={!v?.parent}
                  onClick={() => load(side, v?.parent)}
                >
                  <ArrowUp />
                </button>
                <button
                  title="刷新目录"
                  disabled={local && !v}
                  onClick={() => load(side, v?.base)}
                >
                  <RefreshCw />
                </button>
              </div>
              {v ? (
                <>
                  <div className="path" title={v.base}>
                    {v.base}
                  </div>
                  <div className="listing">
                    {!matches.length && <p>{query ? '无匹配项' : '空目录'}</p>}
                    {matches.map((f) => {
                      const other = maps[local ? 'remote' : 'local'].get(f.name)
                      const diff = !other
                        ? '仅此侧'
                        : other.dir !== f.dir
                          ? '类型不同'
                          : f.dir
                            ? '同名目录'
                            : f.size === undefined || other.size === undefined
                              ? '大小未知'
                              : other.size !== f.size
                                ? '大小不同'
                                : '同大小'
                      const checked =
                        sel.side === side && sel.names.includes(f.name)
                      return (
                        <div
                          className={'file ' + (checked ? 'highlight' : '')}
                          key={f.name}
                          draggable={local}
                          onDragStart={
                            local
                              ? (e) =>
                                  e.dataTransfer.setData(
                                    'application/x-shuttle',
                                    JSON.stringify({
                                      token: v.token,
                                      names: checked ? sel.names : [f.name],
                                    }),
                                  )
                              : undefined
                          }
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              select({
                                side,
                                names: checked
                                  ? sel.names.filter((n) => n !== f.name)
                                  : [
                                      ...(sel.side === side ? sel.names : []),
                                      f.name,
                                    ],
                                local: views.local?.token || '',
                                remote: views.remote?.token || '',
                              })
                            }
                          />
                          <button
                            onClick={() =>
                              f.dir
                                ? enter(f.name)
                                : select({
                                    side,
                                    names: [f.name],
                                    local: views.local?.token || '',
                                    remote: views.remote?.token || '',
                                  })
                            }
                          >
                            {f.dir ? <Folder /> : <File />}
                            <span title={f.name}>{f.name}</span>
                          </button>
                          {compare && paired && (
                            <small
                              className={
                                ['同大小', '同名目录'].includes(diff)
                                  ? ''
                                  : 'accent'
                              }
                            >
                              {diff}
                            </small>
                          )}
                          <small>{!f.dir && size(f.size)}</small>
                        </div>
                      )
                    })}
                  </div>
                  <small className="count">
                    {matches.length} 项
                    {sel.side === side && sel.names.length > 0 && (
                      <span>已选 {sel.names.length} 项</span>
                    )}
                  </small>
                </>
              ) : local ? (
                <button
                  className="outline center"
                  onClick={() => load(side, '', 'folder')}
                >
                  <FolderOpen />
                  选择本地目录
                </button>
              ) : (
                <p>请刷新加载远程目录</p>
              )}
            </div>
          )
        })}
      </div>
      <div className="queue">
        <header>
          <ArrowLeftRight />
          <b>传输队列</b>
          <small>{jobs.length} 项</small>
          <span className="grow" />
          <small>最多 3 路并行</small>
        </header>
        {jobs.length === 0 && (
          <p>重新选择原目录可校验续传，其他同名目录跳过。</p>
        )}
        {jobs.map((j) => (
          <div className="row" key={j.id} data-state={j.status.split(' ')[0]}>
            <span className="direction">
              {j.up ? (
                <>
                  <ArrowRight />
                  上传
                </>
              ) : (
                <>
                  <ArrowLeft />
                  下载
                </>
              )}
            </span>
            <span className="grow" title={j.name}>
              {j.name}
            </span>
            {!!j.total && ['传输中', '校验中', '已暂停'].includes(j.status) && (
              <progress
                aria-label={j.name}
                value={j.bytes ?? 0}
                max={j.total}
              />
            )}
            <small>
              {size(j.bytes)} {j.total ? ' / ' + size(j.total) : ''}　{j.status}
            </small>
            {j.resumable && ['传输中', '校验中'].includes(j.status) && (
              <button
                onClick={() => call('pause', { id, job: j.id }).catch(warn)}
              >
                暂停
              </button>
            )}
            {j.resumable &&
              (j.status === '已暂停' || j.status.startsWith('失败')) && (
                <>
                  <button
                    onClick={() => call('retry', { id, job: j.id }).catch(warn)}
                  >
                    {j.status === '已暂停' ? '继续' : '重试'}
                  </button>
                  <button
                    onClick={() =>
                      call('forget', { id, job: j.id }).catch(warn)
                    }
                  >
                    放弃断点
                  </button>
                </>
              )}
            {['传输中', '等待', '校验中'].includes(j.status) && (
              <button
                title="取消传输"
                onClick={() => call('cancel', { id, job: j.id }).catch(warn)}
              >
                <X />
              </button>
            )}
          </div>
        ))}
      </div>
      {op && (
        <div className="shade">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault()
              change(op, String(new FormData(e.currentTarget).get('name')))
            }}
          >
            <h2>{op === 'mkdir' ? '远程新建目录' : '重命名'}</h2>
            <input
              name="name"
              required
              autoFocus
              defaultValue={op === 'rename' ? selected?.name : ''}
            />
            <footer>
              <button type="button" onClick={() => setOp('')}>
                取消
              </button>
              <button className="primary">确定</button>
            </footer>
          </form>
        </div>
      )}
    </div>
  )
}

type Message = { role: string; content: string }
export function Workspace({
  tab,
  active,
  data,
  settings,
  reopen,
}: {
  tab: Tab
  active: boolean
  data: Data
  settings: () => void
  reopen: () => void
}) {
  const [proposals, propose] = useState<Skill[]>([])
  const [flow, advance] = useState<{
    index: number
    step: number
    custom?: Skill
  }>()
  const [suggestion, suggest] = useState<Step[]>()
  const [checking, check] = useState(false)
  const [show, toggle] = useState(false),
    [attachment, attach] = useState<string | Selection>(''),
    [agentId, pick] = useState(''),
    [messages, set] = useState<Message[]>([]),
    [busy, wait] = useState(false),
    [text, input] = useState(''),
    [drafts, setDraft] = useState<string[]>([]),
    [plan, setPlan] = useState<Selection>()
  const bound = useRef<Selection>(),
    scroll = useRef<HTMLDivElement>(null)
  const size = useChatSize()
  const [execute, enable] = useState(true)
  const builtins = data.models.map((m) => ({
    id: 'builtin:' + m.id,
    name:
      (tab.kind === 'terminal' ? '内置 · 运维助手' : '内置 · 文件助手') +
      ' / ' +
      m.name,
    modelId: m.id,
    skills: undefined,
    planning: false,
    diagnostics: false,
  }))
  const agents = [
      ...builtins,
      ...data.agents.filter((a) => a.kind === tab.kind),
    ],
    agent = agents.find((a) => a.id === agentId) || agents[0],
    model = data.models.find((m) => m.id === agent?.modelId)
  const direct = agent?.id.startsWith('builtin:') && tab.kind === 'terminal'
  const skill = flow && (flow.custom || agent?.skills?.[flow.index])
  const id = tab.id
  useEffect(() => {
    advance(undefined)
    propose([])
    input('')
    set([])
    setDraft([])
    suggest(undefined)
    setPlan(undefined)
    attach('')
  }, [
    agent?.id,
    agent?.planning,
    agent?.modelId,
    model?.base,
    model?.model,
    JSON.stringify(agent?.skills),
  ])
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [messages, show, suggestion, drafts, proposals, plan])
  listen(id, (e) => {
    if (e.type === 'delta')
      set((old) =>
        old.map((m, i) =>
          i === old.length - 1 ? { ...m, content: m.content + e.data } : m,
        ),
      )
    if (e.type === 'workflow') propose((old) => [...old, e.data])
    if (e.type === 'diagnosticPlan') suggest(e.data)
    if (e.type === 'suggestion') suggest([e.data])
    if (e.type === 'draft') setDraft((old) => [...old, e.data])
    if (e.type === 'selection' && bound.current)
      setPlan({ ...bound.current, names: e.data })
  })
  async function diagnose(key: string) {
    if (checking || busy || !agent) return
    check(true)
    try {
      const result = await call('diagnose', { id, key, agentId: agent.id })
      if (result) {
        attach(result)
        suggest(undefined)
        warn('诊断结果已附加，请检查后再发送')
      }
    } catch (e) {
      warn(e)
    } finally {
      check(false)
    }
  }
  async function ask(report?: string) {
    const question = report
      ? '根据我确认的诊断结果继续分析，区分已证实原因和推测，给出处理步骤。仅在必要时补充新的检查。'
      : text
    if (checking) return
    if (!question.trim() || busy || !agent) return
    const history = [...messages, { role: 'user', content: question }]
    bound.current = typeof attachment === 'string' ? undefined : attachment
    set([...history, { role: 'assistant', content: '' }])
    wait(true)
    setDraft([])
    suggest(undefined)
    setPlan(undefined)
    if (!report) {
      input('')
      attach('')
    }
    try {
      await call('ask', {
        id,
        agentId: agent.id,
        execute: direct && execute,
        history: history.map(({ role, content }) => ({ role, content })),
        attachment:
          report ??
          (typeof attachment === 'string' ? attachment : attachment.names),
      })
      if (!report && flow && skill) {
        if (flow.step + 1 < skill.steps.length) {
          advance({ ...flow, step: flow.step + 1 })
          input(skill.steps[flow.step + 1])
        } else {
          advance(undefined)
          warn('技能步骤已完成')
        }
      }
    } catch (e) {
      warn(e)
      if (!report && flow) input(question)
      if (report) {
        attach(report)
        input(question)
      }
      set((old) => old.filter((m) => m.content))
    } finally {
      wait(false)
    }
  }
  const add = (v: string | Selection) => {
    if (!agent) {
      warn('请先在设置中添加模型')
      return
    }
    attach(v)
    toggle(true)
  }
  return (
    <section
      className="workspace"
      style={{ display: active ? 'flex' : 'none' }}
    >
      <header>
        <span className="protocol">
          {tab.kind === 'terminal' ? 'SSH' : 'SFTP'}
        </span>
        <small
          className="grow"
          title={tab.host.user + '@' + tab.host.address + ':' + tab.host.port}
        >
          {tab.host.user}@{tab.host.address}:{tab.host.port}
        </small>
        {tab.closed ? (
          <button onClick={reopen}>已断开 · 重新连接</button>
        ) : (
          <button
            className={show ? 'accent' : ''}
            disabled={!tab.host.ai}
            title={tab.host.ai ? 'AI 助手' : '请编辑主机启用 AI 并重新连接'}
            onClick={() => toggle(!show)}
          >
            <Sparkles />
            AI 助手
          </button>
        )}
        {!tab.closed && tab.kind === 'terminal' && <Recorder id={tab.id} />}
      </header>
      <div className="body">
        <div
          className="surface"
          ref={(node) => {
            if (node) node.inert = !!tab.closed
          }}
          style={
            tab.closed ? { pointerEvents: 'none', opacity: 0.55 } : undefined
          }
        >
          {tab.kind === 'terminal' ? (
            <Shell tab={tab} active={active} attach={add} />
          ) : (
            <Files tab={tab} attach={add} />
          )}
        </div>
        {show && !tab.closed && (
          <aside className="chat" style={size.style}>
            {size.handle}
            <header>
              <Sparkles />
              <b className="grow">AI 助手</b>
              <button title="关闭 AI 助手" onClick={() => toggle(false)}>
                <X />
              </button>
            </header>
            {!agent ? (
              <button className="outline" onClick={settings}>
                添加模型，启用内置助手
              </button>
            ) : (
              <>
                <select
                  disabled={busy || checking}
                  value={agent.id}
                  onChange={(e) => pick(e.target.value)}
                >
                  {agents.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <small title={model?.base}>
                  {model?.name} · {model?.model}
                </small>
                {direct && (
                  <label
                    className="mode"
                    title="在当前主机的独立 SSH 通道运行。其他命令需确认。"
                  >
                    <input
                      type="checkbox"
                      checked={execute}
                      disabled={busy}
                      onChange={(e) => enable(e.target.checked)}
                    />
                    {execute
                      ? '自动执行常用只读命令 · 输出发给模型'
                      : '仅问答 · 不执行命令'}
                  </label>
                )}
                {agent.diagnostics && tab.kind === 'terminal' && (
                  <select
                    value=""
                    disabled={busy || checking}
                    onChange={(e) => diagnose(e.target.value)}
                  >
                    <option value="" disabled>
                      {checking ? '诊断中…' : '运行只读诊断 · 需确认'}
                    </option>
                    <option value="disk">磁盘空间 · df -h</option>
                    <option value="load">运行负载 · uptime</option>
                    <option value="memory">内存 · free -m</option>
                    <option value="system">系统版本 · uname -sr</option>
                  </select>
                )}
                {flow?.custom ? (
                  <div className="row workflow">
                    <small className="grow">
                      {flow.custom.name} · {flow.step + 1}/
                      {flow.custom.steps.length}
                    </small>
                    <button
                      disabled={busy || checking}
                      onClick={() => {
                        advance(undefined)
                        input('')
                      }}
                    >
                      结束计划
                    </button>
                  </div>
                ) : (
                  !!agent.skills?.length && (
                    <div className="row workflow">
                      <select
                        value={flow?.index ?? ''}
                        disabled={busy || checking}
                        onChange={(e) => {
                          if (e.target.value === '') {
                            advance(undefined)
                            input('')
                            return
                          }
                          const index = Number(e.target.value)
                          advance({ index, step: 0 })
                          input(agent.skills![index].steps[0])
                        }}
                      >
                        <option value="">
                          {flow ? '退出工作流' : '选择技能或工作流'}
                        </option>
                        {agent.skills.map((item, i) => (
                          <option key={i} value={i}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                      {flow && skill && (
                        <small>
                          {flow.step + 1}/{skill.steps.length}
                        </small>
                      )}
                    </div>
                  )
                )}
                <Archives
                  key={[agent.id, model?.id, model?.base, model?.model].join(
                    '|',
                  )}
                  id={id}
                  agentId={agent.id}
                  busy={busy}
                  messages={messages}
                  restore={(m) => {
                    advance(undefined)
                    propose([])
                    set(m)
                    setDraft([])
                    suggest(undefined)
                    setPlan(undefined)
                    attach('')
                    input('')
                  }}
                />
                <div className="history" ref={scroll}>
                  {!messages.length &&
                    (direct && execute ? (
                      <p>
                        直接问我这台主机的情况。修改系统或风险不明的命令会先请你确认。请勿提供密码或密钥。
                      </p>
                    ) : (
                      <p>仅发送本次对话及主动附加的内容。请先移除敏感信息。</p>
                    ))}
                  {messages.map((m, i) => (
                    <article key={i} className={m.role}>
                      {m.content ? (
                        m.role === 'assistant' ? (
                          <Answer text={m.content} />
                        ) : (
                          m.content
                        )
                      ) : (
                        '正在思考…'
                      )}
                    </article>
                  ))}
                  {agent.planning &&
                    proposals.map((proposal, index) => (
                      <article key={index} className="diagnosis">
                        <b>待审批 · {proposal.name}</b>
                        <ol>
                          {proposal.steps.map((v, i) => (
                            <li key={i}>{v}</li>
                          ))}
                        </ol>
                        <small>
                          采纳后逐步编辑并发送，每步共享当前对话。工具操作另行确认。
                        </small>
                        <footer>
                          <button
                            disabled={busy}
                            onClick={() =>
                              propose((old) =>
                                old.filter((_, i) => i !== index),
                              )
                            }
                          >
                            拒绝
                          </button>
                          <button
                            disabled={busy || checking || !!flow}
                            className="outline"
                            onClick={() => {
                              advance({ index: -1, step: 0, custom: proposal })
                              input(proposal.steps[0])
                              propose([])
                            }}
                          >
                            采纳计划
                          </button>
                        </footer>
                      </article>
                    ))}
                  {agent.diagnostics && suggestion && (
                    <Diagnosis
                      id={id}
                      agentId={agent.id}
                      steps={suggestion}
                      checking={checking}
                      check={check}
                      busy={busy}
                      send={(report) => ask(report)}
                    />
                  )}
                  {drafts.map((draft, i) => (
                    <article key={draft} className="commandDraft">
                      <small>
                        命令草稿{' '}
                        {drafts.length > 1 ? i + 1 + '/' + drafts.length : ''} ·
                        未执行
                      </small>
                      <pre>{draft}</pre>
                      <button onClick={() => copy(draft)}>
                        <Copy />
                        复制
                      </button>
                    </article>
                  ))}
                  {plan && (
                    <article>
                      建议传输 {plan.names.length} 项
                      <pre>{plan.names.join('\n')}</pre>
                      <button
                        disabled={busy || !plan.names.length}
                        className="outline"
                        onClick={() =>
                          call('transfer', { id, ...plan })
                            .then((ok) => ok && setPlan(undefined))
                            .catch(warn)
                        }
                      >
                        核对清单
                      </button>
                    </article>
                  )}
                </div>
                {attachment && (
                  <div className="attachment">
                    <button onClick={() => attach('')}>
                      <X />
                      移除附件
                    </button>
                    <pre>
                      {typeof attachment === 'string'
                        ? attachment
                        : attachment.names.join('\n')}
                    </pre>
                  </div>
                )}
                {!messages.length && !flow && (
                  <div className="row">
                    {(tab.kind === 'terminal'
                      ? direct && execute
                        ? ['Docker 装了吗？', '磁盘还剩多少？']
                        : ['解释选中内容', '排查错误原因']
                      : ['按文件名筛选', '规划传输']
                    ).map((q) => (
                      <button
                        key={q}
                        className="outline"
                        onClick={() => input(direct && execute ? q : q + '：')}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
                <textarea
                  rows={3}
                  placeholder="输入问题，Enter 发送"
                  value={text}
                  onChange={(e) => input(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault()
                      ask()
                    }
                  }}
                />
                <footer>
                  <button
                    disabled={busy}
                    onClick={() => {
                      advance(undefined)
                      propose([])
                      input('')
                      set([])
                      setDraft([])
                      suggest(undefined)
                      setPlan(undefined)
                      attach('')
                    }}
                  >
                    清空
                  </button>
                  {busy ? (
                    <button onClick={() => call('stop', { id }).catch(warn)}>
                      <Square />
                      停止
                    </button>
                  ) : (
                    <button
                      disabled={!text.trim()}
                      className="primary"
                      onClick={() => ask()}
                    >
                      <Send />
                      {flow?.custom
                        ? '批准并发送本步'
                        : flow
                          ? '发送本步'
                          : '发送'}
                    </button>
                  )}
                </footer>
              </>
            )}
          </aside>
        )}
      </div>
    </section>
  )
}
