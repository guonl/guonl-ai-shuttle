import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { broadcast } from '../electron/operations.mjs'
import { appendSample, rules } from '../electron/trends.mjs'
import { mcpSettings, withMcp } from '../electron/mcp.mjs'
import { runAgent } from '../electron/agent.mjs'
import { collect } from '../electron/backup.mjs'

test('broadcast approval binds individual terminals and checks liveness again', async () => {
  const out = []
  const sessions = new Map(
    ['a', 'b'].map((id) => [
      id,
      {
        id,
        kind: 'terminal',
        host: { user: 'test', address: 'localhost', name: 'test' },
        stream: { write: (v) => out.push([id, v]) },
      },
    ]),
  )
  const req = { ids: ['a', 'b'], text: 'hello' }
  assert.equal(await broadcast(sessions, req, () => false), false)
  await assert.rejects(
    broadcast(sessions, { ...req, text: 'hello\nworld' }, () => true),
  )
  await assert.rejects(
    broadcast(sessions, { ...req, ids: ['a', 'a'] }, () => true),
  )
  assert.deepEqual(out, [])
  await broadcast(sessions, req, () => true)
  await broadcast(sessions, { ...req, enter: true }, () => true)
  assert.deepEqual(out, [
    ['a', 'hello'],
    ['b', 'hello'],
    ['a', 'hello\r'],
    ['b', 'hello\r'],
  ])
  await assert.rejects(
    broadcast(sessions, req, () => {
      sessions.get('b').closed = true
      return true
    }),
  )
  assert.equal(out.length, 4)
})
test('monitor history caps points, drops process details and suppresses repeated alerts', () => {
  assert.throws(() => rules({ cpu: -2 }))
  const h = { rules: rules({ cpu: 80, disk: 0, memory: 99 }), points: [] }
  const point = {
    time: 1,
    cpu: 82,
    memory: 10,
    disk: 100,
    processes: [{ name: 'private' }],
  }
  assert.equal(appendSample(h, point).alerts.length, 1)
  assert.equal(appendSample(h, { ...point, time: 5001 }).alerts.length, 0)
  appendSample(h, { ...point, time: 10001, cpu: 60 })
  assert.equal(appendSample(h, { ...point, time: 15001 }).alerts.length, 1)
  for (let i = 0; i < 800; i++)
    appendSample(h, { ...point, time: 20001 + i * 5000 })
  assert.equal(h.points.length, 720)
  assert.ok(!JSON.stringify(h).includes('private'))
})
test('stdio MCP needs explicit startup approval and excludes local launch options from backups', async () => {
  const config = {
    mcpMode: 'stdio',
    mcpCommand: process.execPath,
    mcpArgs: fileURLToPath(new URL('./stdio-fixture.mjs', import.meta.url)),
    mcpTools: ['status'],
  }
  assert.throws(() => mcpSettings({ ...config, mcpCommand: 'node' }))
  const signal = AbortSignal.timeout(8000)
  await assert.rejects(
    withMcp(
      config,
      '',
      signal,
      () => {},
      () => false,
    ),
    /未启动/,
  )
  const text = await withMcp(
    config,
    '',
    signal,
    async (ext) => {
      assert.deepEqual(ext.names, ['status'])
      return ext.run('mcp_0', {}, 'model', () => true)
    },
    (_, detail) => detail.includes('stdio-fixture.mjs'),
  )
  assert.match(text, /fixture-ok/)
  const b = collect(
    { hosts: [], models: [], agents: [config] },
    null,
    null,
    true,
  )
  assert.deepEqual(b.agents, [{}])
})
test('a proposed workflow only yields reviewable steps and requires agent opt-in', async (t) => {
  const plan = { name: '检查', steps: ['先检查', '再汇总'] }
  const server = createServer((req, res) => {
    req.resume()
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'call',
                  type: 'function',
                  function: {
                    name: 'propose_workflow',
                    arguments: JSON.stringify(plan),
                  },
                },
              ],
            },
          },
        ],
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const events = []
  const run = (planning) =>
    runAgent(
      { model: 'fixture', base: 'http://127.0.0.1:' + server.address().port },
      { planning, prompt: 'test' },
      'terminal',
      [{ role: 'user', content: 'test' }],
      [],
      AbortSignal.timeout(3000),
      (...args) => events.push(args),
    )
  await assert.rejects(run(false), /未授权/)
  await run(true)
  assert.deepEqual(events[0], ['workflow', plan])
  assert.deepEqual(
    events.map((e) => e[0]),
    ['workflow', 'delta'],
  )
  plan.steps.pop()
  await assert.rejects(run(true), /至少/)
})
