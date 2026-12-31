import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { diffLines } from 'diff'
import { snapshot } from './editor.mjs'
import { prepare, remote, filename } from './ssh.mjs'

function current(s, d) {
  if (
    s.closed ||
    !s.local ||
    !s.remote ||
    s.local.token !== d.local ||
    s.remote.token !== d.remote
  )
    throw Error('目录已变化，请重新预览')
}
export async function compareText(s, d) {
  current(s, d)
  const name = filename(d.name)
  if (
    ![s.local, s.remote].every((v) =>
      v.files.some((f) => f.name === name && !f.dir),
    )
  )
    throw Error('两侧都需要有同名普通文件')
  const file = path.join(s.local.base, name),
    target = path.posix.join(s.remote.base, name)
  if (
    (await fs.realpath(file)) !== file ||
    (await remote(s, 'realpath', target)) !== target
  )
    throw Error('路径已变化')
  const handle = await fs.open(
    file,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0),
  )
  let left
  try {
    const st = await handle.stat()
    if (!st.isFile() || st.size > 524288) throw Error('仅支持 512 KiB 以内文本')
    left = Buffer.alloc(st.size)
    let pos = 0
    while (pos < st.size) {
      const { bytesRead } = await handle.read(left, pos, st.size - pos, pos)
      if (!bytesRead) throw Error('源文件已变化')
      pos += bytesRead
    }
  } finally {
    await handle.close()
  }
  const { bytes: right } = await snapshot(s, target)
  current(s, d)
  if (left.includes(0)) throw Error('请选择 UTF-8 文本')
  if (left.equals(right)) return []
  const decode = (b) =>
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b)
  const chunks = diffLines(decode(left), decode(right), {
    timeout: 1000,
    maxEditLength: 3000,
  })
  if (!chunks) throw Error('差异过多，请下载后比较')
  return chunks.map((c) => ({
    kind: c.added ? 'add' : c.removed ? 'remove' : 'same',
    text: c.value,
  }))
}
async function destination(s, up, entry) {
  try {
    return up
      ? await remote(s, 'lstat', entry.remote)
      : await fs.lstat(entry.local)
  } catch (e) {
    if (e.code === (up ? 2 : 'ENOENT')) return null
    throw e
  }
}
// Reuse the transfer manifest, but traverse matching folders to find missing children.
export async function preview(s, d) {
  current(s, d)
  if (!['local', 'remote'].includes(d.side)) throw Error('同步方向无效')
  const up = d.side === 'local',
    target = up ? 'remote' : 'local'
  const view = Object.create(s)
  view[target] = { ...s[target], files: [] }
  const roots = await prepare(view, {
    sync: true,
    ...d,
    names: s[d.side].files.map((f) => f.name),
  })
  const items = [],
    jobs = []
  let existing = 0,
    skipped = 0,
    total = 0
  for (const job of roots) {
    const entries = [],
      blocked = new Set()
    skipped += job.skipped
    for (const entry of job.entries) {
      current(s, d)
      const rel = path.posix.relative(s.remote.base, entry.remote)
      if (
        blocked.has(path.posix.dirname(rel)) ||
        /^\.shuttle-.*\.(part|bak)$/.test(path.posix.basename(rel))
      ) {
        blocked.add(rel)
        skipped++
        continue
      }
      const dest = await destination(s, up, entry)
      if (dest) {
        if (entry.dir && dest.isDirectory()) continue
        if (entry.dir) blocked.add(rel)
        if (!entry.dir && dest.isFile()) existing++
        else skipped++
        continue
      }
      entries.push(entry)
      items.push({
        name: rel,
        dir: entry.dir,
        size: entry.dir ? 0 : entry.size,
      })
    }
    if (entries.length) {
      job.sync = true
      job.entries = entries
      job.total = entries.reduce((sum, e) => sum + (e.dir ? 0 : e.size), 0)
      jobs.push(job)
      total += job.total
    }
  }
  current(s, d)
  const key = randomUUID()
  s.syncPlan = { key, local: d.local, remote: d.remote, jobs, total, up }
  return { key, items, total, existing, skipped, up }
}
export async function approveSync(s, key, confirm) {
  const plan = s.syncPlan
  if (!plan || plan.key !== key || !plan.jobs.length)
    throw Error('计划已失效，请重新预览')
  current(s, plan)
  s.syncPlan = null
  if (
    !(await confirm(
      '同步缺失项？',
      s.host.name +
        '\n' +
        s.local.base +
        (plan.up ? ' → ' : ' ← ') +
        s.remote.base +
        '\n' +
        plan.total.toLocaleString() +
        ' 字节。不会删除或覆盖已有文件。',
      '开始同步',
    ))
  )
    return
  current(s, plan)
  for (const job of plan.jobs)
    for (const entry of job.entries)
      if (await destination(s, plan.up, entry))
        throw Error('目标已变化，请重新预览')
  current(s, plan)
  return plan.jobs
}
