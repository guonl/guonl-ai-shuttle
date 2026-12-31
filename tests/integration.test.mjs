import {
  batch as runBatch,
  forward,
  parseMetrics,
} from '../electron/operations.mjs'
import { compareText, preview, approveSync } from '../electron/sync.mjs'
import { validateSkills } from '../electron/skills.mjs'
import { diagnose } from '../electron/diagnostics.mjs'
import { route } from '../electron/ssh.mjs'
import net from 'node:net'
import { openText, saveText } from '../electron/editor.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ssh2 from 'ssh2'
import {
  connect,
  dropped,
  list,
  enqueue,
  plan,
  prepare,
  filename,
} from '../electron/ssh.mjs'
import { runAgent, endpoint } from '../electron/agent.mjs'
const sftp = [
  '/usr/libexec/sftp-server',
  '/usr/lib/openssh/sftp-server',
  '/usr/libexec/openssh/sftp-server',
].find((f) => fs.existsSync(f))
test(
  'isolated SSH shell and SFTP upload/download with OpenSSH',
  { skip: !sftp, timeout: 12000 },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shuttle-'))
    const local = fs.realpathSync(root),
      dir = path.join(local, 'remote')
    fs.mkdirSync(dir)
    const name = '文件 01.bin',
      bytes = randomBytes(450000)
    fs.writeFileSync(path.join(local, name), bytes)
    const hostKey = ssh2.utils.generateKeyPairSync('ed25519').private
    const server = new ssh2.Server({ hostKeys: [hostKey] }, (c) => {
      c.on('error', () => {})
      c.on('authentication', (ctx) =>
        ctx.method === 'password' && ctx.password === 'test'
          ? ctx.accept()
          : ctx.reject(),
      )
      c.on('tcpip', (accept, reject, info) => {
        if (
          info.destIP !== '127.0.0.1' ||
          info.destPort !== server.address().port
        )
          return reject()
        const ch = accept()
        const socket = net.connect(info.destPort, '127.0.0.1')
        ch.pipe(socket).pipe(ch)
        ch.on('close', () => socket.destroy())
      })
      c.on('ready', () =>
        c.on('session', (accept) => {
          const session = accept()
          session.on('pty', (accept) => accept())
          session.on('exec', (accept, reject, info) => {
            if (info.command !== 'uptime') return reject()
            const stream = accept()
            stream.write('demo load')
            stream.exit(0)
            stream.end()
          })
          session.on('shell', (accept) => {
            const channel = accept()
            channel.on('data', (chunk) => channel.write(chunk))
          })
          session.on('subsystem', (accept) => {
            const channel = accept(),
              child = spawn(sftp, [], { cwd: dir })
            channel.pipe(child.stdin)
            child.stdout.pipe(channel)
            channel.on('close', () => child.kill())
          })
        }),
      )
    })
    const active = []
    t.after(() => {
      for (const s of active) s.close()
      server.close()
      fs.rmSync(root, { recursive: true, force: true })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const host = {
      address: '127.0.0.1',
      port: server.address().port,
      user: 'test',
      password: 'test',
    }
    const verify = (_, fp) => fp.startsWith('SHA256:')
    await assert.rejects(
      connect(
        host,
        'terminal',
        () => false,
        () => {},
      ),
    )
    let echo
    const shell = await connect(host, 'terminal', verify, (e) => {
      if (e.type === 'output') echo = e.data.toString()
    })
    active.push(shell)
    shell.stream.resume()
    shell.stream.write('hello')
    const s = await connect(host, 'sftp', verify, () => {})
    active.push(s)
    assert.equal(echo, 'hello')
    assert.equal(
      await diagnose(
        shell,
        'load',
        async () => false,
        () => true,
      ),
      undefined,
    )
    await assert.rejects(
      diagnose(
        shell,
        'custom',
        async () => true,
        () => true,
      ),
    )
    assert.match(
      await diagnose(
        shell,
        'load',
        async () => true,
        () => true,
      ),
      /demo load/,
    )
    assert.throws(() => route({ id: 'a', jump: 'a' }, () => host))
    const hopped = await connect(host, 'terminal', verify, () => {}, [
      host,
      host,
    ])
    active.push(hopped)
    assert.match(
      await diagnose(
        hopped,
        'load',
        async () => true,
        () => true,
      ),
      /demo load/,
    )
    const events = []
    const sessions = new Map([
      [shell.id, shell],
      [hopped.id, hopped],
      [s.id, s],
    ])
    const yes = async () => true,
      no = async () => false
    assert.equal(
      await runBatch(sessions, [shell.id], 'uptime', no, (e) => events.push(e)),
      false,
    )
    assert.equal(events.length, 0)
    await assert.rejects(runBatch(sessions, [s.id], 'uptime', yes, () => {}))
    await runBatch(sessions, [shell.id, hopped.id], 'uptime', yes, (e) =>
      events.push(e),
    )
    assert.equal(events.length, 2)
    assert.equal(events.at(-1).output, 'demo load')
    assert.equal(events.at(-1).code, 0)
    assert.equal(await forward(shell, 0, server.address().port, no), undefined)
    const tunnel = await forward(shell, 0, server.address().port, yes)
    const socket = net.connect(tunnel.local, '127.0.0.1')
    const [banner] = await once(socket, 'data')
    assert.ok(banner.toString().startsWith('SSH-2.0'))
    socket.destroy()
    shell.tunnels.get(tunnel.id).stop()
    assert.equal(shell.tunnels.size, 0)
    hopped.close()
    shell.close()
    s.localRoot = local
    const localView = await list(s, 'local'),
      remoteView = await list(s, 'remote')
    const drop = await dropped(s, [path.join(local, name)], remoteView.token)
    assert.equal(drop.jobs[0].total, bytes.length)
    assert.equal(s.local.token, localView.token)
    await assert.rejects(dropped(s, [path.join(local, name)], 'stale'))
    await assert.rejects(
      dropped(
        s,
        [path.join(local, name), path.join(dir, 'other')],
        remoteView.token,
      ),
    )
    const request = {
      local: localView.token,
      remote: remoteView.token,
      side: 'local',
      names: [name],
    }
    assert.throws(() => plan(s, { ...request, names: ['../file'] }))
    const jobs = []
    await enqueue(s, plan(s, request), (event) => jobs.push(event))
    assert.equal(jobs.at(-1).status, '完成')
    assert.deepEqual(fs.readFileSync(path.join(dir, name)), bytes)
    // A target created after the snapshot must not be replaced.
    fs.writeFileSync(path.join(dir, name), 'new target')
    await enqueue(s, plan(s, request), (event) => jobs.push(event))
    assert.match(jobs.at(-1).status, /失败/)
    assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'new target')
    fs.unlinkSync(path.join(dir, name))
    await enqueue(s, plan(s, request), (event) => {
      jobs.push(event)
      if (event.status === '传输中') s.jobs[0].ctrl.abort()
    })
    assert.equal(jobs.at(-1).status, '已取消')
    assert.deepEqual(fs.readdirSync(dir), [])
    fs.writeFileSync(path.join(dir, name), bytes)
    const refreshed = await list(s, 'remote')
    assert.throws(() => plan(s, request))
    request.remote = refreshed.token
    assert.equal(plan(s, request)[0].conflict, true)
    fs.unlinkSync(path.join(local, name))
    request.local = (await list(s, 'local')).token
    await enqueue(s, plan(s, { ...request, side: 'remote' }), (event) =>
      jobs.push(event),
    )
    assert.equal(jobs.at(-1).status, '完成')
    assert.deepEqual(fs.readFileSync(path.join(local, name)), bytes)

    for (const side of ['local', 'remote']) {
      const destination = path.join(side === 'local' ? dir : local, name)
      fs.unlinkSync(destination)
      const req = {
        local: (await list(s, 'local')).token,
        remote: (await list(s, 'remote')).token,
        side,
        names: [name],
      }
      const batch = await prepare(s, req)
      await enqueue(s, batch, (event) => {
        jobs.push(event)
        if (event.status === '传输中') {
          s.jobs[0].pause = true
          s.jobs[0].ctrl.abort()
        }
      })
      assert.equal(jobs.at(-1).status, '已暂停')
      assert.equal(s.parts.size, 1)
      const part = path.join(
        path.dirname(destination),
        '.shuttle-' + [...s.parts.values()][0].token + '.part',
      )
      const original = fs.readFileSync(part)
      assert.ok(original.length > 0 && original.length < bytes.length)
      fs.writeFileSync(part, Buffer.alloc(original.length))
      await enqueue(s, batch, (event) => jobs.push(event))
      assert.match(jobs.at(-1).status, /不一致/)
      fs.writeFileSync(part, original)
      await enqueue(s, batch, (event) => jobs.push(event))
      assert.equal(jobs.at(-1).status, '完成')
      assert.deepEqual(fs.readFileSync(destination), bytes)
      assert.equal(s.parts.size, 0)
    }
    const tree = path.join(local, '示例目录')
    fs.mkdirSync(path.join(tree, '内层', '空'), { recursive: true })
    fs.writeFileSync(path.join(tree, '内层', name), bytes)
    fs.symlinkSync(local, path.join(tree, 'link'))
    async function directoryJob(side) {
      return prepare(s, {
        local: (await list(s, 'local')).token,
        remote: (await list(s, 'remote')).token,
        side,
        names: ['示例目录'],
      })
    }
    const upload = await directoryJob('local')
    assert.equal(upload[0].skipped, 1)
    assert.equal(upload[0].total, bytes.length)
    await enqueue(s, upload, (event) => jobs.push(event))
    assert.equal(jobs.at(-1).status, '完成')
    assert.equal((await directoryJob('local'))[0].conflict, true)
    fs.renameSync(tree, tree + '.old')
    await enqueue(s, await directoryJob('remote'), (event) => jobs.push(event))
    assert.equal(jobs.at(-1).status, '完成')
    assert.deepEqual(fs.readFileSync(path.join(tree, '内层', name)), bytes)
    assert.deepEqual(fs.readdirSync(path.join(tree, '内层', '空')), [])
    assert.deepEqual(fs.readdirSync(tree), ['内层'])

    const parallel = ['one', 'two', 'three', 'four']
    for (const file of parallel) fs.writeFileSync(path.join(local, file), bytes)
    const many = await prepare(s, {
      local: (await list(s, 'local')).token,
      remote: (await list(s, 'remote')).token,
      side: 'local',
      names: parallel,
    })
    let peak = 0
    await enqueue(s, many, () => {
      peak = Math.max(peak, s.jobs.filter((j) => j.active).length)
    })
    assert.equal(peak, 3)
    for (const file of parallel) {
      assert.deepEqual(fs.readFileSync(path.join(dir, file)), bytes)
      fs.unlinkSync(path.join(dir, file))
    }
    for (const side of ['local', 'remote']) {
      const from = path.join(side === 'local' ? local : dir, 'resume-dir')
      const to = path.join(side === 'local' ? dir : local, 'resume-dir')
      fs.mkdirSync(from)
      fs.writeFileSync(path.join(from, 'a'), 'test')
      fs.writeFileSync(path.join(from, 'b'), bytes)
      const task = async () =>
        prepare(s, {
          local: (await list(s, 'local')).token,
          remote: (await list(s, 'remote')).token,
          side,
          names: ['resume-dir'],
        })
      await enqueue(s, await task(), (e) => {
        jobs.push(e)
        if (e.status === '传输中' && e.bytes > 4) {
          s.jobs[0].pause = true
          s.jobs[0].ctrl.abort()
        }
      })
      assert.equal(jobs.at(-1).status, '已暂停')
      assert.equal(s.parts.size, 2)
      fs.writeFileSync(path.join(to, 'a'), 'oops')
      await enqueue(s, await task(), (e) => jobs.push(e))
      assert.match(jobs.at(-1).status, /不一致/)
      fs.writeFileSync(path.join(to, 'a'), 'test')
      await enqueue(s, await task(), (e) => jobs.push(e))
      assert.equal(jobs.at(-1).status, '完成')
      assert.equal(s.parts.size, 0)
      assert.deepEqual(fs.readFileSync(path.join(to, 'b')), bytes)
      for (const folder of [from, to]) fs.rmSync(folder, { recursive: true })
    }
    const source = path.join(local, 'mirror')
    fs.mkdirSync(source)
    fs.mkdirSync(path.join(source, 'existing'))
    fs.mkdirSync(path.join(dir, 'existing'))
    fs.writeFileSync(path.join(source, 'existing', 'new.txt'), 'abc')
    fs.writeFileSync(path.join(source, 'info.txt'), 'left')
    fs.writeFileSync(path.join(dir, 'info.txt'), 'right')
    s.localRoot = source
    const args = {
      local: (await list(s, 'local')).token,
      remote: (await list(s, 'remote')).token,
      side: 'local',
    }
    assert.deepEqual(
      (await compareText(s, { ...args, name: 'info.txt' })).map((c) => c.kind),
      ['remove', 'add'],
    )
    const projected = await preview(s, args)
    assert.equal(projected.items.length, 1)
    assert.equal(projected.total, 3)
    assert.equal(await approveSync(s, projected.key, no), undefined)
    const stalePlan = await preview(s, args)
    const dest = path.join(dir, 'existing', 'new.txt')
    fs.writeFileSync(dest, 'changed')
    await assert.rejects(approveSync(s, stalePlan.key, yes), /变化/)
    fs.unlinkSync(dest)
    const livePlan = await preview(s, args)
    await enqueue(s, await approveSync(s, livePlan.key, yes), (e) =>
      jobs.push(e),
    )
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abc')
    assert.equal(fs.readFileSync(path.join(dir, 'info.txt'), 'utf8'), 'right')
    assert.equal((await preview(s, args)).items.length, 0)
    fs.writeFileSync(path.join(dir, 'from-remote.txt'), 'remote')
    const reverse = {
      side: 'remote',
      local: (await list(s, 'local')).token,
      remote: (await list(s, 'remote')).token,
    }
    const incoming = await preview(s, reverse)
    await enqueue(s, await approveSync(s, incoming.key, yes), (e) =>
      jobs.push(e),
    )
    assert.equal(
      fs.readFileSync(path.join(source, 'from-remote.txt'), 'utf8'),
      'remote',
    )
    assert.equal(fs.readFileSync(path.join(source, 'info.txt'), 'utf8'), 'left')
    const txt = path.join(dir, 'sample.txt')
    fs.writeFileSync(txt, '\ufeffhello\r\n')
    const readText = async () =>
      openText(s, {
        token: (await list(s, 'remote')).token,
        name: 'sample.txt',
      })
    const doc = await readText()
    assert.equal(doc.text, 'hello\n')
    const backup = await saveText(
      s,
      { key: doc.key, text: '中文\n' },
      async () => true,
    )
    assert.equal(fs.readFileSync(txt, 'utf8'), '\ufeff中文\r\n')
    assert.equal(fs.readFileSync(backup, 'utf8'), '\ufeffhello\r\n')
    const stale = await readText()
    fs.writeFileSync(txt, 'changed')
    await assert.rejects(
      saveText(s, { key: stale.key, text: 'overwrite' }, async () => true),
      /已变化/,
    )
    assert.equal(fs.readFileSync(txt, 'utf8'), 'changed')
  },
)
test('path and model endpoint constraints', () => {
  for (const name of ['..', '../x', 'x/y', 'x\\y', 'a\n'])
    assert.throws(() => filename(name))
  assert.throws(() => endpoint('http://example.com/v1'))
  assert.equal(
    endpoint('http://localhost:8080/v1/').pathname,
    '/v1/chat/completions',
  )
})
test(
  'streaming tool loop, scope and invalid selections',
  { timeout: 5000 },
  async (t) => {
    let mode = 'select_files',
      index = 1
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const data = JSON.parse(body)
      const done = data.messages.at(-1).role === 'tool'
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta) =>
        res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n')
      if (done) chunk({ content: '建议已生成' })
      else {
        chunk({
          tool_calls: [
            {
              index: 0,
              id: 'one',
              function: { name: mode, arguments: '{"indices":[' },
            },
          ],
        })
        chunk({
          tool_calls: [{ index: 0, function: { arguments: index + ']}' } }],
        })
      }
      res.end('data: [DONE]\n\n')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const events = []
    const run = () =>
      runAgent(
        { base: 'http://127.0.0.1:' + server.address().port, model: 'mock' },
        { tools: true, prompt: 'test' },
        'sftp',
        [{ role: 'user', content: 'choose' }],
        ['a', 'b'],
        AbortSignal.timeout(2500),
        (...e) => events.push(e),
      )
    await run()
    assert.deepEqual(events, [
      ['selection', ['b']],
      ['delta', '建议已生成'],
    ])
    index = 3
    await assert.rejects(run(), /超出/)
    mode = 'command_draft'
    await assert.rejects(run(), /未授权/)
  },
)

