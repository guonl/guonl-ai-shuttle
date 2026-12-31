import { parse } from 'csv-parse/sync'
import { randomUUID } from 'node:crypto'

export function importHosts(text, existing) {
  const aliases = {
    名称: 'name',
    地址: 'address',
    端口: 'port',
    用户名: 'user',
    分组: 'env',
    目录: 'dir',
  }
  const rows = parse(text, {
    bom: true,
    record_delimiter: ['\r\n', '\n', '\r'],
    trim: true,
    skip_empty_lines: true,
    max_record_size: 4096,
  })
  const header = (rows.shift() || []).map((k) =>
    Object.hasOwn(aliases, k) ? aliases[k] : k,
  )
  if (
    !['name', 'address', 'user'].every((k) => header.includes(k)) ||
    new Set(header).size !== header.length ||
    header.some(
      (k) => !['name', 'address', 'user', 'port', 'env', 'dir'].includes(k),
    )
  )
    throw Error(
      'CSV 表头需包含 name,address,user，可选 port,env,dir。请移除密码等其他字段。',
    )
  if (!rows.length || rows.length > 1000) throw Error('请提供 1 到 1000 台主机')
  const key = (h) => JSON.stringify([h.address.toLowerCase(), h.port, h.user])
  const seen = new Set(existing.map(key)),
    hosts = []
  for (const [i, row] of rows.entries()) {
    const {
      name,
      address,
      user,
      port = '',
      env = '',
      dir = '',
    } = Object.fromEntries(header.map((k, j) => [k, row[j].trim()]))
    if (
      !name ||
      !user ||
      !address ||
      /\s/.test(address) ||
      row.some((v) => v.length > 256 || /[\x00-\x1f]/.test(v)) ||
      !/^\d{1,5}$/.test(port || '22') ||
      +(port || 22) < 1 ||
      +port > 65535
    )
      throw Error('第 ' + (i + 1) + ' 条主机记录无效，未导入')
    const h = {
      type: 'host',
      id: randomUUID(),
      name,
      address,
      user,
      port: Number(port || 22),
      env,
      dir,
      ai: false,
      key: '',
      jump: '',
    }
    if (!seen.has(key(h))) hosts.push(h)
    seen.add(key(h))
  }
  return { hosts, skipped: rows.length - hosts.length }
}
export function capture(rec, chunk, now = Date.now()) {
  const elapsed = now - rec.start
  if (
    rec.bytes + chunk.length > 2 * 1024 * 1024 ||
    rec.frames.length >= 30000 ||
    elapsed > 3600000
  )
    return false
  rec.frames.push([Math.max(0, elapsed), chunk.toString('base64')])
  rec.bytes += chunk.length
  return true
}
