import path from 'node:path'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const valid = (name) =>
  typeof name === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(name)
export function mcpSettings({
  mcpURL = '',
  mcpTools = [],
  mcpMode,
  mcpCommand = '',
  mcpArgs = '',
}) {
  if (
    !Array.isArray(mcpTools) ||
    mcpTools.length > 16 ||
    !mcpTools.every(valid)
  )
    throw Error('请选择最多 16 个有效工具')
  if (mcpMode === 'stdio') {
    if (
      !path.isAbsolute(mcpCommand) ||
      /[\x00-\x1f]/.test(mcpCommand) ||
      mcpCommand.length > 1024 ||
      typeof mcpArgs !== 'string' ||
      mcpArgs.length > 2048 ||
      mcpArgs.includes('\0')
    )
      throw Error('请填写本机可执行文件绝对路径，参数最多 2048 字符')
    return {
      mcpMode,
      mcpCommand,
      mcpArgs,
      mcpURL: '',
      mcpTools: [...new Set(mcpTools)],
    }
  }
  if (!mcpURL.trim()) return { mcpURL: '', mcpTools: [] }
  const url = new URL(mcpURL)
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw Error(
      'MCP 需使用 HTTPS 或本机 HTTP，地址不能包含凭据、查询参数或片段',
    )
  return { mcpURL: url.href, mcpTools: [...new Set(mcpTools)] }
}
export async function withMcp(config, token, signal, fn, approveStart) {
  const { mcpURL, mcpTools, mcpMode, mcpCommand, mcpArgs } = mcpSettings(config)
  const client = new Client({ name: 'Shuttle', version: '0.1.0' })
  const local = mcpMode === 'stdio'
  const args = local ? mcpArgs.split(/\r?\n/).filter(Boolean) : []
  const endpoint = local ? JSON.stringify([mcpCommand, ...args]) : mcpURL
  if (
    local &&
    !(await approveStart?.(
      '允许启动本机 MCP 程序？',
      endpoint + '\n程序将使用当前用户权限运行，请只允许可信程序。',
      '启动一次',
    ))
  )
    throw Error('未启动本机 MCP')
  signal.throwIfAborted()
  const transport = local
    ? new StdioClientTransport({ command: mcpCommand, args, stderr: 'ignore' })
    : new StreamableHTTPClientTransport(new URL(mcpURL), {
        requestInit: {
          headers: token ? { Authorization: 'Bearer ' + token } : {},
        },
        fetch: (url, opts) =>
          fetch(url, {
            ...opts,
            redirect: 'error',
            signal: AbortSignal.any([
              signal,
              ...(opts.signal ? [opts.signal] : []),
            ]),
          }),
      })
  try {
    await client.connect(transport, { signal })
    const list = new Map()
    let cursor
    for (let page = 0; page < 10; page++) {
      const res = await client.listTools({ cursor }, { signal })
      for (const t of res.tools)
        if (valid(t.name) && list.size < 128) list.set(t.name, t)
      cursor = res.nextCursor
      if (!cursor || list.size >= 128) break
    }
    const tools = mcpTools.map((name, i) => {
      const t = list.get(name)
      if (!t) throw Error('MCP 工具不可用，请重新发现工具：' + name)
      if (JSON.stringify(t.inputSchema).length > 16384)
        throw Error('MCP 参数定义过大')
      return {
        type: 'function',
        function: {
          name: 'mcp_' + i,
          description: name + ' ' + (t.description || '').slice(0, 512),
          parameters: t.inputSchema,
        },
      }
    })
    return await fn({
      names: [...list.keys()],
      tools,
      async run(alias, args, model, confirm) {
        const name = mcpTools[tools.findIndex((t) => t.function.name === alias)]
        if (
          !name ||
          !args ||
          typeof args !== 'object' ||
          Array.isArray(args) ||
          JSON.stringify(args).length > 1500
        )
          throw Error('MCP 工具未授权或参数无效')
        signal.throwIfAborted()
        if (
          !(await confirm(
            '允许调用外部工具 ' + name + '？',
            endpoint +
              '\n此操作可能修改外部数据。发送的参数为\n' +
              JSON.stringify(args),
            '调用一次',
          ))
        )
          return '用户拒绝调用，请停止。'
        signal.throwIfAborted()
        const result = await client.callTool(
          { name, arguments: args },
          undefined,
          { signal },
        )
        const output = result.content
          .filter((x) => x.type === 'text')
          .map((x) => x.text)
          .join('\n')
          .slice(0, 1500)
        if (!output) return '没有可分享的文本结果'
        signal.throwIfAborted()
        const content = JSON.stringify({
          isError: !!result.isError,
          text: output,
        })
        if (
          !(await confirm(
            '将以下 MCP 结果发送给模型？',
            model + '\n' + name + ' · 最多 1500 字符\n' + content,
            '发送一次',
          ))
        )
          return '用户拒绝分享结果，请停止。'
        signal.throwIfAborted()
        return content
      },
    })
  } finally {
    await client.close()
  }
}