import { archive } from '../electron/history.mjs'
test('manual history is scoped by server, role and endpoint and excludes tool details', () => {
  const records = new Map()
  const store = {
    read: (id) => records.get(id),
    write: (_, row) => records.set(row.id, row),
    seal: JSON.stringify,
    unseal: (row) => JSON.parse(row.encrypted),
  }
  const scope = {
    host: { id: 'test', address: 'localhost' },
    agent: { id: 'ops', kind: 'terminal' },
    model: { id: 'm', base: 'local' },
  }
  const [entry] = archive(store, scope, {
    op: 'save',
    messages: [
      { role: 'user', content: 'hello', attachment: 'file' },
      { role: 'tool', content: 'private' },
    ],
  })
  assert.deepEqual(archive(store, scope, { op: 'restore', key: entry.key }), [
    { role: 'user', content: 'hello' },
  ])
  for (const other of [
    { host: { ...scope.host, address: 'changed' } },
    { agent: { ...scope.agent, kind: 'sftp' } },
    { model: { ...scope.model, base: 'changed' } },
  ]) {
    assert.deepEqual(archive(store, { ...scope, ...other }, { op: 'list' }), [])
  }
  assert.deepEqual(archive(store, scope, { op: 'delete', key: entry.key }), [])
})

test('agent may suggest a pre-defined check but cannot execute one', async (t) => {
  let check = 'disk',
    plan = false
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    const request = JSON.parse(text)
    const done = request.messages.at(-1).role === 'tool'
    const message = done
      ? { role: 'assistant', content: '建议检查磁盘' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'op',
              type: 'function',
              function: {
                name: plan ? 'diagnostic_plan' : 'suggest_check',
                arguments: JSON.stringify(
                  plan ? { checks: ['disk', check, 'disk'] } : { check },
                ),
              },
            },
          ],
        }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const events = []
  const run = (diagnostics) =>
    runAgent(
      { base: 'http://127.0.0.1:' + server.address().port, model: 'mock' },
      { prompt: 'test', diagnostics },
      'terminal',
      [{ role: 'user', content: 'test' }],
      null,
      AbortSignal.timeout(2000),
      (...event) => events.push(event),
    )
  await assert.rejects(run(false), /未授权/)
  await run(true)
  assert.deepEqual(events[0], ['suggestion', { key: 'disk', command: 'df -h' }])
  check = 'other'
  await assert.rejects(run(true), /无效诊断项/)
  plan = true
  await assert.rejects(run(true), /未授权/)
  check = 'memory'
  await run(true)
  assert.deepEqual(events.at(-2), [
    'diagnosticPlan',
    [
      { key: 'disk', command: 'df -h' },
      { key: 'memory', command: 'free -m' },
    ],
  ])
})

