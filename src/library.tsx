import { useTerminalPrefs } from './appearance'
import { useState, useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { call, Config, listen, warn } from './api'
type Frame = [number, string]
type RecordInfo = {
  id: string
  name: string
  start: number
  duration: number
  bytes: number
}
export function Recorder({ id }: { id: string }) {
  const [on, set] = useState(false),
    [busy, wait] = useState(false)
  listen(id, (e) => {
    if (e.type === 'recorded') {
      set(false)
      warn(e.data)
    }
  })
  return (
    <button
      disabled={busy}
      data-recording={on}
      className={on ? 'accent' : ''}
      onClick={() => {
        wait(true)
        call('record', { id })
          .then(set)
          .catch(warn)
          .finally(() => wait(false))
      }}
    >
      {on ? '● 停止录制' : '○ 录制'}
    </button>
  )
}
function Playback({ frames, back }: { frames: Frame[]; back: () => void }) {
  const el = useRef<HTMLDivElement>(null),
    rate = useRef(1),
    paused = useRef(false)
  const [time, set] = useState(0),
    [stop, pause] = useState(false),
    [round, restart] = useState(0)
  const duration = frames.at(-1)![0]
  const { theme } = useTerminalPrefs()
  const terminal = useRef<Terminal>()
  useEffect(() => {
    const term = new Terminal({ disableStdin: true, fontSize: 13, theme }),
      fit = new FitAddon()
    terminal.current = term
    term.loadAddon(fit)
    term.open(el.current!)
    fit.fit()
    let index = 0,
      t = 0,
      last = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      if (!paused.current) {
        t += rate.current * (now - last)
        while (index < frames.length && frames[index][0] <= t)
          term.write(
            Uint8Array.from(atob(frames[index++][1]), (c) => c.charCodeAt(0)),
          )
        set(Math.min(duration, t))
        if (index === frames.length) clearInterval(timer)
      }
      last = now
    }, 40)
    return () => {
      clearInterval(timer)
      term.dispose()
    }
  }, [frames, round])
  useEffect(() => {
    if (terminal.current) terminal.current.options.theme = theme
  }, [theme])
  return (
    <>
      <div
        className="playback"
        style={{ background: theme.background }}
        ref={el}
      />
      <footer>
        <small className="grow">
          {(time / 1000).toFixed(1)} / {(duration / 1000).toFixed(1)} 秒
        </small>
        <select
          defaultValue="1"
          onChange={(e) => (rate.current = +e.target.value)}
        >
          {[0.5, 1, 2, 4, 8].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
        <button
          disabled={time >= duration}
          onClick={() => pause((paused.current = !stop))}
        >
          {stop ? '继续' : '暂停'}
        </button>
        <button
          onClick={() => {
            pause((paused.current = false))
            restart(round + 1)
          }}
        >
          重播
        </button>
        <button onClick={back}>返回</button>
      </footer>
    </>
  )
}
export function Library({
  hosts,
  reconnect,
  close,
}: {
  hosts: Config[]
  reconnect: (h: Config) => void
  close: () => void
}) {
  const [data, set] = useState<{ previous: string[]; records: RecordInfo[] }>({
      previous: [],
      records: [],
    }),
    [frames, play] = useState<Frame[]>()
  function reload() {
    call('library').then(set).catch(warn)
  }
  useEffect(reload, [])
  const previous = data.previous
    .map((id) => hosts.find((h) => h.id === id))
    .filter((h): h is Config => !!h)
  return (
    <div className="shade">
      <div className="modal editor">
        <header>
          <h2>{frames ? '本地回放 · 只读' : '会话记录'}</h2>
          <button onClick={close}>关闭</button>
        </header>
        {frames ? (
          <Playback frames={frames} back={() => play(undefined)} />
        ) : (
          <>
            <h3>上次打开的终端</h3>
            <small>重新建立 SSH 连接，不恢复进程或执行历史命令。</small>
            {!previous.length && <p>没有可恢复的终端</p>}
            {previous.map((h, i) => (
              <div className="row" key={i}>
                <span className="grow">
                  {h.name} · {h.user}@{h.address}:{h.port}
                </span>
                <button
                  className="outline"
                  onClick={() => {
                    close()
                    reconnect(h)
                  }}
                >
                  重新连接
                </button>
              </div>
            ))}
            <h3>本机录制</h3>
            {!data.records.length && (
              <small>
                在终端顶部点击「录制」后，已保存的输出会出现在这里。
              </small>
            )}
            {data.records.map((r) => (
              <div className="row" key={r.id}>
                <b className="grow">{r.name}</b>
                <small>
                  {new Date(r.start).toLocaleString()} ·{' '}
                  {Math.ceil(r.bytes / 1024)} KiB
                </small>
                <button
                  onClick={() =>
                    call('play', { id: r.id }).then(play).catch(warn)
                  }
                >
                  回放
                </button>
                <button
                  onClick={() =>
                    call('erase', { id: r.id }).then(reload).catch(warn)
                  }
                >
                  删除
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
