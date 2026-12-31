import { validateSkills } from './skills.mjs'
import {
  randomBytes,
  randomUUID,
  scrypt,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto'
import { promisify } from 'node:util'
import { endpoint } from './agent.mjs'
import { route } from './ssh.mjs'
const magic = Buffer.from('SHUTTLE1')
const derive = promisify(scrypt)
const limit = 8 * 1024 * 1024
async function key(password, salt) {
  if (
    typeof password !== 'string' ||
    password.length < 10 ||
    password.length > 512
  )
    throw Error('备份密码需为 10 至 512 个字符')
  return derive(password, salt, 32, {
    N: 65536,
    r: 8,
    p: 1,
    maxmem: 128 * 1024 * 1024,
  })
}
export async function encode(data, password) {
  const salt = randomBytes(16),
    iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', await key(password, salt), iv)
  const payload = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ])
  const file = Buffer.concat([magic, salt, iv, cipher.getAuthTag(), payload])
  if (file.length > limit) throw Error('备份超过 8 MiB')
  return file
}
export async function decode(file, password) {
  if (
    file.length > limit ||
    file.length < 53 ||
    !file.subarray(0, 8).equals(magic)
  )
    throw Error('备份格式无效')
  const cipher = createDecipheriv(
    'aes-256-gcm',
    await key(password, file.subarray(8, 24)),
    file.subarray(24, 36),
  )
  cipher.setAuthTag(file.subarray(36, 52))
  try {
    return JSON.parse(
      Buffer.concat([
        cipher.update(file.subarray(52)),
        cipher.final(),
      ]).toString(),
    )
  } catch {
    throw Error('密码错误或备份已损坏')
  }
}
export function collect({ hosts, models, agents }, read, unseal, include) {
  const exportItem = ({ key, saved, ...item }) => ({
    ...item,
    requiresKey: !!key,
    password: include && saved && !key ? unseal(read(item.id)) : undefined,
  })
  return {
    hosts: hosts.map(exportItem),
    models: models.map(exportItem),
    agents: agents.map(
      ({ mcpURL, mcpMode, mcpCommand, mcpArgs, mcpTools, ...a }) => a,
    ),
  }
}
export function restore(data, seal) {
  const ids = new Map(),
    rows = []
  const str = (v, max = 4096) => {
    if (typeof v !== 'string' || v.length > max || v.includes('\0'))
      throw Error('备份字段无效')
    return v
  }
  for (const type of ['host', 'model', 'agent']) {
    const items = data[type + 's']
    if (!Array.isArray(items) || items.length > 1000)
      throw Error('备份条目无效')
    for (const item of items) {
      if (
        !str(item.id, 128) ||
        ids.has(item.id) ||
        item.type !== type ||
        !str(item.name, 256).trim()
      )
        throw Error('备份配置无效')
      ids.set(item.id, randomUUID())
    }
  }
  for (const item of [...data.hosts, ...data.models, ...data.agents]) {
    const { type } = item
    const row = { type, id: ids.get(item.id), name: item.name + ' · 导入' }
    if (type === 'host') {
      if (
        !str(item.user) ||
        !str(item.address) ||
        !Number.isInteger(item.port) ||
        item.port < 1 ||
        item.port > 65535 ||
        (item.jump && !data.hosts.some((h) => h.id === item.jump))
      )
        throw Error('主机配置无效')
      Object.assign(row, {
        user: item.user,
        address: item.address,
        port: item.port,
        dir: str(item.dir || ''),
        env: str(item.env || ''),
        ai: !!item.ai,
        favorite: !!item.favorite,
        key: '',
        jump: ids.get(item.jump) || '',
      })
      if (item.requiresKey) row.name += '（重选私钥）'
    } else if (type === 'model') {
      endpoint(str(item.base))
      if (!str(item.model)) throw Error('模型配置无效')
      for (const k of ['timeout', 'temperature', 'maxTokens'])
        if (item[k] != null && !Number.isFinite(item[k]))
          throw Error('模型参数无效')
      Object.assign(row, {
        base: item.base,
        model: item.model,
        temperature: item.temperature,
        maxTokens: item.maxTokens,
        timeout: Math.min(600, Math.max(5, Math.round(item.timeout || 60))),
      })
    } else {
      if (
        !['terminal', 'sftp'].includes(item.kind) ||
        !data.models.some((m) => m.id === item.modelId)
      )
        throw Error('角色引用无效')
      Object.assign(row, {
        kind: item.kind,
        skills: validateSkills(item.skills),
        modelId: ids.get(item.modelId),
        prompt: str(item.prompt || '', 100000),
        tools: !!item.tools,
        planning: !!item.planning,
        diagnostics: !!item.diagnostics && item.kind === 'terminal',
        rounds: Math.max(1, Math.min(8, Number(item.rounds) || 3)),
      })
    }
    if (type !== 'agent' && item.password && !item.requiresKey)
      row.encrypted = seal(str(item.password, 65536))
    rows.push(row)
  }
  const map = new Map(rows.map((r) => [r.id, r]))
  for (const h of rows.filter((r) => r.type === 'host'))
    route(h, (id) => map.get(id))
  return rows
}
