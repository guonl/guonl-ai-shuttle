import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { remote, filename } from './ssh.mjs'

const limit = 512 * 1024
export async function snapshot(s, file) {
  const stat = await remote(s, 'lstat', file)
  if (!stat.isFile() || stat.size > limit)
    throw Error('仅可编辑 512 KiB 以内的普通文本文件')
  const bytes = Buffer.alloc(stat.size)
  const handle = await remote(s, 'open', file, 'r')
  try {
    let offset = 0
    while (offset < stat.size) {
      const count = await remote(
        s,
        'read',
        handle,
        bytes,
        offset,
        Math.min(32768, stat.size - offset),
        offset,
      )
      if (!count) throw Error('读取期间文件已变化')
      offset += count
    }
    const end = await remote(s, 'fstat', handle)
    if (end.size !== stat.size || end.mtime !== stat.mtime)
      throw Error('读取期间文件已变化')
  } finally {
    await remote(s, 'close', handle)
  }
  if (bytes.includes(0) || bytes.length !== stat.size)
    throw Error('二进制文件或读取期间文件已改变')
  const version = createHash('sha256')
    .update(bytes)
    .update(JSON.stringify([stat.mode, stat.uid, stat.gid, stat.mtime]))
    .digest('hex')
  return { stat, bytes, version }
}
export async function openText(s, { token, name }) {
  if (
    !s.remote ||
    token !== s.remote.token ||
    !s.remote.files.some((f) => !f.dir && f.name === name)
  )
    throw Error('请重新选择远程文件')
  const file = path.posix.join(s.remote.base, filename(name))
  const { version, bytes } = await snapshot(s, file)
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    bytes,
  )
  const crlf = raw.includes('\r\n')
  if (
    raw.replaceAll('\r\n', '').includes('\r') ||
    (crlf && /(^|[^\r])\n/.test(raw))
  )
    throw Error('暂不支持混合换行符或旧式 Mac 换行')
  const key = randomUUID()
  s.editor = { file, key, version, crlf, bom: raw.startsWith('\ufeff') }
  return {
    key,
    file,
    text: raw.replace(/^\ufeff/, '').replaceAll('\r\n', '\n'),
  }
}
export async function saveText(s, { key, text }, confirm) {
  const edit = s.editor
  if (!edit || key !== edit.key || edit.busy)
    throw Error('编辑会话已失效或正在保存')
  const { file, version, crlf, bom } = edit
  const bytes = Buffer.from(
    (bom ? '\ufeff' : '') + (crlf ? text.replaceAll('\n', '\r\n') : text),
  )
  if (bytes.length > limit || bytes.includes(0))
    throw Error('文本无效或超过 512 KiB')
  const dir = path.posix.dirname(file)
  const tmp = path.posix.join(dir, '.shuttle-' + randomUUID() + '.part')
  const backup = path.posix.join(dir, '.shuttle-' + randomUUID() + '.bak')
  let staged = false
  edit.busy = true
  try {
    if (
      !(await confirm(
        '备份并替换远程文件？',
        s.host.name +
          '\n' +
          file +
          '\n原文将保存在同一远端目录：\n' +
          backup +
          '\n替换会创建新文件，扩展属性和 ACL 可能变化。',
        '备份并保存',
      ))
    )
      return
    const before = await snapshot(s, file)
    if (before.version !== version)
      throw Error('远程文件已变化，已阻止覆盖，请复制修改并重新打开')
    if (before.stat.mode & 0o7000) throw Error('不支持替换带特殊权限的文件')
    const options = { flag: 'wx', mode: 0o600 }
    await remote(s, 'writeFile', tmp, bytes, options)
    staged = true
    const stagedFile = await snapshot(s, tmp)
    if (
      !stagedFile.bytes.equals(bytes) ||
      stagedFile.stat.uid !== before.stat.uid ||
      stagedFile.stat.gid !== before.stat.gid
    )
      throw Error('内容或所有者校验失败，未替换原文件')
    await remote(s, 'chmod', tmp, before.stat.mode & 0o777)
    await remote(s, 'writeFile', backup, before.bytes, options)
    if (!(await snapshot(s, backup)).bytes.equals(before.bytes))
      throw Error('备份校验失败')
    if ((await snapshot(s, file)).version !== version || s.editor !== edit)
      throw Error('保存期间文件或会话已变化，未替换原件')
    await remote(s, 'ext_openssh_rename', tmp, file)
    staged = false
    s.editor = null
    return backup
  } finally {
    edit.busy = false
    if (staged && !s.closed) await remote(s, 'unlink', tmp).catch(() => {})
  }
}
