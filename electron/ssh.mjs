import { copyFile, checkpointKey } from './resume.mjs'
import ssh2 from 'ssh2'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'

export function route(host, lookup) {
  const seen = new Set([host.id]),
    hops = []
  while (host.jump) {
    if (seen.has(host.jump) || hops.length >= 4)
      throw Error('跳板机配置成环或超过四级')
    seen.add(host.jump)
    host = lookup(host.jump)
    if (!host) throw Error('跳板机不存在')
    hops.unshift(host)
  }
  return hops
}
export async function connect(host, kind, verify, send, hops = []) {
  const links = []
  let sock
  try {
    for (const [i, hop] of hops.entries()) {
      const link = await dial(hop, 'jump', verify, () => {}, sock)
      links.push(link)
      const next = hops[i + 1] || host
      sock = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('跳板机转发超时')), 20000)
        link.client.forwardOut(
          '127.0.0.1',
          0,
          next.address,
          Number(next.port),
          (err, stream) => {
            clearTimeout(timer)
            if (err) reject(err)
            else resolve(stream)
          },
        )
      })
    }
    return await dial(host, kind, verify, send, sock, links)
  } catch (e) {
    for (const link of links.reverse()) link.close()
    throw e
  }
}
function dial(host, kind, verify, send, sock, links = []) {
  const client = new ssh2.Client()
  const session = {
    client,
    kind,
    host,
    id: randomUUID(),
    jobs: [],
    tunnels: new Map(),
    parts: new Map(),
    retries: new Map(),
    closed: false,
  }
  const event = (type, data) => send({ id: session.id, type, data })
  session.close = () => {
    if (session.closed) return
    session.closed = true
    session.abort?.abort()
    for (const job of session.jobs) job.ctrl.abort()
    for (const tunnel of session.tunnels.values()) tunnel.stop()
    client.end()
    for (const link of links) link.close()
    event('closed', session.error || '连接已关闭')
  }
  return new Promise((resolve, reject) => {
    const fail = (e) => {
      session.error = e.message
      reject(e)
      session.close()
    }
    client
      .on('error', fail)
      .on('close', () => fail(new Error(session.error || '连接已断开')))
    client.once('ready', () => {
      if (kind === 'jump') return resolve(session)
      const opened = (err, stream) => {
        if (err) return fail(err)
        stream.on('error', fail).on('close', session.close)
        session.stream = stream
        if (kind === 'terminal') {
          stream.pause()
          stream.on('data', (chunk) => {
            session.pending += chunk.length
            if (session.pending > 262144) stream.pause()
            event('output', chunk)
          })
          session.pending = 0
        }
        resolve(session)
      }
      if (kind === 'terminal')
        client.shell({ term: 'xterm-256color', cols: 100, rows: 30 }, opened)
      else client.sftp(opened)
    })
    client.connect({
      sock,
      host: host.address,
      port: Number(host.port),
      username: host.user,
      ...(host.key
        ? {
            privateKey: fs.readFileSync(host.key),
            passphrase: host.password || undefined,
          }
        : { password: host.password }),
      keepaliveInterval: 15000,
      readyTimeout: 45000,
      hostVerifier: (key, cb) => {
        const fingerprint =
          'SHA256:' +
          createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
        Promise.resolve(verify(host, fingerprint)).then(
          (ok) => cb(!!ok),
          () => cb(false),
        )
      },
    })
  })
}
export function remote(s, method, ...args) {
  return new Promise((resolve, reject) =>
    s.stream[method](...args, (err, result) =>
      err ? reject(err) : resolve(result),
    ),
  )
}
export function filename(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    value === '.' ||
    value === '..' ||
    /[\\/\x00-\x1f]/.test(value) ||
    (process.platform === 'win32' && /[:*?"<>|]|[. ]$/.test(value))
  )
    throw Error('无效文件名')
  return value
}
export async function list(s, side, dir) {
  const local = side === 'local'
  if (local && !s.localRoot) throw Error('请先选择本地目录')
  const base = local
    ? await fs.promises.realpath(dir || s.localRoot)
    : await remote(s, 'realpath', dir || s.host.dir || '.')
  if (
    local &&
    base !== s.localRoot &&
    !base.startsWith(path.join(s.localRoot, path.sep))
  )
    throw Error('请重新选择本地目录')
  const rows = local
    ? await fs.promises.readdir(base, { withFileTypes: true })
    : await remote(s, 'readdir', base)
  const files = []
  for (const item of rows) {
    const name = local ? item.name : item.filename
    try {
      filename(name)
    } catch {
      continue
    }
    if (/^\.shuttle-[0-9a-f-]+\.part$/.test(name)) continue
    const stat = local ? item : item.attrs
    if (!stat.isDirectory() && !stat.isFile()) continue
    files.push({
      name,
      dir: stat.isDirectory(),
      size: local ? undefined : stat.size,
    })
  }
  if (local)
    for (let i = 0; i < files.length; i += 32)
      await Promise.all(
        files.slice(i, i + 32).map(async (f) => {
          if (!f.dir)
            try {
              f.size = (await fs.promises.lstat(path.join(base, f.name))).size
            } catch {}
        }),
      )
  files.sort(
    (a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
  )
  const view = {
    base,
    files,
    token: randomUUID(),
    parent: local
      ? base === s.localRoot
        ? ''
        : path.dirname(base)
      : path.posix.dirname(base),
  }
  s[side] = view
  return view
}

export function plan(s, { local, remote: token, side, names }) {
  if (
    !s.local ||
    !s.remote ||
    s.local.token !== local ||
    s.remote.token !== token ||
    !['local', 'remote'].includes(side)
  )
    throw Error('目录已改变，请刷新')
  const up = side === 'local'
  const source = new Set(s[side].files.map((f) => f.name))
  const existing = new Set(s[up ? 'remote' : 'local'].files.map((f) => f.name))
  return [...new Set(names)].map((name) => {
    if (!source.has(filename(name))) throw Error('文件不在当前列表中')
    return {
      id: randomUUID(),
      name,
      up,
      local: path.join(s.local.base, name),
      remote: path.posix.join(s.remote.base, name),
      directory: s[side].files.find((f) => f.name === name).dir,
      conflict: existing.has(name),
    }
  })
}
// Freeze a directory manifest before asking for approval. Never follow links.
export async function prepare(s, request) {
  const jobs = plan(s, request)
  let count = 0
  for (const job of jobs) {
    if (
      job.directory &&
      !request.sync &&
      s.parts.get(checkpointKey(s, job))?.tree
    )
      job.conflict = false
    if (job.conflict) continue
    job.entries = []
    job.total = 0
    job.skipped = 0
    async function visit(local, target, depth) {
      if (depth > 64 || ++count > 10000)
        throw Error('目录超过 64 层或 10000 项，请分批传输')
      if (
        s.closed ||
        s.local?.token !== request.local ||
        s.remote?.token !== request.remote
      )
        throw Error('连接或目录已改变')
      const stat = job.up
        ? await fs.promises.lstat(local)
        : await remote(s, 'lstat', target)
      if (!stat.isDirectory() && !stat.isFile()) {
        if (!depth) throw Error('文件类型发生变化')
        job.skipped++
        return
      }
      if (depth === 0 && job.directory !== stat.isDirectory())
        throw Error('源条目发生变化')
      job.entries.push({
        local,
        remote: target,
        dir: stat.isDirectory(),
        size: stat.size,
        stamp: job.up ? stat.mtimeMs : stat.mtime,
      })
      if (stat.isFile()) {
        job.total += stat.size
        return
      }
      const rows = job.up
        ? await fs.promises.readdir(local)
        : (await remote(s, 'readdir', target)).map((r) => r.filename)
      for (const name of rows.sort()) {
        if (name === '.' || name === '..') continue
        filename(name)
        await visit(
          path.join(local, name),
          path.posix.join(target, name),
          depth + 1,
        )
      }
    }
    await visit(job.local, job.remote, 0)
  }
  return jobs
}

const activeTrees = new Set()
async function transferTree(s, job, update) {
  const key = checkpointKey(s, job)
  if (activeTrees.has(key)) throw Error('该目录正在传输')
  activeTrees.add(key)
  try {
    const tree = createHash('sha256')
      .update(
        JSON.stringify(
          job.entries.map((e) => [
            e.remote,
            e.dir,
            e.dir ? null : e.size,
            e.dir ? null : e.stamp,
          ]),
        ),
      )
      .digest('hex')
    const saved = job.sync ? null : s.parts.get(key)
    if (saved && saved.tree !== tree)
      throw Error('目录清单已改变，请放弃旧断点并重新预览同步')
    let done = 0
    for (const [index, entry] of job.entries.entries()) {
      job.ctrl.signal.throwIfAborted()
      const verify = index < (saved?.next || 0)
      const localParent = path.dirname(entry.local),
        remoteParent = path.posix.dirname(entry.remote)
      if (
        (await fs.promises.realpath(localParent)) !== localParent ||
        (await remote(s, 'realpath', remoteParent)) !== remoteParent
      )
        throw Error('父目录已变化')
      if (entry.dir) {
        if (verify) {
          const stat = job.up
            ? await remote(s, 'lstat', entry.remote)
            : await fs.promises.lstat(entry.local)
          if (!stat.isDirectory()) throw Error('目标目录已变化')
        } else if (job.up)
          await remote(s, 'mkdir', entry.remote, { mode: 0o700 })
        else await fs.promises.mkdir(entry.local, { mode: 0o700 })
      } else {
        const child = {
          ...entry,
          total: entry.size,
          ctrl: job.ctrl,
          up: job.up,
          verify,
        }
        Object.defineProperty(child, 'pause', { get: () => job.pause })
        await copyFile(
          s,
          child,
          (state, bytes) =>
            update(
              state === '校验中' ? '校验中' : '传输中',
              done + bytes,
              job.total,
            ),
          remote,
        )
        done += entry.size
      }
      if (!job.sync && !verify)
        s.parts.set(key, {
          tree,
          next: index + 1,
          pending:
            job.entries[index + 1] && !job.entries[index + 1].dir
              ? checkpointKey(s, { ...job.entries[index + 1], up: job.up })
              : undefined,
        })
    }
    if (!job.sync) s.parts.delete(key)
    update('完成', done, job.total)
  } finally {
    activeTrees.delete(key)
  }
}

async function transfer(s, job, update) {
  const { up, local, remote: target, ctrl } = job
  const stat = up
    ? await fs.promises.lstat(local)
    : await remote(s, 'lstat', target)
  if (job.size !== undefined && job.size !== stat.size)
    throw Error('源文件大小已改变')
  if (!stat.isFile()) throw Error('仅允许普通文件')
  ctrl.signal.throwIfAborted()
  const tmp = (up ? path.posix : path).join(
    (up ? path.posix : path).dirname(up ? target : local),
    '.shuttle-' + randomUUID() + '.part',
  )
  const src = up
    ? fs.createReadStream(local, {
        flags: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0),
      })
    : s.stream.createReadStream(target)
  const opts = { flags: 'wx', mode: 0o600 }
  const dst = up
    ? s.stream.createWriteStream(tmp, opts)
    : fs.createWriteStream(tmp, opts)
  let count = 0,
    last = 0
  const meter = new Transform({
    transform(chunk, _, cb) {
      count += chunk.length
      if (Date.now() - last > 150) {
        update('传输中', count, stat.size)
        last = Date.now()
      }
      cb(null, chunk)
    },
  })
  let created = false
  dst.once('open', () => {
    created = true
  })
  try {
    await pipeline(src, meter, dst, { signal: ctrl.signal })
    if (count !== stat.size) throw Error('源文件大小发生变化')
    ctrl.signal.throwIfAborted()
    if (up) await remote(s, 'rename', tmp, target)
    else await fs.promises.link(tmp, local)
    update('完成', count, count)
  } finally {
    if (created) {
      if (up && !s.closed) await remote(s, 'unlink', tmp).catch(() => {})
      if (!up) await fs.promises.unlink(tmp).catch(() => {})
    }
  }
}
export async function enqueue(s, items, notify) {
  const tasks = []
  for (const item of items) {
    if (item.conflict) continue
    let resolve
    tasks.push(
      new Promise((done) => {
        resolve = done
      }),
    )
    const job = {
      ...item,
      ctrl: new AbortController(),
      notify,
      resolve,
      active: false,
    }
    s.jobs.push(job)
    notify({
      id: item.id,
      name: item.name,
      up: item.up,
      status: '等待',
      resumable: !!item.entries && !item.sync,
    })
  }
  pump(s)
  await Promise.all(tasks)
}
function pump(s) {
  while (s.jobs.filter((j) => j.active).length < 3) {
    const job = s.jobs.find((j) => !j.active)
    if (!job) return
    job.active = true
    void runJob(s, job).finally(() => {
      s.jobs.splice(s.jobs.indexOf(job), 1)
      job.resolve()
      pump(s)
    })
  }
}
async function runJob(s, job) {
  const resumable = !!job.entries && !job.sync
  let last = 0
  const update = (status, bytes, total) => {
    if (bytes !== undefined) last = bytes
    job.notify({
      id: job.id,
      name: job.name,
      up: job.up,
      status,
      bytes: last,
      total: total ?? job.total,
      resumable,
    })
  }
  try {
    job.ctrl.signal.throwIfAborted()
    if (job.entries && !job.directory) await copyFile(s, job, update, remote)
    else if (job.entries) await transferTree(s, job, update)
    else await transfer(s, job, update)
    s.retries.delete(job.id)
  } catch (e) {
    if (resumable && (!job.ctrl.signal.aborted || job.pause))
      s.retries.set(job.id, job)
    update(
      job.pause
        ? '已暂停'
        : job.ctrl.signal.aborted
          ? '已取消'
          : '失败 · ' + e.message,
    )
  }
}

// Use only OS-provided paths from the drop, never expand the local browser's root.
export async function dropped(s, paths, token) {
  if (
    !s.remote ||
    token !== s.remote.token ||
    !paths.length ||
    paths.length > 1000
  )
    throw Error('请检查拖入项目和远程目录')
  const parent = path.dirname(paths[0])
  if (paths.some((p) => !path.isAbsolute(p) || path.dirname(p) !== parent))
    throw Error('请从同一目录拖入文件')
  const base = await fs.promises.realpath(parent)
  const files = []
  for (const p of paths) {
    const stat = await fs.promises.lstat(p)
    if (!stat.isFile() && !stat.isDirectory())
      throw Error('不支持拖入链接或特殊文件')
    files.push({ name: filename(path.basename(p)), dir: stat.isDirectory() })
  }
  const view = Object.create(s)
  view.local = { base, files, token: randomUUID() }
  const jobs = await prepare(view, {
    local: view.local.token,
    remote: token,
    side: 'local',
    names: files.map((f) => f.name),
  })
  return { base, jobs }
}
