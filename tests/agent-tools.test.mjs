import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { runAgent } from '../electron/agent.mjs'

const tool = (id, name, args) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
})
async function fixture(t, reply) {
  const requests = [],
    events = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    requests.push(JSON.parse(raw))
    const data = reply(requests.length)
    if (Array.isArray(data)) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const delta of data)
        res.write(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n',
        )
      res.end('data: [DONE]')
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', ...data } }],
        }),
      )
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const run = (external, kind = 'terminal', attachment = [], execute) =>
    runAgent(
      {
        model: 'deepseek-v4-flash',
        base: 'http://127.0.0.1:' + server.address().port,
      },
      { tools: true, prompt: 'test', diagnostics: true },
      kind,
      [{ role: 'user', content: '帮我看一下docker的运行情况' }],
      attachment,
      AbortSignal.timeout(4000),
      (...event) => events.push(event),
      external,
      undefined,
      execute,
    )
  return { requests, events, run }
}

test('interleaved SSE command drafts preserve indexes, IDs and provider metadata', async (t) => {
  const { requests, events, run } = await fixture(t, (n) =>
    n === 1
      ? [
          { reasoning_content: 'fixture-' },
          { reasoning_content: 'metadata', content: '建议' },
          {
            tool_calls: [
              {
                index: 1,
                id: 'b',
                function: {
                  name: 'command_',
                  arguments: '{"command":"docker ',
                },
              },
            ],
          },
          {
            tool_calls: [
              {
                index: 0,
                id: 'a',
                function: {
                  name: 'command_draft',
                  arguments: '{"command":"docker ps"}',
                },
              },
            ],
          },
          {
            tool_calls: [
              {
                index: 1,
                function: { name: 'draft', arguments: 'stats --no-stream"}' },
              },
            ],
          },
          {
            tool_calls: [
              {
                index: 2,
                ...tool('c', 'command_draft', { command: 'docker ps' }),
              },
            ],
          },
        ]
      : [{ content: '请核对' }],
  )
  await run()
  assert.deepEqual(events, [
    ['delta', '建议'],
    ['draft', 'docker ps'],
    ['draft', 'docker stats --no-stream'],
    ['delta', '请核对'],
  ])
  assert.equal(requests.length, 2)
  const [assistant, ...responses] = requests[1].messages.slice(-4)
  assert.equal(assistant.reasoning_content, 'fixture-metadata')
  assert.deepEqual(
    assistant.tool_calls.map((c) => c.id),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(
    responses.map((r) => r.tool_call_id),
    ['a', 'b', 'c'],
  )
  assert.ok(responses.every((r) => r.role === 'tool'))
})
test('missing index on a single fragmented call is accepted', async (t) => {
  const { events, run } = await fixture(t, (n) =>
    n === 1
      ? [
          {
            tool_calls: [
              {
                id: 'a',
                function: {
                  name: 'command_draft',
                  arguments: '{"command":"docker ',
                },
              },
            ],
          },
          { tool_calls: [{ function: { arguments: 'ps"}' } }] },
        ]
      : { content: 'ok' },
  )
  await run()
  assert.deepEqual(events, [
    ['draft', 'docker ps'],
    ['delta', 'ok'],
  ])
})
test('JSON tool batches merge diagnostics and validate all requests before any side effect', async (t) => {
  const calls = [
    tool('a', 'mcp_0', { query: 'x' }),
    tool('b', 'suggest_check', { check: 'load' }),
    tool('c', 'diagnostic_plan', { checks: ['disk', 'load'] }),
  ]
  const { requests, events, run } = await fixture(t, (n) =>
    n <= 2 ? { tool_calls: calls } : { content: 'ok' },
  )
  const sent = []
  const external = {
    tools: [{ type: 'function', function: { name: 'mcp_0' } }],
    run: async (name, args) => {
      sent.push(args)
      return 'approved'
    },
  }
  calls.push(tool('d', 'not_allowed', {}))
  await assert.rejects(run(external), /未授权/)
  assert.deepEqual(sent, [])
  assert.deepEqual(events, [])
  calls.pop()
  await run(external)
  assert.deepEqual(sent, [{ query: 'x' }])
  assert.deepEqual(
    events[0][1].map((x) => x.key),
    ['load', 'disk'],
  )
  assert.equal(requests[2].messages.at(-3).content, 'approved')
})
test('parallel SFTP suggestions stay inside the file selection and merge without duplicates', async (t) => {
  const calls = [
    tool('a', 'select_files', { indices: [1] }),
    tool('b', 'select_files', { indices: [0, 1] }),
  ]
  const { events, run } = await fixture(t, (n) =>
    n <= 2 ? { tool_calls: calls } : { content: 'ok' },
  )
  calls.push(tool('c', 'select_files', { indices: [2] }))
  await assert.rejects(run(null, 'sftp', ['one', 'two']), /超出/)
  assert.deepEqual(events, [])
  calls.pop()
  await run(null, 'sftp', ['one', 'two'])
  assert.deepEqual(events[0], ['selection', ['two', 'one']])
})

test('an invalid batch or disabled executor cannot run any SSH commands', async (t) => {
  const batch = [
    tool('first', 'run_command', { command: 'df -h' }),
    tool('second', 'run_command', { command: 'ls\npwd' }),
  ]
  const { run } = await fixture(t, () => ({ tool_calls: batch }))
  const execute = () => assert.fail('unexpected SSH command')
  await assert.rejects(run(), /未授权/)
  await assert.rejects(run(null, 'terminal', [], execute), /单行/)
  batch.splice(
    1,
    1,
    ...Array.from({ length: 32 }, (_, i) =>
      tool('extra' + i, 'run_command', { command: 'pwd' }),
    ),
  )
  await assert.rejects(run(null, 'terminal', [], execute), /过多/)
})
test('each tool result is linked and the last model turn only summarizes', async (t) => {
  const { run, requests } = await fixture(t, (n) =>
    n === 3
      ? { content: '完成' }
      : {
          tool_calls: [
            tool('a', 'run_command', { command: 'pwd' }),
            tool('b', 'run_command', { command: 'pwd' }),
          ],
        },
  )
  let count = 0
  await run(null, 'terminal', [], async () => String(++count))
  assert.equal(count, 2)
  assert.equal(requests[2].tools, undefined)
  assert.deepEqual(
    requests[2].messages.slice(-2).map((m) => [m.tool_call_id, m.content]),
    [
      ['a', '2'],
      ['b', '2'],
    ],
  )
})
