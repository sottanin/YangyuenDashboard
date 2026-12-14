import { randomUUID } from 'crypto'
import { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { canAccessWorkspace, CurrentAdmin, getCurrentAdmin } from '@/lib/auth/admin'
import { prisma } from '@/lib/prisma'

export async function writeSystemLog(data: Prisma.SystemLogCreateInput): Promise<void> {
  try { await prisma.systemLog.create({ data }) }
  catch { console.error('[SystemLog] Event persistence failed') }
}

async function resolveWorkspace(request: NextRequest | null, route: string, admin: CurrentAdmin | null): Promise<number | null> {
  if (!request || !admin) return null
  // Global administration cannot be relabelled as workspace-visible by adding
  // an unrelated query/body field to an otherwise valid request.
  if (['/api/admin-users', '/api/roles', '/api/config', '/api/batch', '/api/workspaces'].some((prefix) => route === prefix || route.startsWith(`${prefix}/`)) && route !== '/api/workspaces/[id]') return null
  const pathname = request.nextUrl.pathname
  const parts = pathname.split('/')
  // Read existing ownership before the handler, so DELETE retains the original scope.
  let workspaceId: number | null = null
  if (route.startsWith('/api/contracts/token/[id]')) workspaceId = (await prisma.tokenContract.findUnique({ where: { id: parts[4] }, select: { workspaceId: true } }))?.workspaceId ?? null
  else if (route.startsWith('/api/contracts/address/[id]')) workspaceId = (await prisma.addressContract.findUnique({ where: { id: parts[4] }, select: { workspaceId: true } }))?.workspaceId ?? null
  else if (route === '/api/workspaces/[id]') workspaceId = (await prisma.workspace.findUnique({ where: { id: Number(parts[3]) || -1 }, select: { id: true } }))?.id ?? null
  else if (route.startsWith('/api/nft-instances/[')) workspaceId = (await prisma.tokenContract.findUnique({ where: { normalizedAddress: parts[3].toLowerCase() }, select: { workspaceId: true } }))?.workspaceId ?? null
  else if (route.includes('/annotations/[id]')) workspaceId = (await prisma.chartAnnotation.findUnique({ where: { id: parts.at(-1) }, select: { workspaceSelectionId: true } }))?.workspaceSelectionId ?? null
  if (workspaceId === null) {
    const candidate = Number(request.nextUrl.searchParams.get('workspaceId') ?? request.nextUrl.searchParams.get('workspace'))
    if (Number.isSafeInteger(candidate) && candidate > 0) workspaceId = candidate
  }
  if (workspaceId === null && request.headers.get('content-type')?.includes('application/json')) {
    const clone = request.clone()
    const reader = clone.body?.getReader()
    if (reader) {
      let bytes = 0; const chunks: Uint8Array[] = []
      try {
        while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 4096) break; chunks.push(chunk.value) }
        if (bytes <= 4096) { const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (value && typeof value === 'object') { const source = value as Record<string, unknown>; const raw = source.workspaceId ?? source.workspace; const candidate = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw; if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate > 0) workspaceId = candidate } }
      } catch { /* Malformed input remains the handler's validation responsibility. */ }
      finally { void reader.cancel().catch(() => undefined) }
    }
  }
  if (workspaceId === null || !canAccessWorkspace(admin, workspaceId)) return null
  return await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }) ? workspaceId : null
}

/** No request payloads, query strings, headers, exception text or response bodies are retained. */
export function withSystemLog<T extends unknown[]>(route: string, method: string, handler: (...args: T) => Promise<Response>): (...args: T) => Promise<Response> {
  return async (...args: T): Promise<Response> => {
    const started = Date.now()
    const admin = await getCurrentAdmin()
    const req = args[0] instanceof NextRequest ? args[0] : null
    let workspaceId: number | null = null
    try { workspaceId = await resolveWorkspace(req, route, admin) } catch { /* Auditing must not replace handler errors. */ }
    let status = 500
    try {
      const response = await handler(...args)
      status = response.status
      return response
    } finally {
      const mutation = method !== 'GET'
      if (mutation || status >= 400) {
        const entityId = req ? new URL(req.url).pathname.split('/').at(-1)?.slice(0, 120) : undefined
        await writeSystemLog({
          category: status >= 500 ? 'error' : route.includes('/batch/') ? 'batch' : 'audit',
          action: `${method} ${route}`, summary: `${method} ${route}`,
          outcome: status === 401 || status === 403 ? 'denied' : status >= 400 ? 'failed' : 'success',
          severity: status >= 500 ? 'error' : status >= 400 ? 'warning' : 'info',
          actorId: admin?.id, actorName: admin?.username ?? 'Unknown', actorType: admin ? 'admin' : 'anonymous',
          workspaceId, route, httpMethod: method, statusCode: status, durationMs: Date.now() - started,
          entityType: route.split('/')[2], entityId, requestId: randomUUID(),
        })
      }
    }
  }
}
