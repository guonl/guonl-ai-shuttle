import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const running = new Set()
export function checkpointKey(s, job) {
  const h = s.host
  return (
    'part:' +
    createHash('sha256')
      .update(
        JSON.stringify([
          h.id,
          h.address,
          h.port,
          h.user,
          h.jump || '',
          job.local,
          job.remote,
          job.up,
        ]),
      )
      .digest('hex')
  )
}

// A checkpoint only references an application-generated sibling file.
// Verify the actual bytes on both sides before appending.
export async function copyFile(s, job, update, remote) {
  const { local, remote: target, up, ctrl } = job
  const id = checkpointKey(s, job)
  if (running.has(id)) throw Error('该文件正在传输')
  running.add(id)
  let file,
    handle,
    owned = false,
    complete = false,
    offset = 0
  const saved = job.verify ? null : s.parts.get(id)
  const token = saved?.token || randomUUID()
  const api = up ? path.posix : path
  const temp = api.join(
    api.dirname(up ? target : local),
    '.shuttle-' + token + '.part',
  )
  const localFile = up || job.verify ? local : temp,
    remoteFile = up && !job.verify ? temp : target
  const remove = () =>
    up ? remote(s, 'unlink', temp) : fs.promises.unlink(temp)
  async function close() {
    const closing = []
    if (file) {
      closing.push(file.close())
      file = null
    }
    if (handle) {
      closing.push(remote(s, 'close', handle))
      handle = null
    }
    await Promise.all(closing)
  }
  try {
    if (
      (await fs.promises.realpath(path.dirname(local))) !==
        path.dirname(local) ||
      (await remote(s, 'realpath', path.posix.dirname(target))) !==
        path.posix.dirname(target)
    )
      throw Error('目录已变化')
    const stat = up
      ? await fs.promises.lstat(local)
      : await remote(s, 'lstat', target)
    const stamp = up ? stat.mtimeMs : stat.mtime
    if (
      !stat.isFile() ||
      job.total !== stat.size ||
      (job.stamp !== undefined && job.stamp !== stamp) ||
      (saved && (saved.size !== stat.size || saved.stamp !== stamp))
    )
      throw Error('源文件有变化，请放弃断点后重新选择')
    if (job.verify) {
      const dest = up
        ? await remote(s, 'lstat', target)
        : await fs.promises.lstat(local)
      if (!dest.isFile() || dest.size !== stat.size)
        throw Error('已传文件发生变化')
      offset = stat.size
    }
    if (saved) {
      const partial = up
        ? await remote(s, 'lstat', temp)
        : await fs.promises.lstat(temp)
      if (
        !partial.isFile() ||
        partial.size > stat.size ||
        (!up && partial.nlink !== 1)
      )
        throw Error('临时文件异常，请放弃断点')
      offset = partial.size
    }
    const C = fs.constants
    const flags =
      (up || job.verify
        ? C.O_RDONLY
        : saved
          ? C.O_RDWR
          : C.O_RDWR | C.O_CREAT | C.O_EXCL) | (C.O_NOFOLLOW || 0)
    file = await fs.promises.open(localFile, flags, 0o600)
    handle = await remote(
      s,
      'open',
      remoteFile,
      up && !job.verify ? (saved ? 'r+' : 'wx') : 'r',
      { mode: 0o600 },
    )
    owned = !job.verify
    if (!saved && !job.verify)
      s.parts.set(id, { token, size: stat.size, stamp })
    const chunk = Buffer.alloc(256 * 1024),
      other = Buffer.alloc(chunk.length)
    async function readBlock(localSide, buf, pos, len) {
      for (let n = 0; n < len;) {
        ctrl.signal.throwIfAborted()
        const count = localSide
          ? (await file.read(buf, n, len - n, pos + n)).bytesRead
          : await remote(s, 'read', handle, buf, n, len - n, pos + n)
        if (!count) throw Error('读取期间文件发生变化')
        n += count
      }
    }
    for (let pos = 0; pos < offset;) {
      const len = Math.min(chunk.length, offset - pos)
      await readBlock(true, chunk, pos, len)
      await readBlock(false, other, pos, len)
      if (!chunk.subarray(0, len).equals(other.subarray(0, len)))
        throw Error('断点内容不一致，请放弃断点后重传')
      pos += len
      update('校验中', pos, offset)
    }
    if (job.verify) return
    while (offset < stat.size) {
      const len = Math.min(chunk.length, stat.size - offset)
      await readBlock(up, chunk, offset, len)
      ctrl.signal.throwIfAborted()
      if (up) await remote(s, 'write', handle, chunk, 0, len, offset)
      else
        for (let n = 0; n < len;) {
          const { bytesWritten } = await file.write(
            chunk,
            n,
            len - n,
            offset + n,
          )
          if (!bytesWritten) throw Error('写入失败')
          n += bytesWritten
        }
      offset += len
      update('传输中', offset, stat.size)
    }
    ctrl.signal.throwIfAborted()
    const a = await file.stat(),
      b = await remote(s, 'fstat', handle)
    if (
      a.size !== stat.size ||
      b.size !== stat.size ||
      (up ? a.mtimeMs : b.mtime) !== stamp
    )
      throw Error('传输期间文件有变化')
    await close()
    ctrl.signal.throwIfAborted()
    if (up) await remote(s, 'rename', temp, target)
    else {
      await fs.promises.link(temp, local)
      await remove().catch(() => {})
    }
    complete = true
    s.parts.delete(id)
    update('完成', offset, stat.size)
  } finally {
    await close().catch(() => {})
    running.delete(id)
    if (!complete && owned && ctrl.signal.aborted && !s.closed && !job.pause) {
      await remove().catch(() => {})
      s.parts.delete(id)
    }
  }
}
