import net from 'node:net'
import { randomUUID } from 'node:crypto'
export const target = (s) =>
  s.host.user + '@' + s.host.address + ':' + s.host.port

export function execute(s, command, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    let channel,
      done = false,
      bytes = 0
    const chunks = []
    function finish(error, code) {
      if (done) return
      done = true
      clearTimeout(timer)
      if (error) {
        channel?.close()
        reject(error)
        return
      }
      resolve({
        code: typeof code === 'number' ? code : null,
        output: Buffer.concat(chunks).toString(),
        ms: Date.now() - start,
      })
    }
    const timer = setTimeout(
      () => finish(Error('等待超时，远端进程可能仍在运行')),
      timeout,
    )
    const collect = (chunk) => {
      bytes += chunk.length
      if (bytes > 65536) return finish(Error('输出超过 64 KiB，已关闭通道'))
      chunks.push(chunk)
    }
    try {
      s.client.exec(command, (error, ch) => {
        if (error) return finish(error)
        if (done) return ch.close()
        channel = ch
        ch.on('error', finish)
          .on('data', collect)
          .on('close', (code) => finish(null, code))
        ch.stderr.on('data', collect)
        ch.end()
      })
    } catch (e) {
      finish(e)
    }
  })
}
export async function batch(sessions, ids, command, confirm, progress) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 20 ||
    typeof command !== 'string' ||
    !command.trim() ||
    command.length > 4096 ||
    /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(command)
  )
    throw Error('请选择 1–20 个终端并输入单行命令')
  const unique = new Map()
  for (const id of ids) {
    const s = sessions.get(id)
    if (!s || s.kind !== 'terminal' || s.closed) throw Error('终端已断开')
    unique.set(
      JSON.stringify([
        s.host.address.toLowerCase(),
        s.host.port,
        s.host.user,
        s.host.jump || '',
      ]),
      s,
    )
  }
  const queue = [...unique.values()]
  if (
    !(await confirm(
      '在 ' + queue.length + ' 台主机上执行命令？',
      queue.map((s) => s.host.name + ' · ' + target(s)).join('\n') +
        '\n\n' +
        command +
        '\n\n使用独立非交互通道，不继承终端当前目录。',
      '确认执行',
    ))
  )
    return false
  async function worker() {
    while (queue.length) {
      const s = queue.shift()
      const base = { id: s.id, name: s.host.name, address: target(s) }
      try {
        if (s.closed || sessions.get(s.id) !== s) throw Error('连接已改变')
        progress({ ...base, running: true })
        progress({ ...base, ...(await execute(s, command)) })
      } catch (e) {
        progress({ ...base, error: e.message })
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return true
}

const metricsCommand =
  "LC_ALL=C; export LC_ALL; head -n 1 /proc/stat && awk '/^(MemTotal|MemAvailable):/ {print $2}' /proc/meminfo && df -Pk / | tail -n 1" +
  `; awk 'NR>2 && $1!="lo:" {rx+=$2;tx+=$10;n++} END {if(n)printf "NET %.0f %.0f\\n",rx,tx}' /proc/net/dev 2>/dev/null
  awk '$3 ~ /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)$/ {r+=$6;w+=$10;n++} END {if(n)printf "IO %.0f %.0f\\n",r*512,w*512}' /proc/diskstats 2>/dev/null
  ps -eo pid=,pcpu=,pmem=,comm= --sort=-pcpu 2>/dev/null | head -n 5`
export function parseMetrics(text, prev, time = Date.now()) {
  const [cpu, total, free, disk, ...extra] = text.trim().split(/\r?\n/)
  const fields = cpu.trim().split(/\s+/).slice(1, 9).map(Number)
  const columns = disk?.trim().split(/\s+/)
  if (
    !cpu.startsWith('cpu ') ||
    fields.length < 4 ||
    fields.some((n) => !Number.isFinite(n)) ||
    !(+total > 0 && +free >= 0 && +free <= +total) ||
    !columns ||
    !(+columns[1] > 0 && +columns[2] >= 0)
  )
    throw Error('无法读取 Linux 指标，请检查 /proc 与 df')
  const ticks = fields.reduce((a, b) => a + b, 0),
    idle = fields[3] + (fields[4] || 0)
  const percent = (x) => Math.min(100, Math.max(0, Math.round(x * 1000) / 10))
  const counters = {},
    rates = {},
    processes = []
  for (const line of extra) {
    const fields = line.trim().split(/\s+/)
    if (['NET', 'IO'].includes(fields[0]) && fields.length === 3) {
      const names = fields[0] === 'NET' ? ['rx', 'tx'] : ['read', 'write']
      names.forEach((k, i) => {
        const n = Number(fields[i + 1]),
          old = prev?.counters?.[k]
        if (!Number.isSafeInteger(n) || n < 0) return
        counters[k] = n
        if (n >= old && time > prev.time)
          rates[k] = ((n - old) * 1000) / (time - prev.time)
      })
    } else if (
      /^\d+$/.test(fields[0]) &&
      fields.length >= 4 &&
      Number.isFinite(+fields[1]) &&
      Number.isFinite(+fields[2]) &&
      processes.length < 5
    ) {
      processes.push({
        pid: fields[0],
        cpu: +fields[1],
        mem: +fields[2],
        name: fields.slice(3).join(' '),
      })
    }
  }
  return {
    ticks,
    idle,
    cpu:
      prev && ticks > prev.ticks
        ? percent(1 - (idle - prev.idle) / (ticks - prev.ticks))
        : null,
    memory: percent(1 - free / total),
    disk: percent(columns[2] / columns[1]),
    ramKB: +total,
    rootKB: +columns[1],
    time,
    counters,
    rates,
    processes,
  }
}
export async function sample(s, first = false) {
  if (s.sampling) throw Error('已有采样任务')
  s.sampling = true
  try {
    const r = await execute(s, metricsCommand, 8000)
    if (r.code !== 0) throw Error('仅支持提供 /proc 和 df 的 Linux 主机')
    const data = parseMetrics(r.output, first ? undefined : s.sample)
    s.sample = data
    return data
  } finally {
    s.sampling = false
  }
}

export async function forward(s, localPort, port, confirm) {
  if (s.tunnels.size >= 16) throw Error('每个终端最多开启 16 个转发')
  if (
    !Number.isInteger(localPort) ||
    localPort < 0 ||
    localPort > 65535 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error('端口范围无效')
  if (
    !(await confirm(
      '开启本机 SSH 端口转发？',
      '127.0.0.1:' +
        (localPort || '自动分配') +
        ' → ' +
        target(s) +
        ' 上的 127.0.0.1:' +
        port +
        '\n本机其他程序也可访问该端口。',
      '开启',
    ))
  )
    return
  if (s.closed) throw Error('终端已断开')
  const sockets = new Set(),
    id = randomUUID()
  let stopped = false
  const server = net.createServer((socket) => {
    sockets.add(socket)
    let stream
    socket
      .on('error', () => socket.destroy())
      .on('close', () => {
        sockets.delete(socket)
        stream?.destroy()
      })
    try {
      s.client.forwardOut(
        '127.0.0.1',
        socket.remotePort,
        '127.0.0.1',
        port,
        (error, ch) => {
          if (error) return socket.destroy()
          if (stopped || socket.destroyed) return ch.destroy()
          stream = ch
          ch.on('error', () => socket.destroy()).on('close', () =>
            socket.destroy(),
          )
          socket.pipe(ch).pipe(socket)
        },
      )
    } catch {
      socket.destroy()
    }
  })
  function stop() {
    stopped = true
    s.tunnels.delete(id)
    for (const socket of sockets) socket.destroy()
    server.close()
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(localPort, '127.0.0.1', resolve)
  })
  server.on('error', stop)
  if (s.closed) {
    stop()
    throw Error('终端已断开')
  }
  const info = { id, local: server.address().port, port }
  s.tunnels.set(id, { info, stop })
  return info
}

// Interactive input is scoped to the selected PTYs, including duplicate hosts.
export async function broadcast(sessions, { ids, text, enter }, confirm) {
  if (
    !Array.isArray(ids) ||
    ids.length < 2 ||
    ids.length > 20 ||
    new Set(ids).size !== ids.length ||
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 2048 ||
    /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(text)
  )
    throw Error('请选择 2–20 个不同终端，输入单行文本')
  const list = ids.map((id) => sessions.get(id))
  function validate() {
    if (
      list.some(
        (s, i) =>
          !s ||
          s.kind !== 'terminal' ||
          s.closed ||
          s.stream.destroyed ||
          sessions.get(ids[i]) !== s,
      )
    )
      throw Error('目标终端已变更，未发送')
  }
  validate()
  if (
    !(await confirm(
      enter ? '广播文本并发送回车？' : '同步填入，不发送回车？',
      list
        .map((s) => s.host.name + ' · ' + target(s) + ' · ' + s.id.slice(0, 6))
        .join('\n') +
        '\n\n' +
        JSON.stringify(text) +
        '\n\n会追加到各终端当前输入位置。请检查已有输入、提示符和前台程序。',
      enter ? '发送并回车' : '同步填入',
    ))
  )
    return false
  validate()
  let count = 0
  for (const s of list) {
    try {
      s.stream.write(text + (enter ? '\r' : ''))
      count++
    } catch {
      throw Error('已写入 ' + count + ' 个终端后中断，请逐个核对')
    }
  }
  return true
}
