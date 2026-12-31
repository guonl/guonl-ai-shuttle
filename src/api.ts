import { useEffect, useRef } from 'react'
export type Kind = 'terminal' | 'sftp'
export type Skill = { name: string; steps: string[] }
export type Config = {
  planning?: boolean
  mcpMode?: string
  mcpCommand?: string
  mcpArgs?: string
  mcpURL?: string
  mcpTools?: string[]
  mcpToken?: string
  clearToken?: boolean
  skills?: Skill[]
  id: string
  name: string
  type: 'host' | 'agent' | 'model'
  address: string
  port: number
  user: string
  env: string
  dir: string
  ai: boolean
  favorite?: boolean
  lastConnected?: number
  jump?: string
  diagnostics?: boolean
  key: string
  keyId?: string
  password?: string
  saved: boolean
  remember: boolean
  base: string
  model: string
  kind: Kind
  prompt: string
  modelId: string
  tools: boolean
  rounds: number
  temperature?: number
  maxTokens?: number
  timeout?: number
}
export type Data = { hosts: Config[]; agents: Config[]; models: Config[] }
export type Tab = { id: string; host: Config; kind: Kind; closed?: string }
export type Event = { id: string; type: string; data: any }
declare global {
  interface Window {
    shuttle: {
      drop: (id: string, remote: string, files: File[]) => Promise<boolean>
      call: (action: string, data?: unknown) => Promise<any>
      listen: (fn: (event: Event) => void) => () => void
    }
  }
}
export const call = window.shuttle.call
export function listen(id: string, fn: (event: Event) => void) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(
    () =>
      window.shuttle.listen((e) => {
        if (e.id === id) ref.current(e)
      }),
    [id],
  )
}
export function warn(e: unknown) {
  window.dispatchEvent(
    new CustomEvent('notice', {
      detail: String(e)
        .replace(/^Error: Error invoking remote method 'shuttle': /, '')
        .replace(/^Error: /, ''),
    }),
  )
}
