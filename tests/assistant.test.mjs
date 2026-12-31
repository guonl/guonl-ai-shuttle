import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { runner } from '../electron/assistant.mjs'

function fixture(confirm = () => assert.fail('unexpected prompt')) {
  const abort = new AbortController(),
    commands = [],
    events = []
  const session = {
    kind: 'terminal',
    host: { user: 'test', address: 'lab', port: 22 },
    client: {
      exec(command, callback) {
        commands.push(command)
        const channel = new EventEmitter()
        channel.stderr = new EventEmitter()
        channel.close = () => (session.cancelled = true)
        channel.end = () =>
          queueMicrotask(() => {
            channel.emit(
              'data',
              Buffer.from('Docker version 27\ntoken=secret-value\n'),
            )
            channel.stderr.emit('data', Buffer.alloc(9000, 65))
            channel.emit('close', 0)
          })
        callback(null, channel)
      },
    },
  }
  const run = runner(
    session,
    abort.signal,
    () => !session.revoked,
    confirm,
    (_, data) => events.push(data),
    { name: 'fixture', base: 'localhost' },
  )
  return { run, abort, session, commands, events }
}
test('read-only Docker checks return a bounded, filtered result and exit code', async () => {
  const { run, events } = fixture()
  const result = JSON.parse(await run('docker --version'))
  assert.equal(result.code, 0)
  assert.match(result.output, /Docker version 27/)
  assert.doesNotMatch(result.output, /secret-value/)
  assert.match(result.output, /截断/)
  assert.equal(events.at(-1).status, '已完成')
})
test('unknown, chained and changing commands never bypass confirmation', async () => {
  const seen = []
  const { commands, run } = fixture((_, detail) => {
    seen.push(detail)
    return false
  })
  for (const cmd of [
    'systemctl restart docker',
    'docker ps && date',
    'ls > note',
    'pwd | cat',
    'docker ps; pwd',
    'cat ~/.profile',
  ]) {
    await assert.rejects(run(cmd), /已取消/)
    assert.ok(seen.at(-1).includes(cmd) && seen.at(-1).includes('test@lab:22'))
  }
  await assert.rejects(run('ls\npwd'), /单行/)
  await assert.rejects(run('ls\u202epwd'), /单行/)
  assert.deepEqual(commands, [])
})
test('approval is valid for one command only and is checked again after the dialog', async () => {
  let prompts = 0
  const { session, commands, run } = fixture(() => {
    if (++prompts === 2) session.revoked = true
    return true
  })
  await run('systemctl restart docker')
  await assert.rejects(run('systemctl restart docker'), /失效/)
  assert.deepEqual(commands, ['systemctl restart docker'])
})
test('stop closes the outstanding exec channel and SFTP cannot run commands', async () => {
  const { session, commands, run, abort } = fixture()
  session.kind = 'sftp'
  await assert.rejects(run('df -h'), /失效/)
  session.kind = 'terminal'
  const pending = run('df -h')
  abort.abort()
  await assert.rejects(pending, /abort/i)
  assert.equal(session.cancelled, true)
  assert.deepEqual(commands, ['df -h'])
})
