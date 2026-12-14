import { NextRequest, NextResponse } from 'next/server'
import { canAccessMenu, getCurrentAdmin, isSuperAdmin } from '@/lib/auth/admin'
import { logScope } from '@/lib/system/logQuery'
import { prisma } from '@/lib/prisma'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const admin = await getCurrentAdmin()
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canAccessMenu(admin, 'system-logs')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params
  try {
    if (id.startsWith('batch:') && isSuperAdmin(admin)) {
      const job = await prisma.batchJobLog.findUnique({ where: { id: id.slice(6) } })
      if (!job) return NextResponse.json({ error: 'Event not found' }, { status: 404 })
      const log = { id, occurredAt: job.startedAt, recordedAt: job.startedAt, category: 'batch', action: 'batch.run',
        severity: ['failed', 'error'].includes(job.status) ? 'error' : 'info', outcome: ['completed', 'success'].includes(job.status) ? 'success' : ['failed', 'error'].includes(job.status) ? 'failed' : job.status,
        actorId: null, actorName: job.tokenName === 'ScheduledBatchPipeline' ? 'Scheduler' : 'System', actorType: 'system', workspaceId: null,
        entityType: 'batch', entityId: job.id, summary: `${job.tokenName ?? 'Batch job'} · ${job.status}`, requestId: null, correlationId: job.id, jobId: job.id,
        route: null, httpMethod: null, statusCode: null, durationMs: job.finishedAt ? job.finishedAt.getTime() - job.startedAt.getTime() : null,
        metadata: { totalFetched: job.totalFetched, totalInserted: job.totalInserted, totalUpdated: job.totalUpdated, pagesScanned: job.pagesScanned, status: job.status } }
      const related = await prisma.systemLog.findMany({ where: { jobId: job.id }, orderBy: { occurredAt: 'asc' }, take: 50 })
      return NextResponse.json({ log, related }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const log = await prisma.systemLog.findFirst({ where: { AND: [{ id }, logScope(admin)] } })
    if (!log) return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    const related = log.correlationId ? await prisma.systemLog.findMany({ where: { AND: [logScope(admin), { correlationId: log.correlationId, id: { not: id } }] }, orderBy: { occurredAt: 'asc' }, take: 50 }) : []
    return NextResponse.json({ log, related }, { headers: { 'Cache-Control': 'no-store' } })
  } catch { return NextResponse.json({ error: 'Unable to load event' }, { status: 500 }) }
}
