import { Quick, Broadcast, Action } from './quick'
import { Library } from './library'
import { Navigation, useNavigation } from './navigation'
import { SkillEditor } from './skills'
import { Operations } from './operations'
import { Preferences } from './preferences'
import { AppThemePicker } from './theme'
import { Appearance } from './appearance'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Server,
  Activity,
  Star,
  SquareTerminal,
  FolderOpen,
  Settings2,
  Plus,
  Search,
  ChevronRight,
  X,
  Trash2,
  Pencil,
  PlugZap,
  ArrowUpRight,
  Boxes,
  KeyRound,
  Check,
  History,
  FileUp,
  Folder,
  Clock3,
  Columns2,
  Rows2,
  Radio,
  Layers3,
  Bot,
  LoaderCircle,
} from 'lucide-react'
import { call, Config, Data, Kind, Tab, warn } from './api'
import { Workspace } from './workspace'
import './style.css'
import './polish.css'
const labels = { host: '主机', model: '模型', agent: 'Agent' }
const nav = [
  ['hosts', '主机', Server],
  ['terminal', '终端', SquareTerminal],
  ['sftp', 'SFTP', FolderOpen],
  ['ops', '运维', Activity],
  ['settings', '设置', Settings2],
] as const
const presets = [
  ['OpenAI', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  ['DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-chat'],
  [
    '通义千问',
    'https://dashscope.aliyuncs.com/compatible-mode/v1',
    'qwen-plus',
  ],
  ['Ollama', 'http://127.0.0.1:11434/v1', 'qwen2.5:7b'],
  ['自定义', '', ''],
]
function Editor({
  initial,
  data,
  close,
  save,
}: {
  initial: Config
  data: Data
  close: () => void
  save: (d: Data) => void
}) {
  const [available, listTools] = useState<string[]>(initial.mcpTools || []),
    [discovering, discover] = useState(false)
  const [v, set] = useState({ ...initial, remember: initial.saved ?? false })
  const update = (patch: Partial<Config>) =>
    set((prev) => ({ ...prev, ...patch }))
  const field = (
    label: string,
    k: keyof Config,
    placeholder = '',
    type = 'text',
    required = true,
  ) => (
    <label>
      {label}
      <input
        type={type}
        required={required}
        placeholder={placeholder}
        value={String(v[k] ?? '')}
        onChange={(e) => update({ [k]: e.target.value })}
      />
    </label>
  )
  const toggle = (label: string, k: keyof Config) => (
    <label className="check">
      <input
        type="checkbox"
        checked={!!v[k]}
        onChange={(e) => update({ [k]: e.target.checked })}
      />
      {label}
    </label>
  )
  return (
    <div className="shade">
      <form
        className="modal"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            save(
              await call('save', {
                ...v,
                remember: v.type === 'model' || v.remember,
              }),
            )
            close()
          } catch (e) {
            warn(e)
          }
        }}
      >
        <header>
          <h2>
            {v.id ? '编辑' : '新建'}
            {labels[v.type]}
          </h2>
          <button type="button" onClick={close}>
            <X />
          </button>
        </header>
        {v.type === 'model' && (
          <label>
            服务商预设
            <select
              value={presets.find((p) => p[1] === v.base)?.[0] || '自定义'}
              onChange={(e) => {
                const [name, base, model] = presets.find(
                  (p) => p[0] === e.target.value,
                )!
                update({ name, base, model, password: '' })
              }}
            >
              {presets.map(([p]) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
        )}
        {field(
          '名称',
          'name',
          v.type === 'host' ? '例如，生产环境 Web 01' : '自定义名称',
        )}
        {v.type === 'host' ? (
          <>
            <div className="pair">
              {field('主机地址', 'address', 'IP 或域名')}
              {field('端口', 'port', '', 'number')}
            </div>
            <div className="pair">
              {field('用户名', 'user', '用户名')}
              {field('分组', 'env', '生产 / 华东', 'text', false)}
            </div>
            <label>
              跳板机
              <select
                value={v.jump || ''}
                onChange={(e) => update({ jump: e.target.value })}
              >
                <option value="">直接连接</option>
                {data.hosts
                  .filter((h) => h.id !== v.id)
                  .map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} · {h.address}
                    </option>
                  ))}
              </select>
            </label>
            {field('SFTP 初始目录', 'dir', '默认登录目录', 'text', false)}
            <div className="row">
              <button
                type="button"
                className="outline"
                onClick={() =>
                  call('key')
                    .then((k) => k && update(k))
                    .catch(warn)
                }
              >
                <KeyRound />
                {v.key ? v.key.split(/[\\/]/).pop() : '选择私钥（可选）'}
              </button>
              {v.key && (
                <button
                  type="button"
                  onClick={() => update({ key: '', keyId: '' })}
                >
                  移除
                </button>
              )}
            </div>
            {toggle('加密记住密码或口令', 'remember')}
            {v.remember &&
              field(
                v.key ? '私钥口令' : '登录密码',
                'password',
                v.saved ? '留空保留已保存凭据' : '可在连接时输入',
                'password',
                false,
              )}
            {toggle('允许此主机使用 AI 助手', 'ai')}
          </>
        ) : v.type === 'model' ? (
          <>
            {field('Base URL', 'base', 'https://example.com/v1', 'url')}
            {field('模型 ID', 'model')}
            {field(
              'API Key',
              'password',
              v.saved ? '留空保留原密钥' : '本机模型可留空',
              'password',
              false,
            )}
            <div className="pair">
              <label>
                温度（可选）
                <input
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  value={v.temperature ?? ''}
                  placeholder="模型默认"
                  onChange={(e) =>
                    update({
                      temperature:
                        e.target.value === ''
                          ? undefined
                          : Number(e.target.value),
                    })
                  }
                />
              </label>
              <label>
                最大输出 tokens
                <input
                  type="number"
                  min="1"
                  placeholder="默认"
                  value={v.maxTokens ?? ''}
                  onChange={(e) =>
                    update({
                      maxTokens:
                        e.target.value === ''
                          ? undefined
                          : Number(e.target.value),
                    })
                  }
                />
              </label>
            </div>
            <label>
              超时秒数
              <input
                type="number"
                min="5"
                max="600"
                required
                value={v.timeout ?? 60}
                onChange={(e) => update({ timeout: Number(e.target.value) })}
              />
            </label>
            <small>密钥保存在本机，变更接口地址需重新填写。</small>
          </>
        ) : (
          <>
            <div className="pair">
              <label>
                工作区
                <select
                  value={v.kind}
                  onChange={(e) => update({ kind: e.target.value as Kind })}
                >
                  <option value="terminal">SSH 终端</option>
                  <option value="sftp">SFTP</option>
                </select>
              </label>
              <label>
                模型
                <select
                  required
                  value={v.modelId}
                  onChange={(e) => update({ modelId: e.target.value })}
                >
                  {data.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              系统提示词
              <textarea
                required
                rows={5}
                value={v.prompt}
                onChange={(e) => update({ prompt: e.target.value })}
              />
            </label>
            {v.kind === 'terminal' &&
              toggle('允许逐次确认的只读诊断', 'diagnostics')}
            {toggle(
              v.kind === 'terminal' ? '允许生成命令草稿' : '允许建议传输清单',
              'tools',
            )}
            {toggle('允许建议多步任务计划，逐步审批', 'planning')}
            <details className="skills">
              <summary>MCP 外部工具 · 已选 {v.mcpTools?.length || 0}</summary>
              <p>
                仅连接可信服务。所选工具定义将发给模型。调用和回传结果均需确认。
              </p>
              <select
                aria-label="MCP 连接方式"
                disabled={discovering}
                value={v.mcpMode || 'http'}
                onChange={(e) => {
                  update({
                    mcpMode: e.target.value,
                    mcpTools: [],
                    mcpURL: '',
                    mcpToken: '',
                    mcpCommand: '',
                    mcpArgs: '',
                    clearToken: true,
                  })
                  listTools([])
                }}
              >
                <option value="http">Streamable HTTP</option>
                <option value="stdio">本地程序 · stdio</option>
              </select>
              {v.mcpMode === 'stdio' ? (
                <>
                  <p>
                    每次启动需确认。参数明文保存在本机，请勿填写密码或令牌。
                  </p>
                  <label>
                    可执行文件绝对路径
                    <input
                      required
                      disabled={discovering}
                      value={v.mcpCommand || ''}
                      placeholder="/usr/local/bin/node"
                      onChange={(e) => {
                        update({ mcpCommand: e.target.value, mcpTools: [] })
                        listTools([])
                      }}
                    />
                  </label>
                  <label>
                    参数 · 每行一个
                    <textarea
                      disabled={discovering}
                      rows={3}
                      value={v.mcpArgs || ''}
                      onChange={(e) => {
                        update({ mcpArgs: e.target.value, mcpTools: [] })
                        listTools([])
                      }}
                    />
                  </label>
                </>
              ) : (
                <label>
                  服务地址
                  <input
                    disabled={discovering}
                    placeholder="https://example.com/mcp"
                    value={v.mcpURL || ''}
                    onChange={(e) => {
                      update({
                        mcpURL: e.target.value,
                        mcpTools: [],
                        mcpToken: '',
                        clearToken: true,
                      })
                      listTools([])
                    }}
                  />
                </label>
              )}
              {(v.mcpURL || v.mcpCommand) && (
                <>
                  {v.mcpMode !== 'stdio' &&
                    field(
                      'Bearer Token（可选，本机加密保存）',
                      'mcpToken',
                      v.saved && !v.clearToken ? '留空保留已有令牌' : '',
                      'password',
                      false,
                    )}
                  {v.mcpMode !== 'stdio' &&
                    v.saved &&
                    toggle('清除已保存的令牌', 'clearToken')}
                  <button
                    type="button"
                    className="outline"
                    disabled={discovering}
                    onClick={async () => {
                      discover(true)
                      try {
                        const names: string[] = await call('discover', {
                          id: v.id,
                          mcpURL: v.mcpURL,
                          mcpMode: v.mcpMode,
                          mcpCommand: v.mcpCommand,
                          mcpArgs: v.mcpArgs,
                          mcpToken: v.mcpToken,
                          clearToken: v.clearToken,
                        })
                        listTools(names)
                        update({
                          mcpTools:
                            v.mcpTools?.filter((k) => names.includes(k)) || [],
                        })
                        if (!names.length) warn('没有可用的 MCP 工具')
                      } catch (e) {
                        warn(e)
                      } finally {
                        discover(false)
                      }
                    }}
                  >
                    {discovering ? '正在连接…' : '发现工具'}
                  </button>
                  {available.map((name) => (
                    <label className="check" key={name}>
                      <input
                        type="checkbox"
                        checked={v.mcpTools?.includes(name) || false}
                        onChange={(e) =>
                          update({
                            mcpTools: e.target.checked
                              ? [...(v.mcpTools || []), name]
                              : (v.mcpTools || []).filter((x) => x !== name),
                          })
                        }
                      />
                      {name}
                    </label>
                  ))}
                </>
              )}
            </details>
            <SkillEditor
              items={v.skills || []}
              update={(skills) => update({ skills })}
            />
            <label>
              最大调用轮次
              <input
                type="number"
                min={1}
                max={8}
                value={v.rounds}
                onChange={(e) => update({ rounds: +e.target.value })}
              />
            </label>
          </>
        )}
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary">
            <Check />
            保存配置
          </button>
        </footer>
      </form>
    </div>
  )
}
function HostTree({
  move,
  hosts,
  flat,
  children,
}: {
  move: (d: Data) => void
  hosts: Config[]
  flat: boolean
  children: (h: Config) => JSX.Element
}) {
  type Group = {
    label: string
    n: number
    children: Map<string, Group>
    items: Config[]
  }
  function group(label: string): Group {
    return { label, n: 0, children: new Map(), items: [] }
  }
  const root = group('')
  for (const h of hosts) {
    const parts = flat
      ? ['按连接时间排序']
      : (h.env || '')
          .split('/')
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 16)
    if (!parts.length) parts.push('默认')
    let cursor = root
    for (const name of parts) {
      if (!cursor.children.has(name)) cursor.children.set(name, group(name))
      cursor = cursor.children.get(name)!
      cursor.n++
    }
    cursor.items.push(h)
  }
  function render(g: Group, parent = ''): JSX.Element {
    const path = parent ? parent + '/' + g.label : g.label
    return (
      <details className="hostGroup" key={g.label} open>
        <summary
          title={flat ? undefined : '将主机拖到这里移动分组'}
          onDragOver={(e) => {
            if (
              !flat &&
              e.dataTransfer.types.includes('application/x-shuttle-host')
            ) {
              e.preventDefault()
              e.currentTarget.classList.add('target')
            }
          }}
          onDragLeave={(e) => e.currentTarget.classList.remove('target')}
          onDrop={(e) => {
            e.preventDefault()
            e.currentTarget.classList.remove('target')
            const id = e.dataTransfer.getData('application/x-shuttle-host')
            if (!flat && id)
              call('moveHost', { id, env: path === '默认' ? '' : path })
                .then(move)
                .catch(warn)
          }}
        >
          <ChevronRight />
          {flat ? <Clock3 /> : <Folder />}
          <span>{g.label}</span>
          <small>{g.n}</small>
        </summary>
        {!!g.items.length && (
          <div className="hostGrid">{g.items.map(children)}</div>
        )}
        {[...g.children.values()].map((child) => render(child, path))}
      </details>
    )
  }
  return <>{[...root.children.values()].map((child) => render(child))}</>
}
function App() {
  const [popup, pop] = useState('')
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        !(e.metaKey || e.ctrlKey) ||
        !e.shiftKey ||
        e.altKey ||
        e.code !== 'KeyP' ||
        e.isComposing
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (
        !Array.from(document.querySelectorAll<HTMLElement>('.shade')).some(
          (el) => el.offsetWidth,
        )
      )
        pop('quick')
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  const [library, showLibrary] = useState(false)
  const [split, setSplit] = useState<{ pinned: string; axis: string }>()
  const [page, setPage] = useState<string>('hosts'),
    [data, setData] = useState<Data>({ hosts: [], models: [], agents: [] }),
    [tabs, setTabs] = useState<Tab[]>([]),
    [current, select] = useState({ terminal: '', sftp: '' })
  useNavigation(setPage)
  const [scope, filter] = useState('全部')
  const [query, search] = useState(''),
    [edit, setEdit] = useState<Config>(),
    [login, setLogin] = useState<{ host: Config; kind: Kind; axis?: string }>(),
    [busy, setBusy] = useState(''),
    [notice, setNotice] = useState('')
  useEffect(() => {
    const show = (e: any) => setNotice(e.detail)
    window.addEventListener('notice', show)
    call('load').then(setData).catch(warn)
    return window.shuttle.listen((e) => {
      if (e.type === 'closed')
        setTabs((ts) =>
          ts.map((t) => (t.id === e.id ? { ...t, closed: e.data } : t)),
        )
    })
  }, [])
  useEffect(() => {
    const timeout = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timeout)
  }, [notice])
  const create = (type: Config['type']) => {
    if (type === 'agent' && !data.models.length) return warn('请先添加模型')
    setEdit({
      type,
      name: '',
      port: 22,
      user: '',
      address: '',
      ai: false,
      kind: 'terminal',
      modelId: data.models[0]?.id,
      prompt: '根据用户提供的内容给出简洁、可验证的建议。',
      tools: true,
      rounds: 3,
      base: '',
    } as Config)
  }
  function prompts(host: Config) {
    const chain = [host]
    while (host.jump && chain.length < 5) {
      const h = data.hosts.find((h) => h.id === host.jump)
      if (!h) break
      chain.unshift(h)
      host = h
    }
    return chain.filter((h) => !h.saved)
  }
  async function open(
    host: Config,
    kind: Kind,
    credentials?: Record<string, FormDataEntryValue>,
    axis?: string,
  ) {
    if (busy) return
    if (prompts(host).length && !credentials) {
      setLogin({ host, kind, axis })
      return
    }
    setLogin(undefined)
    setBusy('正在连接 ' + host.name)
    try {
      const id = await call('open', {
        id: host.id,
        kind,
        password: credentials?.[host.id],
        credentials,
      })
      call('load').then(setData).catch(warn)
      setTabs((ts) => [...ts, { id, kind, host }])
      if (axis) setSplit({ pinned: current.terminal, axis })
      select((c) => ({ ...c, [kind]: id }))
      setPage(kind)
    } catch (e) {
      warn(e)
    } finally {
      setBusy('')
    }
  }
  async function close(t: Tab) {
    if (!(await call('close', { id: t.id }))) return
    setTabs((ts) => ts.filter((x) => x.id !== t.id))
    if (t.id === split?.pinned || t.id === current.terminal) setSplit(undefined)
    select((c) =>
      c[t.kind] === t.id
        ? {
            ...c,
            [t.kind]:
              tabs.find((x) => x.kind === t.kind && x.id !== t.id)?.id || '',
          }
        : c,
    )
  }
  const visible = tabs.filter((t) => t.kind === page)
  function divide(axis: string) {
    if (split) {
      setSplit({ ...split, axis })
      return
    }
    const other = visible.find((t) => t.id !== current.terminal && !t.closed)
    if (other) setSplit({ axis, pinned: other.id })
    else {
      const host = visible.find((t) => t.id === current.terminal)?.host
      if (host) open(host, 'terminal', undefined, axis)
    }
  }
  const divided = page === 'terminal' && !!split
  const filtered = data.hosts
    .filter((h) =>
      scope === '收藏'
        ? h.favorite
        : scope === '最近连接'
          ? h.lastConnected
          : true,
    )
    .sort((a, b) =>
      scope === '最近连接'
        ? (b.lastConnected || 0) - (a.lastConnected || 0)
        : Number(!!b.favorite) - Number(!!a.favorite),
    )
    .filter((h) =>
      [h.name, h.address, h.user, h.env]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
  function shortcuts(): Action[] {
    return [
      ...nav.map(([id, label]) => ({
        name: label,
        group: '工作区',
        run: () => setPage(id),
      })),
      { name: '新建主机', group: '配置', run: () => create('host') },
      {
        name: '会话记录与回放',
        group: '终端',
        run: () => {
          setPage('hosts')
          showLibrary(true)
        },
      },
      { name: '同步输入与广播', group: '终端', run: () => pop('broadcast') },
      ...tabs.map((t, i) => ({
        name: i + 1 + ' · ' + t.host.name + ' · ' + t.host.address,
        group: t.kind + ' 标签',
        run: () => {
          setSplit(undefined)
          select({ ...current, [t.kind]: t.id })
          setPage(t.kind)
        },
      })),
      ...data.hosts.flatMap((h) =>
        (['terminal', 'sftp'] as const).map((k) => ({
          name: h.name + ' · ' + h.user + '@' + h.address,
          group: k === 'terminal' ? '连接 SSH' : '连接 SFTP',
          run: () => open(h, k),
        })),
      ),
    ]
  }
  const actions = (v: Config) => (
    <>
      <button title="编辑" onClick={() => setEdit(v)}>
        <Pencil />
      </button>
      <button
        title="删除"
        onClick={() => call('remove', v).then(setData).catch(warn)}
      >
        <Trash2 />
      </button>
    </>
  )
  return (
    <>
      <aside className="rail">
        <div className="brand">
          <svg
            className="mark"
            viewBox="0 0 36 36"
            aria-hidden="true"
            fill="none"
          >
            <path fill="var(--green)" d="M3 13 32 3l-9 29-6-12 9-11-12 9z" />
            <path fill="var(--focus)" d="m14 18 12-9-9 11-1 6z" />
            <path
              stroke="var(--green)"
              strokeWidth="2.5"
              strokeLinecap="round"
              d="M9 21 4 26m8-1-5 5"
            />
          </svg>
          <strong>Shuttle</strong>
        </div>
        {nav.map(([id, label, Icon]) => (
          <button
            key={id}
            title={label}
            aria-label={label}
            aria-current={page === id ? 'page' : undefined}
            className={page === id ? 'active' : ''}
            onClick={() => setPage(id)}
          >
            <Icon />
            <span>{label}</span>
            {tabs.some((t) => t.kind === id) && (
              <small>{tabs.filter((t) => t.kind === id).length}</small>
            )}
          </button>
        ))}
        <button title="Ctrl / ⌘ + Shift + P" onClick={() => pop('quick')}>
          <Search />
          <span>命令面板</span>
          <kbd>{navigator.platform.includes('Mac') ? '⇧⌘P' : 'Ctrl ⇧ P'}</kbd>
        </button>
        <div className="version">Shuttle　v0.1.0</div>
      </aside>
      {popup === 'quick' && <Quick items={shortcuts()} close={() => pop('')} />}
      {popup === 'broadcast' && <Broadcast tabs={tabs} close={() => pop('')} />}
      <main>
        <Operations
          active={page === 'ops'}
          tabs={tabs}
          connect={() => setPage('hosts')}
        />
        {page === 'hosts' ? (
          <section className="home hosts">
            {library && (
              <Library
                hosts={data.hosts}
                reconnect={(h) => open(h, 'terminal')}
                close={() => showLibrary(false)}
              />
            )}
            <header>
              <div>
                <small>WORKSPACE</small>
                <h1>主机管理</h1>
              </div>
              <div className="row">
                <button onClick={() => showLibrary(true)}>
                  <History />
                  会话记录
                </button>
                <button
                  title="表头 name,address,user,port,env,dir · 不含密码"
                  onClick={() => call('importHosts').then(setData).catch(warn)}
                >
                  <FileUp />
                  导入 CSV
                </button>
                <button className="primary" onClick={() => create('host')}>
                  <Plus />
                  新建主机
                </button>
              </div>
            </header>
            <div className="hostToolbar">
              <div className="bar">
                <Search />
                <input
                  type="search"
                  aria-label="搜索主机"
                  placeholder="搜索名称、地址或分组"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <small>{filtered.length} 台主机</small>
              </div>
              {!!data.hosts.length && (
                <div className="row filters">
                  {['全部', '收藏', '最近连接'].map((label) => (
                    <button
                      className={scope === label ? 'active' : ''}
                      key={label}
                      onClick={() => filter(label)}
                    >
                      {label === '全部' ? (
                        <Layers3 />
                      ) : label === '收藏' ? (
                        <Star />
                      ) : (
                        <Clock3 />
                      )}
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!data.hosts.length ? (
              <div className="welcome">
                <div className="orbit">
                  <Server />
                  <SquareTerminal />
                  <FolderOpen />
                </div>
                <h2>添加第一台主机</h2>
                <p>保存一份连接配置，独立使用 SSH 终端和 SFTP。</p>
                <button className="outline" onClick={() => create('host')}>
                  <Plus />
                  添加主机
                </button>
              </div>
            ) : !filtered.length ? (
              <p>没有匹配的主机</p>
            ) : (
              <HostTree
                move={setData}
                key={scope + query}
                hosts={filtered}
                flat={scope === '最近连接'}
              >
                {(h) => (
                  <div
                    className="card hostCard"
                    data-hue={
                      Array.from(h.env || h.name).reduce(
                        (a, c) => a + c.charCodeAt(0),
                        0,
                      ) % 4
                    }
                    key={h.id}
                    draggable={scope !== '最近连接'}
                    onDragStart={(e) =>
                      e.dataTransfer.setData('application/x-shuttle-host', h.id)
                    }
                  >
                    <header>
                      <span className="hostGlyph">
                        <Server />
                        {tabs.some((t) => !t.closed && t.host.id === h.id) && (
                          <i title="有活跃会话" />
                        )}
                      </span>
                      <b className="grow" title={h.name}>
                        {h.name}
                      </b>{' '}
                      <button
                        title={h.favorite ? '取消收藏' : '收藏主机'}
                        onClick={() =>
                          call('favorite', { id: h.id })
                            .then(setData)
                            .catch(warn)
                        }
                      >
                        <Star
                          color={h.favorite ? 'var(--gold)' : undefined}
                          fill={h.favorite ? 'var(--gold)' : 'none'}
                        />
                      </button>
                    </header>
                    <code title={h.user + '@' + h.address + ':' + h.port}>
                      {h.user}@{h.address}:{h.port}
                    </code>
                    <small className="lastSeen">
                      <Clock3 />
                      {h.lastConnected
                        ? '上次连接 ' +
                          new Date(h.lastConnected).toLocaleString('zh-CN', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '尚未连接'}
                    </small>
                    <footer>
                      {' '}
                      <button
                        className="outline"
                        onClick={() => open(h, 'terminal')}
                      >
                        <SquareTerminal />
                        终端
                      </button>
                      <button
                        className="outline"
                        onClick={() => open(h, 'sftp')}
                      >
                        <FolderOpen />
                        SFTP
                      </button>
                      <span className="grow" />
                      {actions(h)}
                    </footer>
                  </div>
                )}
              </HostTree>
            )}
          </section>
        ) : page === 'ops' ? null : page === 'settings' ? (
          <section className="home">
            {library && (
              <Library
                hosts={data.hosts}
                reconnect={(h) => open(h, 'terminal')}
                close={() => showLibrary(false)}
              />
            )}
            <small>PREFERENCES</small>
            <h1>设置</h1>
            <AppThemePicker />
            <Appearance />
            <Navigation />
            <Preferences apply={setData} />
            <h2>AI 设置</h2>
            <p>
              添加支持工具调用的模型后，即可使用内置运维助手和 SFTP
              文件助手。自定义 Agent 为可选配置。
            </p>
            {(['model', 'agent'] as const).map((type) => (
              <div key={type} className="settings">
                <header>
                  <h2>{type === 'model' ? '模型服务' : '自定义 Agent'}</h2>
                  <button className="outline" onClick={() => create(type)}>
                    <Plus />
                    新建{labels[type]}
                  </button>
                </header>
                {!data[type === 'model' ? 'models' : 'agents'].length && (
                  <p>
                    {type === 'model'
                      ? '添加 OpenAI 兼容接口，支持云端与本机模型。'
                      : '创建独立的终端或 SFTP 助手，配置提示词和工具权限。'}
                  </p>
                )}
                {data[type === 'model' ? 'models' : 'agents'].map((v) => (
                  <div className="card" key={v.id}>
                    <span className="badge">
                      {type === 'model' ? <Boxes /> : <Bot />}
                    </span>
                    <div className="grow">
                      <b>{v.name}</b>
                      <small>
                        {type === 'model'
                          ? v.model + ' · ' + v.base
                          : (v.kind === 'terminal' ? 'SSH 终端' : 'SFTP') +
                            ' · ' +
                            data.models.find((m) => m.id === v.modelId)?.name}
                      </small>
                    </div>
                    {type === 'model' && (
                      <button
                        onClick={() => {
                          setBusy('测试模型中')
                          call('test', { id: v.id })
                            .then(() => warn('对话测试成功'))
                            .catch(warn)
                            .finally(() => setBusy(''))
                        }}
                      >
                        <PlugZap />
                        测试
                      </button>
                    )}
                    {actions(v)}
                  </div>
                ))}
              </div>
            ))}
          </section>
        ) : !visible.length ? (
          <section className="home">
            {library && (
              <Library
                hosts={data.hosts}
                reconnect={(h) => open(h, 'terminal')}
                close={() => showLibrary(false)}
              />
            )}
            <small>CONNECT</small>
            <h1>{page === 'terminal' ? 'SSH 终端' : 'SFTP 文件传输'}</h1>
            <p>选择要连接的主机</p>
            {data.hosts.map((h) => (
              <button
                key={h.id}
                className="card wide"
                onClick={() => open(h, page as Kind)}
              >
                <Server />
                {h.name}
                <small className="grow">
                  {h.user}@{h.address}
                </small>
                <ArrowUpRight />
              </button>
            ))}
            <button className="outline" onClick={() => create('host')}>
              <Plus />
              新建主机
            </button>
          </section>
        ) : (
          <div className="tabs">
            {visible.map((t) => (
              <div
                className={current[t.kind] === t.id ? 'chosen' : ''}
                key={t.id}
              >
                <button
                  onClick={() => {
                    if (split?.pinned === t.id)
                      setSplit({ ...split, pinned: current.terminal })
                    select({ ...current, [t.kind]: t.id })
                  }}
                >
                  <i className={t.closed ? 'off' : ''} />
                  <span
                    className="tabName"
                    title={
                      t.host.name + ' · ' + t.host.user + '@' + t.host.address
                    }
                  >
                    {t.host.name}
                  </span>
                </button>
                <button
                  title={'关闭 ' + t.host.name}
                  onClick={() => close(t).catch(warn)}
                >
                  <X />
                </button>
              </div>
            ))}
            <button title="打开主机列表" onClick={() => setPage('hosts')}>
              <Plus />
            </button>
            {page === 'terminal' && (
              <div className="divide">
                <button onClick={() => pop('broadcast')}>
                  <Radio />
                  同步输入
                </button>
                <button
                  className={split?.axis === 'row' ? 'accent' : ''}
                  onClick={() => divide('row')}
                >
                  <Columns2 />
                  左右分屏
                </button>
                <button
                  className={split?.axis === 'column' ? 'accent' : ''}
                  onClick={() => divide('column')}
                >
                  <Rows2 />
                  上下分屏
                </button>
                {split && (
                  <button onClick={() => setSplit(undefined)}>合并</button>
                )}
              </div>
            )}
          </div>
        )}
        <div
          className={'deck ' + (divided ? split.axis : '')}
          style={{ display: visible.length ? 'flex' : 'none' }}
        >
          {tabs.map((t) => (
            <Workspace
              key={t.id}
              tab={t}
              active={
                page === t.kind &&
                (current[t.kind] === t.id || split?.pinned === t.id)
              }
              data={data}
              settings={() => setPage('settings')}
              reopen={() =>
                open(
                  data.hosts.find((h) => h.id === t.host.id) || t.host,
                  t.kind,
                )
              }
            />
          ))}
        </div>
      </main>
      {edit && (
        <Editor
          initial={edit}
          data={data}
          save={setData}
          close={() => setEdit(undefined)}
        />
      )}
      {login && (
        <div className="shade">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault()
              open(
                login.host,
                login.kind,
                Object.fromEntries(new FormData(e.currentTarget)),
                login.axis,
              )
            }}
          >
            <h2>{login.host.name}</h2>
            <small>
              {login.host.user}@{login.host.address}
            </small>
            {prompts(login.host).map((h, i) => (
              <label key={h.id}>
                {h.name} · {h.key ? '私钥口令（可留空）' : '登录密码'}
                <input type="password" autoFocus={!i} name={h.id} />
              </label>
            ))}
            <footer>
              <button type="button" onClick={() => setLogin(undefined)}>
                取消
              </button>
              <button className="primary">
                连接
                <ChevronRight />
              </button>
            </footer>
          </form>
        </div>
      )}
      {busy && (
        <div className="shade">
          <div className="card">
            <LoaderCircle className="spin" />
            {busy}
          </div>
        </div>
      )}
      {notice && (
        <button className="toast" onClick={() => setNotice('')}>
          {notice}
          <X />
        </button>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
