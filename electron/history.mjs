import { randomUUID, createHash } from 'node:crypto'

// Binding includes endpoints, not just mutable profile IDs.
export function archiveKey(host, agent, model) {
  const scope = [
    host.id,
    host.address,
    host.port,
    host.user,
    agent.kind,
    agent.id,
    model.id,
    model.base,
    model.model,
  ]
  return (
    'history:' +
    createHash('sha256').update(JSON.stringify(scope)).digest('hex')
  )
}
export function archive(store, scope, request) {
  const { read, write, seal, unseal } = store
  const { host, agent, model } = scope
  const id = archiveKey(host, agent, model)
  const row = read(id)
  let entries = row ? JSON.parse(unseal(row)) : []
  const { op, key, messages } = request
  if (op === 'restore') {
    const entry = entries.find((e) => e.key === key)
    if (!entry) throw Error('未找到对话')
    return entry.messages
  }
  if (op === 'save') {
    if (entries.length >= 30) throw Error('已有 30 份存档，请先删除旧存档')
    const clean = messages
      .filter(
        (m) =>
          ['user', 'assistant'].includes(m.role) &&
          typeof m.content === 'string' &&
          m.content.trim(),
      )
      .map(({ role, content }) => ({ role, content }))
    if (!clean.length || Buffer.byteLength(JSON.stringify(clean)) > 256 * 1024)
      throw Error('对话为空或超过 256 KiB')
    entries.unshift({ key: randomUUID(), time: Date.now(), messages: clean })
  } else if (op === 'delete') entries = entries.filter((e) => e.key !== key)
  else if (op !== 'list') throw Error('未知操作')
  if (op !== 'list')
    write('history', {
      id,
      host: host.id,
      agent: agent.id,
      model: model.id,
      encrypted: seal(JSON.stringify(entries)),
    })
  return entries.map((e) => ({
    key: e.key,
    time: e.time,
    title: e.messages[0].content.slice(0, 48),
  }))
}
