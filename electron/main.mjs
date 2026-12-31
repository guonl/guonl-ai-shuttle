import { builtin, runner } from './assistant.mjs'
import { appendSample, rules } from './trends.mjs'
import { withMcp, mcpSettings } from './mcp.mjs'
import { importHosts, capture } from './library.mjs'
import { validateSkills } from './skills.mjs'
import { compareText, preview, approveSync } from './sync.mjs'
import { batch, forward, sample, broadcast } from './operations.mjs'
import { desktop } from './desktop.mjs'
import { collect, restore, encode, decode } from './backup.mjs'
import { checkpointKey } from './resume.mjs'
import { diagnose } from './diagnostics.mjs'
import { openText, saveText } from './editor.mjs'
import { archive } from './history.mjs'
import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  safeStorage,
  clipboard,
} from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  route,
  dropped,
  connect,
  list,
  remote,
  prepare,
  enqueue,
  filename,
} from './ssh.mjs'
import { runAgent, endpoint } from './agent.mjs'

const smoke = process.argv.includes('--smoke')
if (smoke)
  app.setPath(
    'userData',
    fs.mkdtempSync(path.join(app.getPath('temp'), 'shuttle-test-')),
  )
app
  .whenReady()
  .then(async () => {
    const db = new DatabaseSync(
      path.join(app.getPath('userData'), 'shuttle.db'),
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, type TEXT, data TEXT)',
    )
    const read = (id) =>
      JSON.parse(
        db.prepare('SELECT data FROM records WHERE id=?').get(id)?.data ||
          'null',
      )
    const write = (type, obj) =>
      db
        .prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)')
        .run(obj.id, type, JSON.stringify(obj))
    const all = (type) =>
      db
        .prepare('SELECT data FROM records WHERE type=?')
        .all(type)
        .map((row) => {
          const { encrypted, ...data } = JSON.parse(row.data)
          return { ...data, saved: !!encrypted }
        })
    const snapshot = () => ({
      hosts: all('host'),
      models: all('model'),
      agents: all('agent'),
    })
    const sessions = new Map(),
      keys = new Map()
    const page = pathToFileURL(
      path.join(import.meta.dirname, '../dist/index.html'),
    ).href
    const win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 980,
      minHeight: 640,
      backgroundColor: '#10141c',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(import.meta.dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    if (!smoke) win.once('ready-to-show', () => win.show())
    win.webContents.on('before-input-event', (event, input) => {
      if (
        input.key === 'F5' ||
        ((input.control || input.meta) && input.key.toLowerCase() === 'r')
      )
        event.preventDefault()
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.session.setPermissionRequestHandler((_wc, _p, cb) =>
      cb(false),
    )
    const send = (event) => {
      if (!win.isDestroyed()) win.webContents.send('event', event)
    }
    const confirm = async (message, detail, ok) =>
      (
        await dialog.showMessageBox(win, {
          type: 'warning',
          message,
          detail,
          buttons: ['取消', ok],
          defaultId: 0,
          cancelId: 0,
        })
      ).response === 1
    async function verify(host, fp) {
      const id = 'trust:' + JSON.stringify([host.address, Number(host.port)])
      const known = read(id)
      if (known) {
        if (known.fp === fp) return true
        if (
          !(await confirm(
            '警告：服务器指纹已变化，连接已阻止',
            host.address +
              '\n原指纹 ' +
              known.fp +
              '\n新指纹 ' +
              fp +
              '\n请通过独立渠道核实。确认服务器已更换后，可移除旧记录并重新连接。',
            '移除旧记录',
          ))
        )
          return false
        db.prepare('DELETE FROM records WHERE id=? AND type=?').run(id, 'trust')
        return false
      }
      if (
        !(await confirm(
          '首次连接，请核对服务器指纹',
          host.address + ':' + host.port + '\n' + fp,
          '信任并连接',
        ))
      )
        return false
      if (read(id)) return read(id).fp === fp
      write('trust', { id, fp })
      return true
    }
    function seal(text) {
      if (
        !safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' &&
          ['basic_text', 'unknown'].includes(
            safeStorage.getSelectedStorageBackend(),
          ))
      )
        throw Error('当前系统无安全存储，请取消记住或启用系统密钥环')
      return safeStorage.encryptString(text).toString('base64')
    }
    function secret(obj) {
      return obj.encrypted
        ? safeStorage.decryptString(Buffer.from(obj.encrypted, 'base64'))
        : ''
    }
    function get(id, type) {
      const item = read(id)
      if (!item || item.type !== type) throw Error('配置不存在')
      return item
    }
    const previous = read('lastTabs')?.hosts || [],
      terminalTabs = new Map()
    function remember() {
      write('tabs', {
        id: 'lastTabs',
        hosts: [...terminalTabs.values()],
      })
    }
    function finish(s, reason = '') {
      const rec = s?.recording
      if (!rec) return
      clearTimeout(rec.timer)
      delete s.recording
      let message = '录制已结束，没有输出'
      try {
        if (rec.frames.length) {
          write('recording', {
            type: 'recording',
            id: randomUUID(),
            name: s.host.name,
            start: rec.start,
            bytes: rec.bytes,
            duration: rec.frames.at(-1)[0],
            encrypted: seal(JSON.stringify(rec.frames)),
          })
          message = reason + '已保存到主机管理 → 会话记录'
        }
      } catch {
        message = '录制保存失败，请检查系统密钥环和磁盘空间'
      }
      send({ id: s.id, type: 'recorded', data: message })
    }
    function save(data) {
      const { type, name } = data
      if (!['host', 'model', 'agent'].includes(type) || !name.trim())
        throw Error('配置无效')
      const old = data.id ? get(data.id, type) : {}
      const obj = { id: old.id || randomUUID(), type, name: name.trim() }
      if (type === 'host') {
        const { address, user, key, dir, env, ai } = data
        const port = Number(data.port)
        if (
          !address.trim() ||
          !user.trim() ||
          !Number.isInteger(port) ||
          port < 1 ||
          port > 65535
        )
          throw Error('主机信息无效')
        Object.assign(obj, {
          address: address.trim(),
          user: user.trim(),
          port,
          key: keys.get(data.keyId) || (key === old.key ? key : ''),
          dir,
          env,
          favorite: !!old.favorite,
          lastConnected: old.lastConnected,
          ai: !!ai,
          jump: data.jump || '',
        })
        route(obj, (id) => get(id, 'host'))
      } else if (type === 'model') {
        endpoint(data.base)
        const { temperature, maxTokens, timeout = 60 } = data
        if (
          !data.model.trim() ||
          !Number.isInteger(timeout) ||
          timeout < 5 ||
          timeout > 600 ||
          (temperature !== undefined &&
            (!Number.isFinite(temperature) ||
              temperature < 0 ||
              temperature > 2)) ||
          (maxTokens !== undefined &&
            (!Number.isInteger(maxTokens) || maxTokens < 1))
        )
          throw Error('模型参数无效')
        Object.assign(obj, {
          base: data.base.trim(),
          model: data.model.trim(),
          temperature,
          maxTokens,
          timeout,
        })
      } else {
        get(data.modelId, 'model')
        Object.assign(obj, mcpSettings(data))
        if (obj.mcpURL && data.mcpToken) obj.encrypted = seal(data.mcpToken)
        else if (obj.mcpURL && old.mcpURL === obj.mcpURL && !data.clearToken)
          obj.encrypted = old.encrypted
        Object.assign(obj, {
          kind: data.kind,
          prompt: data.prompt,
          modelId: data.modelId,
          tools: data.tools,
          planning: !!data.planning,
          diagnostics: data.kind === 'terminal' && !!data.diagnostics,
          rounds: data.rounds,
          skills: validateSkills(data.skills),
        })
      }
      if (type !== 'agent' && data.remember) {
        if (data.password) {
          obj.encrypted = seal(data.password)
        } else if (
          ['base', 'address', 'port', 'user', 'key'].every(
            (k) => old[k] === obj[k],
          )
        )
          obj.encrypted = old.encrypted
        else if (old.encrypted)
          throw Error('连接信息改变，请重新输入凭据或取消记住')
      }
      write(type, obj)
      for (const s of sessions.values()) s.abort?.abort()
      return snapshot()
    }
    let batchBusy = false
    const desk = desktop(win, read, write, smoke, () => sessions.size > 0)
    ipcMain.handle('shuttle', async (e, action, d = {}) => {
      if (e.sender !== win.webContents || e.senderFrame?.url !== page)
        throw Error('无效窗口')
      if (action === 'copy') {
        if (typeof d.text !== 'string' || d.text.length > 4000000)
          throw Error('复制内容过长')
        clipboard.writeText(d.text)
        return
      }
      if (action === 'desktop') return desk.run(d)
      if (action === 'favorite') {
        const host = get(d.id, 'host')
        write('host', { ...host, favorite: !host.favorite })
        return snapshot()
      }
      if (action === 'backup') {
        const filters = [{ name: 'Shuttle', extensions: ['shuttle'] }]
        if (d.mode === 'export') {
          const { filePath } = await dialog.showSaveDialog(win, {
            filters,
            defaultPath:
              'Shuttle-' + new Date().toISOString().slice(0, 10) + '.shuttle',
          })
          if (!filePath) return
          const file = await encode(
            collect(snapshot(), read, secret, d.include),
            d.password,
          )
          await fs.promises.writeFile(filePath, file, { mode: 0o600 })
          return true
        }
        if (d.mode !== 'import') throw Error('操作无效')
        const { filePaths } = await dialog.showOpenDialog(win, {
          filters,
          properties: ['openFile'],
        })
        if (!filePaths.length) return
        const stat = await fs.promises.stat(filePaths[0])
        if (!stat.isFile() || stat.size > 8388608)
          throw Error('备份文件过大或不可读')
        const data = await decode(
          await fs.promises.readFile(filePaths[0]),
          d.password,
        )
        const rows = restore(data, seal)
        if (
          !(await confirm(
            '导入配置副本？',
            data.hosts.length +
              ' 台主机 · ' +
              data.models.length +
              ' 个模型 · ' +
              data.agents.length +
              ' 个角色。含凭据的条目 ' +
              rows.filter((r) => r.encrypted).length +
              ' 个。请在连接前核对地址。',
            '导入',
          ))
        )
          return
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const row of rows) write(row.type, row)
          db.exec('COMMIT')
        } catch (e) {
          db.exec('ROLLBACK')
          throw e
        }
        return snapshot()
      }
      if (action === 'broadcast') return broadcast(sessions, d, confirm)
      if (action === 'batch') {
        if (batchBusy) throw Error('已有批量任务')
        batchBusy = true
        try {
          return await batch(sessions, d.ids, d.command, confirm, (data) =>
            send({ type: 'batch', data }),
          )
        } finally {
          batchBusy = false
        }
      }
      if (action === 'importHosts') {
        const f = await dialog.showOpenDialog(win, {
          title: '导入 CSV · name,address,user,port,env,dir',
          properties: ['openFile'],
          filters: [{ name: '主机清单', extensions: ['csv'] }],
        })
        if (f.canceled) return snapshot()
        const file = f.filePaths[0]
        if (!fs.statSync(file).isFile() || fs.statSync(file).size > 1048576)
          throw Error('请选择 1 MiB 以内的 CSV 文件')
        const text = fs.readFileSync(file, 'utf8')
        const { hosts, skipped } = importHosts(text, all('host'))
        if (!hosts.length) throw Error('所有主机均已存在')
        if (
          await confirm(
            '新增 ' +
              hosts.length +
              ' 台主机，跳过 ' +
              skipped +
              ' 条重复记录？',
            hosts
              .slice(0, 8)
              .map(
                (h) => h.name + ' · ' + h.user + '@' + h.address + ':' + h.port,
              )
              .join('\n') + '\n不导入凭据，默认禁用 AI。',
            '导入',
          )
        ) {
          db.exec('BEGIN IMMEDIATE')
          try {
            for (const h of importHosts(text, all('host')).hosts)
              write('host', h)
            db.exec('COMMIT')
          } catch (e) {
            db.exec('ROLLBACK')
            throw e
          }
        }
        return snapshot()
      }
      if (action === 'moveHost') {
        const h = get(d.id, 'host')
        write('host', { ...h, env: d.env })
        return snapshot()
      }
      if (action === 'library')
        return {
          previous,
          records: db
            .prepare(
              "SELECT json_remove(data,'$.encrypted') AS meta FROM records WHERE type='recording' ORDER BY rowid DESC",
            )
            .all()
            .map((row) => JSON.parse(row.meta)),
        }
      if (action === 'play') return JSON.parse(secret(get(d.id, 'recording')))
      if (action === 'erase') {
        const rec = get(d.id, 'recording')
        if (
          await confirm(
            '永久删除这段录制？',
            rec.name + ' · ' + new Date(rec.start).toLocaleString(),
            '删除',
          )
        )
          db.prepare("DELETE FROM records WHERE type='recording' AND id=?").run(
            d.id,
          )
        return
      }
      if (action === 'load') return snapshot()
      if (action === 'save') return save(d)
      if (action === 'remove') {
        const obj = get(d.id, d.type)
        if (obj.type === 'host' && all('host').some((h) => h.jump === d.id))
          throw Error('此主机仍被用作跳板机')
        if (!['host', 'agent', 'model'].includes(obj.type))
          throw Error('操作无效')
        if (
          obj.type === 'model' &&
          all('agent').some((a) => a.modelId === obj.id)
        )
          throw Error('请先更改关联的 Agent')
        if (
          await confirm('删除配置及关联的命令和对话存档？', obj.name, '删除')
        ) {
          db.prepare(
            "DELETE FROM records WHERE type='history' AND ? IN (json_extract(data,'$.host'),json_extract(data,'$.agent'),json_extract(data,'$.model'))",
          ).run(obj.id)
          db.prepare('DELETE FROM records WHERE id=?').run(obj.id)
          if (obj.type === 'host')
            db.prepare(
              "DELETE FROM records WHERE type='metrics' AND json_extract(data,'$.host')=?",
            ).run(obj.id)
          if (obj.type === 'host')
            db.prepare('DELETE FROM records WHERE id=?').run(
              'commands:' + obj.id,
            )
          for (const s of sessions.values()) {
            s.abort?.abort()
            if (s.host.id === obj.id) s.close()
          }
        }
        return snapshot()
      }
      if (action === 'key') {
        const { filePaths } = await dialog.showOpenDialog(win, {
          properties: ['openFile'],
          title: '选择 SSH 私钥',
        })
        if (!filePaths.length) return
        const keyId = randomUUID()
        keys.set(keyId, filePaths[0])
        return { keyId, key: filePaths[0] }
      }
      if (action === 'discover') {
        const cfg = mcpSettings({ ...d, mcpTools: [] })
        if (!cfg.mcpURL && cfg.mcpMode !== 'stdio')
          throw Error('请填写 MCP 地址')
        const old = d.id ? get(d.id, 'agent') : null
        const token =
          d.mcpToken ||
          (!d.clearToken && old?.mcpURL === cfg.mcpURL ? secret(old) : '')
        return withMcp(
          cfg,
          token,
          AbortSignal.timeout(15000),
          (m) => m.names,
          confirm,
        )
      }
      if (action === 'test') {
        const model = get(d.id, 'model')
        await runAgent(
          { ...model, secret: secret(model) },
          { prompt: '回复 OK', tools: false },
          'terminal',
          [{ role: 'user', content: 'ping' }],
          null,
          AbortSignal.timeout((model.timeout || 60) * 1000),
          () => {},
        )
        return true
      }
      if (action === 'open') {
        const host = get(d.id, 'host')
        if (!['terminal', 'sftp'].includes(d.kind)) throw Error('未知工作区')
        const hops = route(host, (id) => get(id, 'host')).map((h) => ({
          ...h,
          password: d.credentials?.[h.id] || secret(h),
        }))
        const s = await connect(
          { ...host, password: d.password || secret(host) },
          d.kind,
          verify,
          (ev) => {
            const active = sessions.get(ev.id)
            if (
              ev.type === 'output' &&
              active?.recording &&
              !capture(active.recording, ev.data)
            )
              finish(active, '达到录制上限，')
            if (ev.type === 'closed') {
              finish(active)
              sessions.get(ev.id)?.abort?.abort()
              sessions.delete(ev.id)
            }
            send(ev)
          },
          hops,
        )
        s.parts = {
          get: read,
          set: (id, v) => write('part', { id, ...v }),
          delete: (id) =>
            db
              .prepare("DELETE FROM records WHERE type='part' AND id=?")
              .run(id),
        }
        s.host = host
        write('host', { ...get(host.id, 'host'), lastConnected: Date.now() })
        sessions.set(s.id, s)
        if (s.kind === 'terminal') {
          terminalTabs.set(s.id, host.id)
          remember()
        }
        return s.id
      }
      const s = sessions.get(d.id)
      if (action === 'close' && !s) {
        if (terminalTabs.delete(d.id)) remember()
        return true
      }
      if (!s || s.closed) throw Error('连接已关闭')
      const emit = (type, data) => send({ id: s.id, type, data })
      if (action === 'record' && s.kind === 'terminal') {
        if (s.recording) {
          finish(s)
          return false
        }
        if (
          !(await confirm(
            '开始录制 ' + s.host.name + ' 的终端输出？',
            '回显可能包含命令和敏感信息。录制加密保存在本机，达到 2 MiB、3 万帧、1 小时或断开时结束。',
            '开始录制',
          )) ||
          s.closed
        )
          return false
        seal('test')
        s.recording = { start: Date.now(), bytes: 0, frames: [] }
        const timer = setTimeout(() => finish(s, '达到录制上限，'), 3600000)
        s.recording.timer = timer
        return true
      }
      const resolveAgent = () =>
        d.agentId?.startsWith('builtin:')
          ? builtin(d.agentId, s.kind, d.agentId.slice(8))
          : get(d.agentId, 'agent')
      if (action === 'archive') {
        const agent = resolveAgent()
        if (!get(s.host.id, 'host').ai || agent.kind !== s.kind || s.abort)
          throw Error('当前对话不可用')
        const model = get(agent.modelId, 'model')
        if (
          d.op === 'delete' &&
          !(await confirm('永久删除这份对话存档？', agent.name, '删除'))
        )
          d.op = 'list'
        return archive(
          { read, write, seal, unseal: secret },
          { host: s.host, agent, model },
          d,
        )
      }
      if (action === 'commands' && s.kind === 'terminal') {
        const host = get(s.host.id, 'host')
        if (['address', 'user', 'port'].some((k) => host[k] !== s.host[k]))
          throw Error('主机已改变，请重新连接')
        const key = 'commands:' + s.host.id
        const items = read(key)?.items || []
        if (d.op === 'list') return items
        const { id, name, value } = d.item
        if (id && !items.some((i) => i.id === id)) throw Error('命令不存在')
        const next = items.filter((i) => i.id !== id)
        if (d.op === 'save') {
          if (
            !name.trim() ||
            name.length > 64 ||
            !value.trim() ||
            value.length > 4096 ||
            /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)
          )
            throw Error('请输入有效的单行命令')
          next.unshift({ id: id || randomUUID(), name: name.trim(), value })
        } else if (
          d.op !== 'delete' ||
          !(await confirm('删除常用命令？', name, '删除'))
        )
          return items
        write('commands', { id: key, items: next })
        return next
      }
      if (action === 'close') {
        if (
          s.jobs.length &&
          !(await confirm(
            '仍有传输任务',
            '断开会取消任务，可能留下不完整文件。',
            '取消任务并关闭',
          ))
        )
          return false
        if (
          s.tunnels.size &&
          !(await confirm(
            '关闭终端并停止转发？',
            s.host.name + ' 正在运行 ' + s.tunnels.size + ' 条隧道。',
            '停止并关闭',
          ))
        )
          return false
        s.close()
        if (terminalTabs.delete(s.id)) remember()
        return true
      }
      if (action === 'stop') {
        s.abort?.abort()
        return
      }
      if (action === 'diagnose' && s.kind === 'terminal') {
        const allowed = () => {
          const agent = get(d.agentId, 'agent'),
            host = get(s.host.id, 'host')
          return (
            host.ai &&
            agent.kind === 'terminal' &&
            agent.diagnostics &&
            ['user', 'address', 'port', 'jump'].every(
              (k) => host[k] === s.host[k],
            )
          )
        }
        return diagnose(s, d.key, confirm, allowed)
      }
      if (action === 'ask') {
        if (!get(s.host.id, 'host').ai || s.abort)
          throw Error('AI 已禁用或正在运行')
        const agent = resolveAgent()
        if (agent.kind !== s.kind) throw Error('工作区不匹配')
        const model = get(agent.modelId, 'model')
        if (Buffer.byteLength(JSON.stringify(d.attachment)) > 16384)
          throw Error('附件超过 16 KiB，请缩小选区')
        s.abort = new AbortController()
        try {
          const signal = AbortSignal.any([
            s.abort.signal,
            AbortSignal.timeout((model.timeout || 60) * 1000),
          ])
          const allowed = () => {
            const host = get(s.host.id, 'host')
            return (
              host.ai &&
              ['user', 'address', 'port', 'jump'].every(
                (k) => host[k] === s.host[k],
              )
            )
          }
          const builtIn =
            agent.id.startsWith('builtin:') && s.kind === 'terminal'
          if (builtIn && !allowed()) throw Error('主机配置已变化，请重新连接')
          const execute =
            builtIn && d.execute === true
              ? runner(s, signal, allowed, confirm, emit, model)
              : undefined
          if (builtIn && !execute) {
            agent.tools = false
            agent.prompt =
              '你是面向初学者的 Linux 运维顾问。当前仅问答，提供简洁的操作说明，不声称已执行或读取主机状态。'
          }
          const run = (external) =>
            runAgent(
              { ...model, secret: secret(model) },
              agent,
              s.kind,
              d.history,
              d.attachment,
              signal,
              emit,
              external,
              confirm,
              execute,
            )
          if (
            (agent.mcpURL || agent.mcpMode === 'stdio') &&
            agent.mcpTools?.length
          )
            await withMcp(agent, secret(agent), signal, run, confirm)
          else await run()
        } finally {
          s.abort = null
        }
        return
      }
      if (s.kind === 'terminal') {
        if (
          ['monitor', 'trends', 'thresholds', 'clearTrends'].includes(action)
        ) {
          const h = s.host
          const key =
            'metrics:' +
            JSON.stringify([h.id, h.address, h.port, h.user, h.jump || ''])
          const load = () =>
            read(key) || {
              id: key,
              host: h.id,
              points: [],
              rules: { cpu: 90, memory: 90, disk: 90 },
            }
          if (action === 'monitor') {
            const point = await sample(s, d.first)
            if (s.closed) throw Error('连接已关闭')
            const history = load()
            const row = appendSample(history, point)
            write('metrics', history)
            return { ...row, processes: point.processes }
          }
          if (
            action === 'clearTrends' &&
            (await confirm('清空本机采样历史？', h.name, '清空'))
          )
            write('metrics', { ...load(), points: [] })
          if (action === 'thresholds')
            write('metrics', { ...load(), rules: rules(d.rules) })
          return load()
        }
        if (
          action === 'tunnels' ||
          action === 'forward' ||
          action === 'stopForward'
        ) {
          if (action === 'forward') await forward(s, d.local, d.port, confirm)
          if (action === 'stopForward') s.tunnels.get(d.tunnel)?.stop()
          return [...s.tunnels.values()].map((t) => t.info)
        }
        if (action === 'ack') {
          s.pending = Math.max(0, s.pending - d.bytes)
          if (s.pending < 65536) s.stream.resume()
          return
        }
        if (action === 'input') {
          s.stream.write(d.value)
          return
        }
        if (action === 'resize') {
          s.stream.setWindow(d.rows, d.cols, 0, 0)
          return
        }
      } else {
        if (action === 'compareText') return compareText(s, d)
        if (action === 'preview') return preview(s, d)
        if (action === 'sync') {
          const jobs = await approveSync(s, d.key, confirm)
          if (jobs)
            void enqueue(s, jobs, (data) => emit('job', data)).then(() =>
              emit('refresh'),
            )
          return !!jobs
        }
        if (action === 'readText') return openText(s, d)
        if (action === 'saveText') return saveText(s, d, confirm)
        if (action === 'folder') {
          const { filePaths } = await dialog.showOpenDialog(win, {
            properties: ['openDirectory'],
          })
          if (!filePaths.length) return
          s.localRoot = await fs.promises.realpath(filePaths[0])
          s.local = null
          return list(s, 'local')
        }
        if (action === 'list' && ['local', 'remote'].includes(d.side))
          return list(s, d.side, d.dir)
        if (action === 'change') {
          const dir = s.remote.base
          if (d.token !== s.remote.token) throw Error('请刷新目录')
          const target = path.posix.join(dir, filename(d.name))
          if (d.op === 'mkdir') await remote(s, 'mkdir', target)
          else {
            const item = s.remote.files.find((f) => f.name === d.name)
            if (!item) throw Error('文件不存在')
            if (d.op === 'rename')
              await remote(
                s,
                'rename',
                target,
                path.posix.join(dir, filename(d.next)),
              )
            else if (
              d.op === 'remove' &&
              (await confirm(
                '永久删除远程条目？',
                s.host.name + '\n' + target,
                '永久删除',
              ))
            )
              await remote(s, item.dir ? 'rmdir' : 'unlink', target)
          }
          return list(s, 'remote', dir)
        }
        if (action === 'transfer' || action === 'dropFiles') {
          const drop =
            action === 'dropFiles' ? await dropped(s, d.paths, d.remote) : null
          const jobs = drop ? drop.jobs : await prepare(s, d)
          const ready = jobs.filter((j) => !j.conflict)
          if (!ready.length) throw Error('目标中已存在全部同名条目，已跳过')
          const up = !!drop || d.side === 'local'
          if (
            !(await confirm(
              (up ? '上传' : '下载') + ready.length + ' 个条目？',
              s.host.name +
                '\n' +
                (drop?.base ?? s.local.base) +
                (up ? ' → ' : ' ← ') +
                s.remote.base +
                '\n跳过同名 ' +
                (jobs.length - ready.length) +
                ' 项\n' +
                ready
                  .map(
                    (j) =>
                      j.name +
                      (s.parts.get(checkpointKey(s, j))
                        ? '（校验后续传）'
                        : '') +
                      (j.directory
                        ? '（含 ' +
                          (j.entries.length - 1) +
                          ' 项，跳过链接等 ' +
                          j.skipped +
                          ' 项）'
                        : ''),
                  )
                  .join('\n') +
                '\n共 ' +
                ready.reduce((n, j) => n + j.total, 0).toLocaleString() +
                ' 字节。除匹配断点外，同名目录整项跳过。',
              '确认传输',
            ))
          )
            return
          if (
            s.closed ||
            (!drop && s.local?.token !== d.local) ||
            s.remote.token !== d.remote
          )
            throw Error('目录已变化')
          void enqueue(s, jobs, (data) => emit('job', data)).then(() =>
            emit('refresh'),
          )
          return true
        }
        if (action === 'pause') {
          const job = s.jobs.find((j) => j.id === d.job)
          if (job?.entries && !job.sync) {
            job.pause = true
            job.ctrl.abort()
          }
          return
        }
        if (action === 'retry' || action === 'forget') {
          const job = s.retries.get(d.job)
          if (!job) throw Error('任务已失效')
          const key = checkpointKey(s, job)
          if (action === 'forget') {
            if (
              !(await confirm(
                '放弃断点？',
                job.directory
                  ? '保留目标中已完成的文件和临时文件。请使用同步目录补齐缺失内容。'
                  : '旧临时文件将保留在目标目录中，下次从头传输。',
                '放弃断点',
              ))
            )
              return
            if (s.closed || s.retries.get(d.job) !== job)
              throw Error('任务已失效')
            const keysToDrop = new Set([key])
            if (job.directory) {
              const pending = s.parts.get(key)?.pending
              if (pending) keysToDrop.add(pending)
            }
            for (const session of sessions.values()) {
              if (session.kind !== 'sftp') continue
              for (const task of session.jobs)
                if (
                  keysToDrop.has(checkpointKey(session, task)) ||
                  keysToDrop.has(
                    session.parts.get(checkpointKey(session, task))?.pending,
                  )
                )
                  throw Error('相关任务仍在传输，请先暂停')
            }
            for (const k of keysToDrop) s.parts.delete(k)
            s.retries.delete(d.job)
            emit('job', {
              id: job.id,
              name: job.name,
              status: '已放弃',
              up: job.up,
            })
            return
          }
          if (
            !(await confirm(
              '继续传输？',
              s.host.name +
                '\n' +
                job.local +
                (job.up ? ' → ' : ' ← ') +
                job.remote,
              '继续',
            ))
          )
            return
          if (s.closed || !s.retries.delete(d.job)) return
          void enqueue(s, [{ ...job, pause: false }], (data) =>
            emit('job', data),
          ).then(() => emit('refresh'))
          return
        }
        if (action === 'cancel') {
          s.jobs.find((j) => j.id === d.job)?.ctrl.abort()
          return
        }
      }
      throw Error('不支持的操作')
    })
    win.on('close', (e) => {
      if (e.defaultPrevented) return
      if (
        (batchBusy ||
          [...sessions.values()].some(
            (s) => s.jobs.length || s.tunnels.size,
          )) &&
        dialog.showMessageBoxSync(win, {
          message: '退出将断开连接和隧道，未完成的传输或批量任务可能中断',
          buttons: ['返回', '退出'],
        }) !== 1
      ) {
        e.preventDefault()
        desk.reset()
      }
    })
    win.on('closed', () => {
      for (const s of sessions.values()) s.close()
      app.quit()
    })
    win.webContents.on(
      'did-start-navigation',
      (_, url, inPlace, isMainFrame) => {
        if (isMainFrame && !inPlace)
          for (const s of sessions.values()) s.close()
      },
    )
    await win.loadURL(page)
    if (smoke) {
      await new Promise((r) => setTimeout(r, 700))
      const result = await win.webContents.executeJavaScript(
        'document.body.innerText',
      )

      await desk.run({ op: 'save', tray: true, updates: false })
      win.close()
      if (win.isDestroyed()) throw Error('tray close failed')
      await desk.run({ op: 'save', tray: false, updates: false })
      if (app.isPackaged) {
        if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')))
          throw Error('missing update config')
        await import('electron-updater')
        const status = await win.webContents.executeJavaScript(
          "window.shuttle.call('load').then(data=>data.hosts.length)",
        )
        console.log('Packaged smoke', status, result)
        app.exit(status === 0 && result.includes('新建主机') ? 0 : 1)
        return
      }
      const { smokeDesktop } = await import('../tests/desktop.mjs')
      await smokeDesktop(win, write)
      console.log(result)
      app.exit(result.includes('新建主机') ? 0 : 1)
    }
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