import { collect, encode, decode, restore } from '../electron/backup.mjs'
test('portable backup authenticates data and remaps host and model links', async () => {
  const host = {
    id: 'a',
    type: 'host',
    name: 'server',
    user: 'test',
    address: 'localhost',
    port: 22,
    saved: true,
  }
  const configs = {
    hosts: [host, { ...host, id: 'b', jump: 'a', key: '/fake/path' }],
    models: [
      {
        type: 'model',
        name: 'model',
        base: 'http://localhost:11434/v1',
        model: 'test',
        id: 'm',
        saved: true,
      },
    ],
    agents: [
      { type: 'agent', name: 'ops', modelId: 'm', kind: 'terminal', id: 'r' },
    ],
  }
  const backup = (include) =>
    collect(
      configs,
      () => ({}),
      () => 'sample-only',
      include,
    )
  assert.ok(!JSON.stringify(backup(false)).includes('sample-only'))
  assert.ok(!JSON.stringify(backup(true)).includes('/fake/path'))
  const file = await encode(backup(true), 'sample-passphrase')
  await assert.rejects(decode(file, 'different-password'))
  const data = await decode(file, 'sample-passphrase')
  const rows = restore(data, (v) => 'sealed-' + v)
  assert.equal(rows[0].encrypted, 'sealed-sample-only')
  assert.equal(rows[1].encrypted, undefined)
  assert.equal(rows[1].jump, rows[0].id)
  assert.notEqual(rows[0].id, 'a')
  assert.equal(rows[3].modelId, rows[2].id)
  data.hosts[0].jump = 'b'
  assert.throws(() => restore(data, (v) => v))
  file[file.length - 1] ^= 1
  await assert.rejects(decode(file, 'sample-passphrase'))
})

