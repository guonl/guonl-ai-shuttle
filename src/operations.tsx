import { useEffect, useState } from 'react'
import { Activity, Network, Terminal, Play, Square } from 'lucide-react'
import { call, Tab, warn } from './api'
type Result = {
  name: string
  id: string
  address: string
  code: number | null
  error?: string
  output: string
  ms: number
  running?: boolean
}
type Tunnel = { id: string; local: number; port: number }
function speed(n?: number) {
  if (n == null) return '—'
  const i = Math.min(3, Math.floor(Math.log2(Math.max(1, n)) / 10))
  return (n / 1024 ** i).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][i] + '/s'
}
type Sample = {
  alerts: string[]
  rates: Record<string, number>
  processes: { pid: string; name: string; cpu: number; mem: number }[]
  cpu: number | null
  memory: number
  disk: number
  time: number
  ramKB: number
  rootKB: number
}
function Monitor({ id }: { id: string }) {
  const [running, start] = useState(false),
    [points, set] = useState<Sample[]>([]),
    [count, range] = useState(60),
    [ready, enable] = useState(false),
    [limits, edit] = useState({ cpu: 90, memory: 90, disk: 90 })
  const samples = points.slice(-count)
  const alerts = points
    .filter((p) => p.alerts.length)
    .slice(-8)
    .reverse()
  function load(action: string) {
    enable(false)
    call(action, { id, rules: limits })
      .then((h) => {
        if (action === 'thresholds') warn('告警规则已保存')
        set(h.points)
        edit(h.rules)
        enable(true)
      })
      .catch((e) => {
        enable(true)
        warn(e)
      })
  }
  useEffect(() => load('trends'), [id])
  useEffect(() => {
    if (!running) return
    let first = true,
      ended = false,
      timer: number
    async function poll() {
      try {
        const data = await call('monitor', { id, first })
        first = false
        if (ended) return
        set((old) => [...old.slice(-719), data])
        if (data.alerts.length) warn('监控告警 · ' + data.alerts.join('，'))
        timer = window.setTimeout(poll, 5000)
      } catch (e) {
        if (!ended) {
          warn(e)
          start(false)
        }
      }
    }
    poll()
    return () => {
      ended = true
      clearTimeout(timer)
    }
  }, [running, id])
  const last = samples.at(-1)
  return (
    <div className="settings">
      <header>
        <h2>Linux 资源监控</h2>
        <button
          className={running ? 'outline' : 'primary'}
          disabled={!ready}
          onClick={() => {
            start(!running)
          }}
        >
          {running ? (
            <>
              <Square />
              停止采样
            </>
          ) : (
            <>
              <Play />
              开始采样
            </>
          )}
        </button>
      </header>
      <p>
        每 5
        秒读取系统指标与进程名，离开本页停止采样。速率从第二次采样开始显示。
      </p>
      <div className="row trends">
        <select
          aria-label="历史范围"
          value={count}
          onChange={(e) => range(+e.target.value)}
        >
          {[60, 180, 720].map((n) => (
            <option key={n} value={n}>
              最近 {n} 次
            </option>
          ))}
        </select>
        <small className="grow">
          {samples.length
            ? new Date(samples[0].time).toLocaleString() +
              ' — ' +
              new Date(last!.time).toLocaleString()
            : '暂无历史'}
        </small>
        <button
          disabled={!ready || running || !points.length}
          onClick={() => load('clearTrends')}
        >
          清空历史
        </button>
      </div>
      <details className="limits">
        <summary>告警规则与记录 · {alerts.length} 条近期告警</summary>
        <p>
          达到阈值时提醒，设为 0 关闭。停止采样后可保存规则。仅在采样期间检测。
        </p>
        <div className="row">
          {(['cpu', 'memory', 'disk'] as const).map((k, i) => (
            <label key={k}>
              {['CPU', '内存', '根分区'][i]} %
              <input
                disabled={!ready || running}
                type="number"
                min="0"
                max="100"
                value={limits[k]}
                onChange={(e) => edit({ ...limits, [k]: +e.target.value })}
              />
            </label>
          ))}
          <button
            disabled={!ready || running}
            onClick={() => load('thresholds')}
          >
            保存规则
          </button>
        </div>
        {alerts.map((p) => (
          <p key={p.time}>
            {new Date(p.time).toLocaleString()} · {p.alerts.join('，')}
          </p>
        ))}
      </details>
      <div className="meters">
        {(['cpu', 'memory', 'disk'] as const).map((k, i) => {
          const value = last?.[k]
          return (
            <div className="meter" key={k}>
              <small>{['CPU', '内存', '根分区 /'][i]}</small>
              <strong>{value == null ? '—' : value + '%'}</strong>
              <svg
                viewBox="0 0 240 56"
                preserveAspectRatio="none"
                aria-label={k}
              >
                <path d="M0 14H240M0 28H240M0 42H240" stroke="var(--edge)" />
                <polyline
                  fill="none"
                  stroke={['var(--green)', 'var(--blue)', 'var(--gold)'][i]}
                  strokeWidth="2"
                  points={samples
                    .map((s, j) =>
                      s[k] == null
                        ? ''
                        : (j * 236) / Math.max(1, samples.length - 1) +
                          2 +
                          ',' +
                          (54 - s[k]! * 0.52),
                    )
                    .join(' ')}
                />
                {value != null && (
                  <circle
                    cx={samples.length === 1 ? 2 : 238}
                    cy={54 - value * 0.52}
                    r="2.5"
                    fill={['var(--green)', 'var(--blue)', 'var(--gold)'][i]}
                  />
                )}
              </svg>
              <small>
                {last
                  ? i === 0
                    ? value == null
                      ? '等待第二个样本'
                      : new Date(last.time).toLocaleTimeString()
                    : '总量 ' +
                      ((i === 1 ? last.ramKB : last.rootKB) / 1048576).toFixed(
                        1,
                      ) +
                      ' GiB'
                  : '等待采样'}
              </small>
            </div>
          )
        })}
      </div>
      {last && (
        <>
          <div className="rates">
            {['rx', 'tx', 'read', 'write'].map((k, i) => (
              <div className="meter" key={k}>
                <small>
                  {['网络接收', '网络发送', '磁盘读取', '磁盘写入'][i]}
                </small>
                <h3>{speed(last.rates[k])}</h3>
              </div>
            ))}
          </div>
          <h3>进程 · CPU 占用前五</h3>
          {last.processes?.length ? (
            <table className="processes">
              <thead>
                <tr>
                  <th>PID</th>
                  <th>进程名</th>
                  <th>CPU</th>
                  <th>内存</th>
                </tr>
              </thead>
              <tbody>
                {last.processes.map((p) => (
                  <tr key={p.pid}>
                    <td>{p.pid}</td>
                    <td>{p.name}</td>
                    <td>{p.cpu}%</td>
                    <td>{p.mem}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <small>仅实时采样显示进程信息</small>
          )}
        </>
      )}
    </div>
  )
}
function Tunnels({ id }: { id: string }) {
  const [list, set] = useState<Tunnel[]>([]),
    [busy, wait] = useState(false)
  useEffect(() => {
    call('tunnels', { id }).then(set).catch(warn)
  }, [id])
  async function act(action: string, data: object) {
    wait(true)
    try {
      set(await call(action, { id, ...data }))
    } catch (e) {
      warn(e)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="settings">
      <h2>SSH 本地转发</h2>
      <p>
        仅监听本机 127.0.0.1，目标为当前 SSH
        主机上的本地服务。关闭所属终端会停止转发。
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          act('forward', {
            local: Number(f.get('local')),
            port: Number(f.get('port')),
          })
        }}
      >
        <label>
          本地端口 · 0 自动分配
          <input
            type="number"
            min={0}
            max={65535}
            name="local"
            defaultValue={0}
            required
          />
        </label>
        →
        <label>
          远端端口
          <input
            type="number"
            name="port"
            min={1}
            max={65535}
            required
            placeholder="服务端口"
          />
        </label>
        <button className="primary" disabled={busy}>
          开启转发
        </button>
      </form>
      {list.map((t) => (
        <div className="card" key={t.id}>
          <i />
          <code className="grow">
            127.0.0.1:{t.local} → 远端 127.0.0.1:{t.port}
          </code>
          <button
            disabled={busy}
            onClick={() => act('stopForward', { tunnel: t.id })}
          >
            停止
          </button>
        </div>
      ))}
    </div>
  )
}
export function Operations({
  tabs,
  active,
  connect,
}: {
  tabs: Tab[]
  active: boolean
  connect: () => void
}) {
  const live = tabs.filter((t) => t.kind === 'terminal' && !t.closed)
  const endpoint = (t: Tab) =>
    JSON.stringify([
      t.host.address.toLowerCase(),
      t.host.port,
      t.host.user,
      t.host.jump || '',
    ])
  const targets = live.filter(
    (t, i) => live.findIndex((x) => endpoint(x) === endpoint(t)) === i,
  )
  const [mode, change] = useState('monitor'),
    [session, select] = useState(''),
    [ids, pick] = useState<string[]>([]),
    [command, input] = useState(''),
    [results, set] = useState<Result[]>([]),
    [busy, wait] = useState(false)
  const id = live.find((t) => t.id === session)?.id || live[0]?.id
  const selected = targets.filter((t) => ids.includes(t.id)).map((t) => t.id)
  useEffect(
    () =>
      window.shuttle.listen((e) => {
        if (e.type === 'batch')
          set((old) => [...old.filter((r) => r.id !== e.data.id), e.data])
      }),
    [],
  )
  async function run() {
    wait(true)
    set([])
    try {
      await call('batch', { ids: selected, command })
    } catch (e) {
      warn(e)
    } finally {
      wait(false)
    }
  }
  if (!active) return null
  return (
    <section className="home ops">
      <header>
        <div>
          <small>OPERATIONS</small>
          <h1>运维工作区</h1>
        </div>
        <button className="outline" onClick={connect}>
          连接主机
        </button>
      </header>
      <div className="row opsnav">
        {(
          [
            ['monitor', '资源监控', Activity],
            ['tunnels', 'SSH 隧道', Network],
            ['batch', '批量命令', Terminal],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            className={key === mode ? 'active' : ''}
            key={key}
            onClick={() => change(key)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {!live.length && (
        <p>请先在主机管理页打开 SSH 终端。运维操作不会连接 SFTP 会话。</p>
      )}
      {mode !== 'batch' && id && (
        <>
          <select value={id} onChange={(e) => select(e.target.value)}>
            {live.map((t, i) => (
              <option key={t.id} value={t.id}>
                {i + 1} · {t.host.name}　{t.host.user}@{t.host.address}:
                {t.host.port}
              </option>
            ))}
          </select>
          {mode === 'monitor' ? (
            <Monitor key={id} id={id} />
          ) : (
            <Tunnels key={id} id={id} />
          )}
        </>
      )}
      {mode === 'batch' && (
        <div className="settings">
          <header>
            <h2>选择目标</h2>
            <small>已选 {selected.length} / 20 · 最多 3 路并行</small>
          </header>
          <p>
            相同主机地址、端口、用户和跳板配置只列一次。每台主机使用独立非交互通道，限时
            30 秒。
          </p>
          {targets.map((t) => (
            <label key={t.id} className="row hostpick">
              <input
                type="checkbox"
                checked={ids.includes(t.id)}
                disabled={
                  busy || (selected.length >= 20 && !ids.includes(t.id))
                }
                onChange={(e) =>
                  pick(
                    e.target.checked
                      ? [...selected, t.id]
                      : selected.filter((i) => i !== t.id),
                  )
                }
              />
              {t.host.name}
              <small>
                {t.host.user}@{t.host.address}:{t.host.port}
              </small>
            </label>
          ))}
          <div className="row">
            <input
              placeholder="手动输入单行命令"
              disabled={busy}
              value={command}
              maxLength={4096}
              onChange={(e) => input(e.target.value)}
            />
            <button
              className="primary"
              disabled={busy || !selected.length || !command.trim()}
              onClick={run}
            >
              {busy ? '任务进行中…' : '核对并执行'}
            </button>
          </div>
          {!!results.length && (
            <>
              <header className="opsnav">
                <b>
                  成功 {results.filter((r) => r.code === 0).length}　失败{' '}
                  {results.filter((r) => !r.running && r.code !== 0).length}
                </b>
                <button disabled={busy} onClick={() => set([])}>
                  清空结果
                </button>
              </header>
              {results.map((r) => (
                <details open key={r.id}>
                  <summary>
                    {r.name} · {r.address}　
                    {r.running
                      ? '运行中'
                      : r.error ||
                        '退出码 ' + (r.code ?? '未知') + ' · ' + r.ms + ' ms'}
                  </summary>
                  <pre>{r.output}</pre>
                </details>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  )
}
