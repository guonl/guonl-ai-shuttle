import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { importHosts, capture } from '../electron/library.mjs'
import { parseMetrics } from '../electron/operations.mjs'
import { mcpSettings, withMcp } from '../electron/mcp.mjs'
import { runAgent } from '../electron/agent.mjs'

test('CSV import with BOM, quoted labels, duplicate and invalid records', () => {
  const { hosts, skipped } = importHosts(
    '\ufeff名称,地址,用户名,端口,分组\r\n"demo,one",Host,alice,,dev/api\r\nother,host,alice,22,prod\nextra,host,bob,23,dev',
    [{ address: 'Host', port: 23, user: 'bob' }],
  )
  assert.equal(hosts.length, 1)
  assert.equal(skipped, 2)
  assert.equal(hosts[0].name, 'demo,one')
  assert.equal(hosts[0].ai, false)
  assert.equal(hosts[0].port, 22)
  for (const text of [
    'name,address,user,password\nx,a,b,c',
    'name,address,user,port\nx,a,b,65536',
    'name,address,user\na,b,c\nx,,z',
  ])
    assert.throws(() => importHosts(text, []))
})
test('output recording preserves byte boundaries and enforces caps', () => {
  const rec = { frames: [], start: 1000, bytes: 0 }
  const chunk = Buffer.from('中文\x1b[0m')
  assert.ok(capture(rec, chunk.subarray(0, 1), 1010))
  assert.ok(capture(rec, chunk.subarray(1), 1090))
  assert.deepEqual(
    Buffer.concat(rec.frames.map((f) => Buffer.from(f[1], 'base64'))),
    chunk,
  )
  assert.deepEqual(
    rec.frames.map((f) => f[0]),
    [10, 90],
  )
  assert.equal(capture(rec, Buffer.alloc(2097152), 1100), false)
  assert.equal(capture(rec, chunk, 3601001), false)
  assert.equal(rec.frames.length, 2)
})
test('network and disk rates tolerate missing and reset counters', () => {
  const base = 'cpu  10 1 2 50\n100\n50\n/dev/sda 100 20 80 20% /\n'
  const first = parseMetrics(base + 'NET 100 200\nIO 200 300', null, 0)
  assert.deepEqual(first.rates, {})
  const next = parseMetrics(
    base + 'NET 120 240\nIO 400 10\n1 15.2 1.1 system worker',
    first,
    2000,
  )
  assert.deepEqual(next.rates, { rx: 10, tx: 20, read: 100 })
  assert.equal(next.processes[0].name, 'system worker')
  assert.deepEqual(parseMetrics(base, next, 3000).rates, {})
})
test('MCP transport, scoped tool discovery and independent consent gates', async (t) => {
  for (const mcpURL of [
    'http://example.org/mcp',
    'https://a:b@host/mcp',
    'https://example.org/?token=x',
    'file:///tmp',
  ])
    assert.throws(() => mcpSettings({ mcpURL }))
  let calls = 0
  const received = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end()
    let raw = ''
    for await (const chunk of req) raw += chunk
    const q = JSON.parse(raw)
    res.setHeader('content-type', 'application/json')
    if (req.url === '/chat/completions') {
      received.push(q)
      const message =
        q.messages.at(-1).role === 'tool'
          ? { role: 'assistant', content: 'complete' }
          : {
              role: 'assistant',
              tool_calls: [
                {
                  id: '1',
                  type: 'function',
                  function: { name: 'mcp_0', arguments: '{"query":"demo"}' },
                },
              ],
            }
      return res.end(JSON.stringify({ choices: [{ message }] }))
    }
    if (req.headers.authorization !== 'Bearer fixture')
      return res.writeHead(403).end()
    let result
    if (q.method === 'initialize')
      result = {
        protocolVersion: q.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'mock', version: '1' },
      }
    else if (q.method === 'tools/list')
      result = {
        tools: ['allowed', 'other'].map((name) => ({
          name,
          inputSchema: { type: 'object' },
        })),
      }
    else if (q.method === 'tools/call') {
      calls++
      assert.equal(q.params.name, 'allowed')
      result = { content: [{ type: 'text', text: 'local-result' }] }
    } else return res.writeHead(202).end()
    res.end(JSON.stringify({ jsonrpc: '2.0', id: q.id, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const signal = AbortSignal.timeout(10000)
  await withMcp(
    { mcpURL: base + '/mcp', mcpTools: ['allowed'] },
    'fixture',
    signal,
    async (ext) => {
      assert.deepEqual(ext.names, ['allowed', 'other'])
      assert.equal(ext.tools.length, 1)
      await assert.rejects(ext.run('mcp_1', {}, 'test', () => true))
      await ext.run('mcp_0', {}, 'test', () => false)
      assert.equal(calls, 0)
      for (const allow of [false, true]) {
        const choices = [true, allow]
        await runAgent(
          { base, model: 'mock', name: 'test' },
          { prompt: 'demo' },
          'terminal',
          [{ role: 'user', content: 'test' }],
          [],
          signal,
          () => {},
          ext,
          () => choices.shift(),
        )
        assert.equal(
          received.at(-1).messages.at(-1).content.includes('local-result'),
          allow,
        )
        assert.equal(choices.length, 0)
      }
      assert.equal(calls, 2)
    },
  )
})

test('portable backup excludes MCP endpoint and tool approvals', async () => {
  const { collect } = await import('../electron/backup.mjs')
  const data = {
    hosts: [],
    models: [],
    agents: [
      {
        id: 'demo',
        type: 'agent',
        mcpURL: 'https://fixture.invalid/mcp',
        mcpTools: ['demo_tool'],
        saved: true,
      },
    ],
  }
  for (const include of [false, true]) {
    const backup = collect(
      data,
      () => assert.fail('unexpected credential read'),
      () => assert.fail('unexpected token access'),
      include,
    )
    assert.equal(backup.agents[0].mcpURL, undefined)
    assert.equal(backup.agents[0].mcpTools, undefined)
  }
})