test('Linux utilization uses successive counters and rejects invalid samples', () => {
  const metrics = (used, idle) =>
    'cpu  ' +
    used +
    ' 0 0 ' +
    idle +
    ' 0 0 0 0\n200\n50\n/dev/disk 100 60 40 60% /'
  const first = parseMetrics(metrics(50, 100))
  assert.equal(first.cpu, null)
  const second = parseMetrics(metrics(70, 180), first)
  assert.equal(second.cpu, 20)
  assert.equal(second.memory, 75)
  assert.equal(second.disk, 60)
  assert.throws(() => parseMetrics('not Linux'))
})
test('workflows contain ordered text prompts without executable capabilities', () => {
  const steps = ['检查证据', '总结']
  assert.deepEqual(validateSkills([{ name: '分析', steps, tools: true }]), [
    { name: '分析', steps },
  ])
  assert.throws(() => validateSkills([{ name: '错误', steps: [] }]))
  assert.throws(() =>
    validateSkills([
      { name: '分析', steps },
      { name: '分析', steps },
    ]),
  )
})

test('batch results stay bound to the confirmed targets with at most three workers', async () => {
  const { PassThrough } = await import('node:stream')
  const events = []
  let current = 0,
    peak = 0
  const sessions = new Map(
    Array.from({ length: 7 }, (_, n) => {
      const id = String(n)
      return [
        id,
        {
          id,
          kind: 'terminal',
          host: { user: 'test', name: id, address: 'fixture-' + n, port: 22 },
          client: {
            exec(command, cb) {
              assert.equal(command, 'demo')
              const channel = new PassThrough()
              channel.stderr = new PassThrough()
              channel.end = () => {}
              current++
              peak = Math.max(peak, current)
              cb(null, channel)
              setTimeout(() => {
                current--
                channel.emit('data', Buffer.from(id))
                channel.emit('close', n === 3 ? 1 : 0)
              }, 10)
            },
          },
        },
      ]
    }),
  )
  await runBatch(
    sessions,
    [...sessions.keys()],
    'demo',
    async () => {
      sessions.delete('6')
      return true
    },
    (r) => events.push(r),
  )
  assert.equal(peak, 3)
  const results = events.filter((e) => !e.running)
  assert.equal(results.length, 7)
  assert.equal(results.filter((r) => r.code === 0).length, 5)
  assert.equal(results.find((r) => r.id === '3').code, 1)
  assert.match(results.find((r) => r.id === '6').error, /连接已改变/)
})
