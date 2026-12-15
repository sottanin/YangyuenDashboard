import { NextRequest, NextResponse } from 'next/server'
import { canAccessChart, canAccessMenu, canAccessWorkspace, getCurrentAdmin } from '@/lib/auth/admin'
import { CHART_CATALOG } from '@/lib/auth/chartCatalog'
import { MENU_CATALOG } from '@/lib/auth/menuCatalog'
import { prisma } from '@/lib/prisma'

export async function POST(request: NextRequest): Promise<NextResponse> {
  const admin = await getCurrentAdmin()
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let source: Record<string, unknown>
  try {
    const reader = request.body?.getReader()
    if (!reader) throw new Error()
    let bytes = 0
    const chunks: Uint8Array[] = []
    try {
      while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 2048) { await reader.cancel(); return NextResponse.json({ error: 'Too large' }, { status: 413 }) }; chunks.push(chunk.value) }
    } finally { reader.releaseLock() }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    source = value as Record<string, unknown>
  } catch { return NextResponse.json({ error: 'Invalid export event' }, { status: 400 }) }
  const { chartKeys, workspaceId, exportId, stage, filename, rowCount } = source
  if (!Array.isArray(chartKeys) || chartKeys.length < 1 || chartKeys.length > 2 || chartKeys.some((key) => typeof key !== 'string') || new Set(chartKeys).size !== chartKeys.length || typeof exportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(exportId) || typeof stage !== 'string' || !['attempted', 'browser-triggered', 'failed'].includes(String(stage)) || typeof filename !== 'string' || !/^[a-zA-Z0-9_-]{1,160}\.xlsx$/.test(filename) || !(rowCount === null || typeof rowCount === 'number' && Number.isSafeInteger(rowCount) && rowCount >= 0 && rowCount <= 10000000) || !(workspaceId === 'all' || typeof workspaceId === 'number' && Number.isSafeInteger(workspaceId) && workspaceId > 0)) return NextResponse.json({ error: 'Invalid export event' }, { status: 400 })
  const charts = chartKeys.map((key: unknown) => CHART_CATALOG.find((chart) => chart.key === key))
  if (charts.some((chart) => !chart || !canAccessChart(admin, chart.key) || !canAccessMenu(admin, chart.menuKey)) || !canAccessWorkspace(admin, workspaceId) || charts.some((chart) => chart?.menuKey !== charts[0]?.menuKey)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (workspaceId !== 'all' && !await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } })) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const chart = charts[0]!
  try {
    // Serialize actor budget and duplicate checks across application instances.
    const result = await prisma.$transaction(async (tx): Promise<'ok' | 'limited'> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`excel-export:${admin.id}`}))`
      const action = `excel.export.${stage}`
      const recent = await tx.systemLog.count({ where: { actorId: admin.id, action: { startsWith: 'excel.export.' }, occurredAt: { gt: new Date(Date.now() - 60000) } } })
      if (recent >= 120) return 'limited'
      if (await tx.systemLog.findFirst({ where: { actorId: admin.id, correlationId: exportId, action }, select: { id: true } })) return 'ok'
      await tx.systemLog.create({ data: { category: 'usage', action, outcome: stage === 'failed' ? 'failed' : stage === 'attempted' ? 'running' : 'success', severity: stage === 'failed' ? 'warning' : 'info', actorId: admin.id, actorName: admin.username, workspaceId: workspaceId === 'all' ? null : workspaceId, entityType: 'chart', entityId: chart.key, route: MENU_CATALOG.find((menu) => menu.key === chart.menuKey)?.href, correlationId: exportId, summary: `Excel export ${stage}: ${charts.map((item) => item!.label).join(' / ')}`, metadata: { source: 'browser-notification', chartKeys: charts.map((item) => item!.key), chartNames: charts.map((item) => item!.label), filename, rowCount, stage, diskSaveVerified: false } } })
      return 'ok'
    })
    return result === 'limited' ? NextResponse.json({ error: 'Export activity rate limit exceeded' }, { status: 429 }) : NextResponse.json({ ok: true })
  } catch { return NextResponse.json({ error: 'Could not record export event' }, { status: 503 }) }
}
