import { createInterface } from 'node:readline'
for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id } = JSON.parse(line)
  if (id == null) continue
  const result =
    method === 'initialize'
      ? {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'fixture', version: '1' },
        }
      : method === 'tools/list'
        ? { tools: [{ name: 'status', inputSchema: { type: 'object' } }] }
        : { content: [{ type: 'text', text: 'fixture-ok' }] }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
}
