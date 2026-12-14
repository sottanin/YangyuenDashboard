import { NextRequest, NextResponse } from 'next/server'
import { canAccessMenu, canAccessWorkspace, getCurrentAdmin } from '@/lib/auth/admin'
import { MENU_CATALOG } from '@/lib/auth/menuCatalog'
import { writeSystemLog } from '@/lib/system/logging'
import { prisma } from '@/lib/prisma'

async function readActivityBody(request: NextRequest): Promise<unknown> {
  if (!request.body) throw new Error('Invalid activity')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 2048) {
        await reader.cancel()
        throw new RangeError('Too large')
      }
      chunks.push(chunk.value)
    }
  } finally { reader.releaseLock() }
  const body = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength }
  return JSON.parse(new TextDecoder().decode(body)) as unknown
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const admin = await getCurrentAdmin()
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (Number(request.headers.get('content-length') ?? 0) > 2048) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  // A cross-route actor budget bounds stored telemetry, independently of client headers.
  const usageCount = await prisma.systemLog.count({ where: { actorId: admin.id, category: 'usage', occurredAt: { gt: new Date(Date.now() - 60000) } } })
  if (usageCount >= 30) return NextResponse.json({ error: 'Activity rate limit exceeded' }, { status: 429, headers: { 'Retry-After': '60' } })
  let body: unknown
  try { body = await readActivityBody(request) } catch (error) { return NextResponse.json({ error: error instanceof RangeError ? 'Too large' : 'Invalid activity' }, { status: error instanceof RangeError ? 413 : 400 }) }
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid activity' }, { status: 400 })
  const source = body as Record<string, unknown>
  const menu = MENU_CATALOG.find((item) => item.href === source.path)
  if (!menu || !canAccessMenu(admin, menu.key)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const workspaceId = typeof source.workspaceId === 'number' && Number.isSafeInteger(source.workspaceId) ? source.workspaceId : null
  if (workspaceId !== null && !canAccessWorkspace(admin, workspaceId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  // Bound repeated browser notifications without retaining IPs or trusting claimed actor identity.
  const recent = await prisma.systemLog.findFirst({ where: { actorId: admin.id, category: 'usage', route: menu.href, workspaceId, occurredAt: { gt: new Date(Date.now() - 10000) } }, select: { id: true } })
  if (!recent) await writeSystemLog({ category: 'usage', action: 'page.view', outcome: 'success', actorId: admin.id, actorName: admin.username, workspaceId, route: menu.href, entityType: 'page', summary: `Viewed ${menu.label}`, metadata: { source: 'browser-notification' } })
  return NextResponse.json({ ok: true })
}
