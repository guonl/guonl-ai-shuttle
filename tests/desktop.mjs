import { createServer } from 'node:http'
import { app, dialog, safeStorage, clipboard } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import ssh2 from 'ssh2'

// Temporary loopback-only server; no shell processes are launched.
export async function smokeDesktop(win, write) {
  win.webContents.on('console-message', (_, details) => {
    if (details.level === 'error') console.error(details.message)
  })
  const calls = []
  const model = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    calls.push(raw)
    if (calls.length >= 10) {
      const message =
        calls.length === 10
          ? {
              role: 'assistant',
              tool_calls: [
                {
                  type: 'function',
                  id: 'version',
                  function: {
                    name: 'run_command',
                    arguments: JSON.stringify({ command: 'docker --version' }),
                  },
                },
              ],
            }
          : {
              role: 'assistant',
              content:
                '## 检查结果\n\n**已安装**\n\n|项目|版本|\n|---|---|\n|Docker|27|\n\n~~~bash\ndocker --version\n~~~',
            }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message }] }))
      return
    }
    if (calls.length === 8) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const [index, command] of [
        'docker ps',
        'docker stats --no-stream',
      ].entries()) {
        const delta = {
          tool_calls: [
            {
              index,
              id: 'draft' + index,
              type: 'function',
              function: {
                name: 'command_draft',
                arguments: JSON.stringify({ command }),
              },
            },
          ],
        }
        res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
      return
    }
    const message =
      calls.length === 6
        ? {
            role: 'assistant',
            tool_calls: [
              {
                type: 'function',
                id: 'workflow',
                function: {
                  name: 'propose_workflow',
                  arguments: JSON.stringify({
                    name: '流程演示',
                    steps: ['步骤甲', '步骤乙'],
                  }),
                },
              },
            ],
          }
        : calls.length === 1
          ? {
              role: 'assistant',
              content: '先确认负载',
              tool_calls: [
                {
                  type: 'function',
                  id: 'diag',
                  function: {
                    name: 'diagnostic_plan',
                    arguments: JSON.stringify({ checks: ['load', 'disk'] }),
                  },
                },
              ],
            }
          : {
              role: 'assistant',
              content: calls.length === 2 ? '计划就绪' : '分析完成',
            }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message }] }))
  })
  model.listen(0, '127.0.0.1')
  await once(model, 'listening')
  let counter = 0,
    used = 0,
    idle = 0
  const keys = ssh2.utils.generateKeyPairSync('ed25519')
  const server = new ssh2.Server({ hostKeys: [keys.private] }, (client) => {
    client.on('error', () => {})
    client.on('authentication', (ctx) =>
      ctx.method === 'password' && ctx.password === 'demo'
        ? ctx.accept()
        : ctx.reject(),
    )
    client.on('ready', () =>
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (accept) => accept())
        session.on('window-change', (accept) => accept?.())
        session.on('exec', (accept, reject, info) => {
          if (info.command.includes('/proc/stat')) {
            const stream = accept()
            const percent = [19, 28, 25, 32, 65, 42, 31, 32, 19, 20, 34, 29][
              counter % 12
            ]
            used += percent
            idle += 100 - percent
            const free = Math.round(
              16777216 * (0.4 + 0.03 * Math.sin(counter++)),
            )
            stream.write(
              `cpu  ${used} 0 0 ${idle} 0 0 0 0\n16777216\n${free}\n/dev/test 104857600 45508198 59349402 44% /\nNET ${counter * 524288} ${counter * 102400}\nIO ${counter * 262144} ${counter * 81920}\n101 12.4 2.1 node\n102 4.2 0.8 nginx\n`,
            )
            stream.exit(0)
            stream.end()
            return
          }
          if (info.command === 'docker --version') {
            const stream = accept()
            stream.write('Docker version 27')
            stream.exit(0)
            stream.end()
            return
          }
          if (info.command !== 'uptime') return reject()
          const channel = accept()
          channel.write('private-test-result')
          channel.exit(0)
          channel.end()
        })
        session.on('shell', (accept) => {
          const ch = accept()
          if (shots)
            ch.write(
              '\x1b[36mShuttle Shell Ready\x1b[0m\r\n\r\n\x1b[32mtest@lab\x1b[0m:\x1b[34m~/workspace\x1b[0m $ ls -lh\r\ntotal 16K\r\ndrwxr-xr-x  4 test  staff  128B Dec 30 10:14  \x1b[34mconfigs\x1b[0m\r\ndrwxr-xr-x  8 test  staff  256B Dec 30 10:16  \x1b[34mlogs\x1b[0m\r\n-rw-r--r--  1 test  staff  1.2K Dec 31 08:42  README.md\r\n\r\n\x1b[32mtest@lab\x1b[0m:\x1b[34m~/workspace\x1b[0m $ ',
            )
          else ch.write('Shuttle Shell Ready\r\n$ ')
          ch.on('data', (data) => ch.write(data))
        })
        session.on('sftp', (accept) => {
          const s = accept()
          s.on('REALPATH', (id) =>
            s.name(id, [
              { filename: '/home/test', longname: '/home/test', attrs: {} },
            ]),
          )
          const attrs = {
            mode: 0o100644,
            size: 15,
            uid: 1,
            gid: 1,
            atime: 1,
            mtime: 1,
          }
          for (const op of ['LSTAT', 'FSTAT'])
            s.on(op, (id) => s.attrs(id, attrs))
          s.on('OPEN', (id) => s.handle(id, Buffer.from('f')))
          s.on('READ', (id) => s.data(id, Buffer.from('remote demo txt')))
          s.on('OPENDIR', (id) => s.handle(id, Buffer.from('h')))
          let sent = false
          s.on('READDIR', (id) => {
            if (sent) return s.status(id, 1)
            sent = true
            s.name(id, [
              {
                filename: 'demo.txt',
                longname: 'demo.txt',
                attrs: { mode: 0o100644, size: 15 },
              },
              ...(shots
                ? [
                    'config',
                    'logs',
                    'public',
                    'app.yml',
                    'README.md',
                    'server.js',
                    'package.json',
                  ].map((filename, i) => ({
                    filename,
                    longname: filename,
                    attrs: { mode: i < 3 ? 0o40755 : 0o100644, size: i * 724 },
                  }))
                : []),
            ])
          })
          s.on('CLOSE', (id) => s.status(id, 0))
        })
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const fp =
    'SHA256:' +
    createHash('sha256')
      .update(ssh2.utils.parseKey(keys.public).getPublicSSH())
      .digest('base64')
      .replace(/=+$/, '')
  write('trust', { id: 'trust:' + JSON.stringify(['127.0.0.1', port]), fp })
  const js = (source) => win.webContents.executeJavaScript(source)
  const shots = process.env.SHUTTLE_UI === '1'
  async function shot(name, width = 1280, height = 840) {
    if (!shots) return
    win.setContentSize(width, height)
    await new Promise((resolve) => setTimeout(resolve, 360))
    if (name.endsWith('compact')) {
      assert.ok(
        await js(
          "document.documentElement.scrollWidth<=innerWidth && Array.from(document.querySelectorAll('.hostCard, .workspace>.body, .workspace>header, .files>.tools, .chat')).every(x=>!x.offsetWidth || x.scrollWidth <= x.clientWidth+1)",
        ),
        name + ' overflow',
      )
      return
    }
    const picture = await win.webContents.capturePage()
    fs.writeFileSync(
      path.resolve('docs/' + name + '.png'),
      picture.resize({ width: Math.min(1120, width) }).toPNG(),
    )
  }
  const wait = async (expr) => {
    for (let i = 0; i < 60; i++) {
      if (await js('!!(' + expr + ')')) return
      await new Promise((r) => setTimeout(r, 80))
    }
    throw Error(
      'UI timeout: ' + expr + ' ' + (await js('document.body.innerText')),
    )
  }
  async function theme(index, id) {
    await js("document.querySelectorAll('.rail button')[4].click()")
    await wait("document.querySelector('.themeChoices')")
    await js(
      "document.querySelectorAll('.themeChoices button')[" +
        index +
        '].click()',
    )
    if (id) await wait("document.documentElement.dataset.theme==='" + id + "'")
  }
  async function goHome() {
    await js("document.querySelector('.rail button').click()")
    await wait("document.querySelector('.hostCard')")
  }
  try {
    if (shots) {
      const names = [
        'API Gateway',
        'Web Server 01',
        'Redis Cache',
        '构建服务器',
        '测试数据库',
        '日志服务',
        '开发机 · Shanghai',
        'Docker Lab',
      ]
      for (const [i, name] of names.entries())
        write('host', {
          type: 'host',
          id: 'ui-' + i,
          name,
          address: '192.0.2.' + (11 + i),
          env: ['生产环境', '测试环境', '开发环境'][Math.floor(i / 3)],
          user: ['deploy', 'admin', 'ops'][i % 3],
          port: 22,
          favorite: i === 0 || i === 4,
          lastConnected:
            i % 4 === 3 ? undefined : Date.now() - (i + 1) * 7230000,
        })
      const loaded = once(win.webContents, 'did-finish-load')
      win.reload()
      await loaded
      await wait("document.querySelectorAll('.hostCard').length===8")
      await shot('hosts-demo')
      await shot('hosts-compact', 980, 680)
      await theme(2, 'warm')
      await shot('themes-demo', 1280, 920)
      await goHome()
      await shot('hosts-warm')
      await theme(1, 'nord')
      await goHome()
      await shot('hosts-nord')
      await theme(0, 'deep')
      await goHome()
      for (const [i] of names.entries()) write('fixture', { id: 'ui-' + i })
    }
    await js(`(async()=>{
 const {call}=window.shuttle
 const a=await call('save',{type:'host',name:'本机测试',env:'测试/本地',address:'127.0.0.1',port:${port},user:'test',ai:true})
 if(a.hosts.length!==1)throw Error('Host persistence failed')
 const b=await call('save',{type:'model',base:'http://127.0.0.1:${model.address().port}/v1',model:'test',name:'本机模型'})
 const c=await call('save',{type:'agent',name:'测试助手',kind:'terminal',skills:[{name:'两步检查',steps:['第一步','第二步']}],diagnostics:true,planning:true,tools:true,prompt:'测试',modelId:b.models[0].id})
 if(c.agents.length!==1)throw Error('Agent persistence failed')
 })()`)
    const loaded = once(win.webContents, 'did-finish-load')
    win.reload()
    await loaded
    await wait('document.querySelector(".home .card")')
    await wait('document.querySelector("details details .card")')
    const colors = () =>
      js(
        "['body','.rail','.hostCard','.hostToolbar .bar'].map(q=>getComputedStyle(document.querySelector(q)).backgroundColor)",
      )
    const deep = await colors()
    await theme(1, 'nord')
    await goHome()
    const nord = await colors()
    await theme(2, 'warm')
    await goHome()
    const warm = await colors()
    for (let i = 0; i < deep.length; i++)
      assert.equal(new Set([deep[i], nord[i], warm[i]]).size, 3)
    const reloaded = once(win.webContents, 'did-finish-load')
    win.reload()
    await reloaded
    await wait("document.querySelector('.hostCard')")
    assert.deepEqual(await colors(), warm)
    assert.equal(
      await js('getComputedStyle(document.documentElement).colorScheme'),
      'light',
    )
    await theme(3)
    const debuggerAPI = win.webContents.debugger
    debuggerAPI.attach('1.3')
    try {
      for (const [value, id] of [
        ['light', 'warm'],
        ['dark', 'deep'],
      ]) {
        await debuggerAPI.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value }],
        })
        await wait("document.documentElement.dataset.theme==='" + id + "'")
      }
    } finally {
      debuggerAPI.detach()
    }
    await theme(0, 'deep')
    assert.equal(
      await js("document.querySelector('select[aria-label=终端配色]').value"),
      '跟随应用',
    )
    console.log(
      'Application themes, system appearance and saved preference passed',
    )
    await js("document.querySelectorAll('.rail button')[4].click()")
    await wait("document.querySelector('select[aria-label=终端配色]')")
    await js(`{
    const select=document.querySelector('select[aria-label=终端配色]')
    select.value='自定义';select.dispatchEvent(new Event('change',{bubbles:true}))
    const field=document.querySelector('input[placeholder=给当前外观方案命名]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'demo-theme')
    field.dispatchEvent(new Event('input',{bubbles:true}))
    }`)
    await wait("document.querySelectorAll('.colors input').length===7")
    await js(
      "[...document.querySelectorAll('button')].find(b=>b.textContent==='保存外观方案').click()",
    )
    await wait("document.body.innerText.includes('demo-theme')")
    await shot('appearance-demo')
    await js("document.querySelector('.rail button').click()")
    await wait("document.querySelector('button[title=收藏主机]')")
    console.log('Named terminal appearance passed')
    await js("document.querySelector('button[title=收藏主机]').click()")
    await wait("document.querySelector('button[title=取消收藏]')")
    for (const label of ['终端', 'SFTP']) {
      await js(
        `[...document.querySelectorAll('.home .card button')].find(b=>b.textContent==='${label}').click()`,
      )
      await wait('document.querySelector(".modal input")')
      await js(
        `document.querySelector('.modal input').value='demo';document.querySelector('.modal').requestSubmit()`,
      )
      if (label === '终端') {
        await wait(
          `document.querySelector('.xterm-rows')?.textContent.includes('Shuttle Shell Ready')`,
        )
        await js("document.querySelector('.workspace header button').click()")
        await wait("document.querySelector('.chat select')")
        await shot('terminal-demo')
        const termBG = () =>
          js(
            "getComputedStyle(document.querySelector('.term')).backgroundColor",
          )
        const bg = await termBG()
        await theme(2, 'warm')
        assert.equal(await termBG(), bg)
        await js(`{
          const el=document.querySelector('select[aria-label=终端配色]')
          el.value='跟随应用';el.dispatchEvent(new Event('change',{bubbles:true}))
        }`)
        await js("document.querySelectorAll('.rail button')[1].click()")
        await wait("document.querySelector('.term').offsetWidth>0")
        assert.notEqual(await termBG(), bg)
        await shot('terminal-warm')
        console.log('Independent and linked SSH palettes passed')
        await shot('terminal-compact', 980, 640)
        if (shots)
          assert.ok(
            await js(
              "document.querySelector('.chat>footer').getBoundingClientRect().bottom<=innerHeight",
            ),
          )
        if (shots) win.setContentSize(1280, 840)
        const click = (label) =>
          js(
            `[...document.querySelectorAll('button')].find(b=>b.offsetWidth&&b.textContent.trim()===${JSON.stringify(label)}).click()`,
          )
        const fill = (selector, value) =>
          js(`{
          const input=document.querySelector(${JSON.stringify(selector)})
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)})
          input.dispatchEvent(new Event('input',{bubbles:true}))
        }`)
        const originalBox = dialog.showMessageBox
        // Keep the desktop fixture independent of the user's system keychain.
        const { encryptString, decryptString, isEncryptionAvailable } =
          safeStorage
        try {
          dialog.showMessageBox = async () => ({ response: 1 })
          Object.assign(safeStorage, {
            encryptString: (text) => Buffer.from(text).reverse(),
            decryptString: (bytes) => bytes.reverse().toString(),
            isEncryptionAvailable: () => true,
          })
          await click('○ 录制')
          await wait("document.body.innerText.includes('停止录制')")
          await js(`{
            const input=document.querySelector('.line input')
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'record-demo')
            input.dispatchEvent(new Event('input',{bubbles:true}))
          }`)
          await wait(
            "document.querySelector('.line button[title=执行命令]:enabled')",
          )
          await js(
            "document.querySelector('.line button[title=执行命令]').click()",
          )
          await wait(
            "document.querySelector('.xterm-rows').textContent.includes('record-demo')",
          )
          await click('● 停止录制')
          await wait("document.body.innerText.includes('○ 录制')")
          await js("document.querySelector('.rail button').click()")
          await click('会话记录')
          await wait(
            "document.querySelector('.modal')?.textContent.includes('回放')",
          )
          await click('回放')
          await wait(
            "document.querySelector('.playback .xterm-rows')?.textContent.includes('record-demo')",
          )
          await click('返回')
          await click('删除')
          await wait(
            "!document.querySelector('.modal')?.textContent.includes('回放')",
          )
          await click('关闭')
          await js("document.querySelectorAll('.rail button')[1].click()")
          console.log(
            'Recording, local playback and removal passed with fixture storage',
          )
        } finally {
          dialog.showMessageBox = originalBox
          Object.assign(safeStorage, {
            encryptString,
            decryptString,
            isEncryptionAvailable,
          })
        }
        const choose = async (i) =>
          js(
            `{const s=document.querySelector('.chat>select');s.selectedIndex=${i};s.dispatchEvent(new Event('change',{bubbles:true}))}`,
          )
        await choose(1)
        await wait("document.querySelector('.chat .workflow')")
        await fill('.chat textarea', '排查负载')
        await click('发送')
        await wait("document.body.innerText.includes('计划就绪')")
        const ask = dialog.showMessageBox
        try {
          dialog.showMessageBox = async (_, options) => ({
            response: options.detail.includes('uptime') ? 1 : 0,
          })
          await click('核对并运行')
          await wait(
            "document.querySelector('.diagnosis textarea')?.value.includes('private-test-result')",
          )
        } finally {
          dialog.showMessageBox = ask
        }
        assert.equal(calls.length, 2)
        await fill('.diagnosis textarea', 'reviewed-output')
        await click('发送以上结果并继续分析')
        await wait("document.body.innerText.includes('分析完成')")
        assert.ok(calls[2].includes('reviewed-output'))
        assert.ok(!calls.join('').includes('private-test-result'))
        console.log('Reviewed diagnostic follow-up passed')
        await js(
          `{const el=document.querySelector('.workflow select');el.value='0';el.dispatchEvent(new Event('change',{bubbles:true}))}`,
        )
        await wait("document.querySelector('.chat>textarea').value==='第一步'")
        await click('发送本步')
        await wait("document.querySelector('.chat>textarea').value==='第二步'")
        assert.equal(calls.length, 4)
        await click('发送本步')
        await wait("!document.querySelector('.workflow small')")
        assert.ok(calls[4].includes('第一步') && calls[4].includes('第二步'))
        await fill('.chat>textarea', '制定计划')
        await click('发送')
        await wait("document.body.innerText.includes('采纳计划')")
        await click('采纳计划')
        await wait("document.querySelector('.chat>textarea').value==='步骤甲'")
        assert.equal(calls.length, 6)
        await click('批准并发送本步')
        await wait("document.querySelector('.chat>textarea').value==='步骤乙'")
        await click('结束计划')
        assert.equal(calls.length, 7)
        await fill('.chat>textarea', '帮我看一下docker的运行情况')
        await click('发送')
        await wait(
          "document.querySelectorAll('.commandDraft').length===2 && !document.querySelector('.chat footer .lucide-square')",
        )
        assert.deepEqual(
          await js(
            "Array.from(document.querySelectorAll('.commandDraft pre'),e=>e.textContent)",
          ),
          ['docker ps', 'docker stats --no-stream'],
        )
        assert.equal(
          await js(
            "document.querySelector('.xterm-rows').textContent.includes('docker')",
          ),
          false,
        )
        assert.deepEqual(
          JSON.parse(calls[8])
            .messages.slice(-2)
            .map((m) => m.tool_call_id),
          ['draft0', 'draft1'],
        )
        console.log(
          'Multiple Docker command drafts displayed without execution',
        )
        await click('历史')
        await wait("document.body.innerText.includes('暂无存档')")
        await js("document.querySelector('.chat .modal header button').click()")
        await choose(0)
        await wait("document.querySelector('.chat .mode input')?.checked")
        await js(
          "document.querySelector('.chatGrip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))",
        )
        await wait("document.querySelector('.chat').offsetWidth===424")
        await fill('.chat textarea', 'Docker 装了吗？')
        await click('发送')
        await wait(
          "document.querySelector('.answer table')&&document.querySelector('.runLog pre')?.textContent.includes('Docker version 27')",
        )
        assert.match(
          JSON.parse(calls[10]).messages.at(-1).content,
          /Docker version 27/,
        )
        assert.equal(
          await js("document.querySelector('.answer strong').textContent"),
          '已安装',
        )
        if (process.env.SHUTTLE_ASSISTANT_SHOT) {
          await js("document.querySelector('.toast')?.click()")
          await new Promise((r) => setTimeout(r, 350))
          fs.writeFileSync(
            process.env.SHUTTLE_ASSISTANT_SHOT,
            (await win.webContents.capturePage()).toPNG(),
          )
        }
        const originalCopy = clipboard.writeText
        try {
          let copied
          clipboard.writeText = (t) => {
            copied = t
          }
          await js("document.querySelector('.snippet button').click()")
          await new Promise((resolve) => setTimeout(resolve, 100))
          assert.equal(copied, 'docker --version')
        } finally {
          clipboard.writeText = originalCopy
        }
        console.log(
          'Built-in assistant, SSH output, Markdown, copy and resize passed',
        )
        await js("document.querySelector('.runLog button').click()")
        await js("document.querySelector('.chat header button').click()")
        await click('常用命令')
        await wait("document.querySelector('.shell .modal')")
        await click('新增')
        await wait("document.querySelector('.shell .modal label')")
        await js(`document.querySelectorAll('.shell .modal label input').forEach((input,i)=>{
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,i?'example-command':'test')
          input.dispatchEvent(new Event('input',{bubbles:true}))
        })`)
        await click('保存')
        await wait("document.querySelector('.snippet')")
        await click('填入')
        await wait(
          "document.querySelector('.xterm-rows').textContent.includes('example-command')",
        )
        await js(`{
          const input=document.querySelector('.line input')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'sample-history')
          input.dispatchEvent(new Event('input',{bubbles:true}))
        }`)
        await wait(
          "document.querySelector('.line button[title=执行命令]:enabled')",
        )
        await js(
          "document.querySelector('.line button[title=执行命令]').click()",
        )
        await wait("document.querySelector('.line input').value===''")
        await js("document.querySelector('.line button').click()")
        await wait(
          "document.querySelector('.line .options').textContent.includes('sample-history')",
        )
        await click('左右分屏')
        await wait('document.querySelector(".modal input")')
        await js(
          "document.querySelector('.modal input').value='demo';document.querySelector('.modal').requestSubmit()",
        )
        await wait(
          "document.querySelectorAll('.deck.row .xterm-rows').length===2",
        )
        await wait(
          "document.querySelectorAll('.xterm-rows')[1].textContent.includes('Shuttle Shell Ready')",
        )
        assert.equal(
          await js(
            "document.querySelectorAll('.xterm-rows')[1].textContent.includes('example-command')",
          ),
          false,
        )
        await js(
          "window.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,shiftKey:true,code:'KeyP'}))",
        )
        await wait("document.querySelector('.quicklist')")
        await js(
          "Array.from(document.querySelectorAll('.quicklist button')).find(b=>b.textContent.includes('同步输入')).click()",
        )
        await wait(
          "document.querySelectorAll('.quick input[type=checkbox]').length===2",
        )
        await js(`{document.querySelectorAll('.quick input[type=checkbox]').forEach(el=>el.click())
        const input=document.querySelector('.quick input[placeholder]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'group-test')
        input.dispatchEvent(new Event('input',{bubbles:true}))}`)
        try {
          dialog.showMessageBox = async (_, opts) => ({
            response: opts.detail.includes('group-test') ? 1 : 0,
          })
          await click('仅同步填入')
          await wait(
            "Array.from(document.querySelectorAll('.xterm-rows')).filter(el=>el.textContent.includes('group-test')).length===2",
          )
        } finally {
          dialog.showMessageBox = ask
        }
        console.log(
          'Workflow review, quick palette and interactive broadcast passed',
        )
        await click('上下分屏')
        await wait(
          "document.querySelectorAll('.deck.column .workspace')[1]?.offsetTop>document.querySelector('.deck.column .workspace')?.offsetTop",
        )
        await click('合并')
        await wait("document.querySelectorAll('.workspace')[0].offsetWidth===0")
        await js(
          "window.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,shiftKey:true,code:'Digit4'}))",
        )
        await wait("document.querySelector('.ops')")
        await wait(
          "document.querySelector('.ops .settings header button:enabled')",
        )
        await click('开始采样')
        await wait(
          "document.querySelectorAll('.meter strong')[1]?.textContent==='60%'",
        )
        await wait(
          "document.querySelector('.processes')?.textContent.includes('nginx')",
        )
        if (process.env.SHUTTLE_CAPTURE === '1') {
          win.setContentSize(1280, 1130)
          for (let n = 0; counter < 12 && n < 140; n++)
            await new Promise((r) => setTimeout(r, 500))
          await wait(
            "document.querySelector('.meter strong').textContent==='29%'",
          )
          const picture = await win.webContents.capturePage()
          fs.writeFileSync(
            path.resolve('docs/operations-demo.png'),
            picture.resize({ width: 1120 }).toPNG(),
          )
        }
        await click('停止采样')
        await click('SSH 隧道')
        await wait("document.querySelector('.ops form')")
        await click('资源监控')
        await wait(
          "document.querySelectorAll('.meter strong')[1]?.textContent.includes('%')",
        )
        assert.equal(await js("!!document.querySelector('.processes')"), false)
        await click('批量命令')
        await wait("document.querySelector('.hostpick')")
        assert.equal(
          await js("document.querySelectorAll('.hostpick').length"),
          1,
        )
        await js(`{document.querySelector('.hostpick input').click()
        const input=document.querySelector('.ops input[placeholder]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'uptime')
        input.dispatchEvent(new Event('input',{bubbles:true}))}`)
        try {
          dialog.showMessageBox = async (_, options) => ({
            response: options.detail.includes('uptime') ? 1 : 0,
          })
          await click('核对并执行')
          await wait(
            "document.querySelector('.ops pre')?.textContent==='private-test-result'",
          )
        } finally {
          dialog.showMessageBox = ask
        }
        console.log(
          'Agent steps, shortcuts, monitoring, host deduplication and batch approval passed',
        )
        await js("document.querySelector('.rail button').click()")
      } else {
        await wait(`document.body.innerText.includes('demo.txt')`)
        if (shots) await js("document.querySelector('.toast')?.click()")

        await shot('sftp-compact', 980, 640)
        if (shots) win.setContentSize(1280, 840)
        await js(
          "Array.from(document.querySelectorAll('.pane:last-child .file')).find(el=>el.textContent.includes('demo.txt')).querySelector('input').click()",
        )
        await wait("document.querySelector('button[title^=编辑远程]:enabled')")
        await js("document.querySelector('button[title^=编辑远程]').click()")
        await wait(
          "document.querySelector('.cm-content')?.textContent.includes('remote demo txt')",
        )
        assert.equal(
          await js(
            "getComputedStyle(document.querySelector('.cm-editor')).backgroundColor",
          ),
          warm[1],
        )
        await js("document.querySelector('.editor footer button').click()")
        await wait("!document.querySelector('.codebox')")
        console.log('SFTP CodeMirror preview passed')
        const file = path.join(app.getPath('userData'), 'test-drop.txt')
        fs.writeFileSync(file, 'local content')
        const previous = dialog.showMessageBox
        let preview = ''
        dialog.showMessageBox = async (_, opts) => {
          preview = opts.detail
          return { response: 0 }
        }
        const debuggerApi = win.webContents.debugger
        debuggerApi.attach('1.3')
        try {
          await js(
            `{const f=document.createElement('input');f.type='file';f.id='native-file';document.body.appendChild(f)}`,
          )
          const { root } = await debuggerApi.sendCommand('DOM.getDocument')
          const { nodeId } = await debuggerApi.sendCommand(
            'DOM.querySelector',
            { nodeId: root.nodeId, selector: '#native-file' },
          )
          await debuggerApi.sendCommand('DOM.setFileInputFiles', {
            nodeId,
            files: [file],
          })
          await js(`{
            const dataTransfer=new DataTransfer()
            dataTransfer.items.add(document.querySelector('#native-file').files[0])
            document.querySelector('.pane:last-child').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
          }`)
          for (let i = 0; i < 40 && !preview; i++)
            await new Promise((r) => setTimeout(r, 50))
          assert.match(
            preview,
            /test-drop[.]txt/,
            await js('document.body.innerText'),
          )
          assert.match(preview, /home\/test/)
          assert.equal(
            await js(
              "document.querySelector('.queue').textContent.includes('test-drop')",
            ),
            false,
          )
        } finally {
          debuggerApi.detach()
          dialog.showMessageBox = previous
        }
        const folder = dialog.showOpenDialog
        try {
          const localFolder = shots
            ? path.join(app.getPath('userData'), 'workspace')
            : app.getPath('userData')
          if (shots) {
            fs.mkdirSync(localFolder)
            for (const dir of ['config', 'assets', 'scripts'])
              fs.mkdirSync(path.join(localFolder, dir))
            for (const name of [
              'app.yml',
              'README.md',
              'changelog.md',
              'server.js',
            ])
              fs.writeFileSync(
                path.join(localFolder, name),
                'demo'.repeat(name.length * 105),
              )
          }
          dialog.showOpenDialog = async () => ({ filePaths: [localFolder] })
          await js(
            "document.querySelector('.pane:first-child .center').click()",
          )
          await wait("document.querySelector('.pane:first-child .file')")
          if (shots) {
            await js(
              "Array.from(document.querySelectorAll('.pane:first-child .file')).find(el=>el.textContent.includes('README.md')).querySelector('input').click()",
            )
            await shot('sftp-warm')
          }
          await js("document.querySelector('.compare button').click()")
          await wait(
            "document.querySelector('.pane:last-child').textContent.includes('仅此侧')",
          )
        } finally {
          dialog.showOpenDialog = folder
        }
        console.log('File drop cancellation and comparison passed')
        await js(`{
          const input=document.querySelector('.compare input')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'missing-file')
          input.dispatchEvent(new Event('input',{bubbles:true}))
        }`)
        await wait("document.body.innerText.includes('无匹配项')")
        assert.equal(
          await js('document.querySelectorAll(".workspace").length'),
          3,
        )
        await js("document.querySelectorAll('.rail button')[1].click()")
        await wait(`document.body.innerText.includes('Shuttle Shell Ready')`)
      }
    }
    const original = {
      showMessageBox: dialog.showMessageBox,
      showSaveDialog: dialog.showSaveDialog,
      showOpenDialog: dialog.showOpenDialog,
    }
    try {
      const filePath = path.join(app.getPath('userData'), 'demo.shuttle')
      dialog.showSaveDialog = async () => ({ filePath })
      dialog.showOpenDialog = async () => ({ filePaths: [filePath] })
      dialog.showMessageBox = async () => ({ response: 1 })
      await js(
        "window.shuttle.call('backup',{mode:'export',password:'test-phrase-123'})",
      )
      const imported = await js(
        "window.shuttle.call('backup',{mode:'import',password:'test-phrase-123'})",
      )
      assert.equal(imported.hosts.length, 2)
      const csv = path.join(app.getPath('userData'), 'hosts.csv')
      fs.writeFileSync(
        csv,
        'name,address,user,env\nCSV,example.invalid,dev,dev/test',
      )
      dialog.showOpenDialog = async () => ({ filePaths: [csv] })
      const result = await js("window.shuttle.call('importHosts')")
      assert.equal(result.hosts.length, 3)
      const moved = await js(
        "window.shuttle.call('moveHost',{id:'" +
          result.hosts[2].id +
          "',env:'prod'})",
      )
      assert.equal(moved.hosts[2].env, 'prod')
      assert.equal(imported.models.length, 2)
      assert.equal(imported.agents[1].modelId, imported.models[1].id)
    } finally {
      Object.assign(dialog, original)
    }
    console.log('SSH, SFTP, Agent and backup desktop workflow passed')
  } finally {
    model.close()
    server.close()
  }
}
