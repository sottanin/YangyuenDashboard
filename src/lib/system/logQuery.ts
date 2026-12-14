import { Prisma, SystemLog } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { allowedWorkspaceIds, CurrentAdmin, isSuperAdmin } from '@/lib/auth/admin'

export function logScope(admin: CurrentAdmin): Prisma.SystemLogWhereInput {
  return isSuperAdmin(admin) ? {} : { workspaceId: { in: allowedWorkspaceIds(admin) ?? [] } }
}

export async function readLogFeed(admin: CurrentAdmin, params: URLSearchParams) {
  const hours = [24, 168, 720].includes(Number(params.get('hours'))) ? Number(params.get('hours')) : 24
  const since = params.get('from') ? new Date(params.get('from')!) : new Date(Date.now() - hours * 3600000)
  const until = params.get('to') ? new Date(params.get('to')!) : new Date()
  if (!Number.isFinite(since.getTime()) || !Number.isFinite(until.getTime()) || until <= since || until.getTime() - since.getTime() > 90 * 86400000) throw new Error('Invalid date range')
  const numericPage = Number(params.get('page') ?? 1)
  const requestedPage = Number.isSafeInteger(numericPage) ? Math.max(1, Math.min(numericPage, 10000)) : 1
  const scopeIds = allowedWorkspaceIds(admin) ?? []
  const scope = isSuperAdmin(admin) ? Prisma.sql`TRUE` : scopeIds.length ? Prisma.sql`s."workspaceId" IN (${Prisma.join(scopeIds)})` : Prisma.sql`FALSE`
  const batch = isSuperAdmin(admin) && !params.get('workspaceId') ? Prisma.sql`
    UNION ALL SELECT jsonb_build_object(
      'id', 'batch:' || b.id, 'occurredAt', to_char(b."startedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'recordedAt', to_char(b."startedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'category', 'batch', 'action', 'batch.run', 'severity', CASE WHEN b.status IN ('failed','error') THEN 'error' ELSE 'info' END,
      'outcome', CASE WHEN b.status IN ('completed','success') THEN 'success' WHEN b.status IN ('failed','error') THEN 'failed' ELSE b.status END,
      'actorId', NULL, 'actorName', CASE WHEN b."tokenName" = 'ScheduledBatchPipeline' THEN 'Scheduler' ELSE 'System' END,
      'actorType', 'system', 'workspaceId', NULL, 'entityType', 'batch', 'entityId', b.id,
      'summary', coalesce(b."tokenName", 'Batch job') || ' · ' || b.status, 'requestId', NULL, 'correlationId', b.id,
      'jobId', b.id, 'route', NULL, 'httpMethod', NULL, 'statusCode', NULL,
      'durationMs', CASE WHEN b."finishedAt" IS NOT NULL THEN floor(extract(epoch FROM (b."finishedAt" - b."startedAt")) * 1000) ELSE NULL END,
      'metadata', jsonb_build_object('totalFetched', b."totalFetched", 'totalInserted', b."totalInserted", 'totalUpdated', b."totalUpdated", 'pagesScanned', b."pagesScanned", 'status', b.status)
    ) AS event, b."startedAt" AS time FROM "BatchJobLog" b WHERE b."startedAt" >= ${since} AND b."startedAt" <= ${until}
  ` : Prisma.empty
  const filters: Prisma.Sql[] = []
  for (const key of ['category', 'outcome', 'severity'] as const) if (params.get(key)) filters.push(Prisma.sql`event->>${key} = ${params.get(key)!.slice(0, 30)}`)
  if (params.get('workspaceId')) filters.push(Prisma.sql`event->>'workspaceId' = ${String(Number(params.get('workspaceId')) || -1)}`)
  if (params.get('actor')) filters.push(Prisma.sql`position(${params.get('actor')!.slice(0, 80).toLowerCase()} IN lower(event->>'actorName')) > 0`)
  const q = (params.get('q') ?? '').slice(0, 120).toLowerCase()
  if (q) filters.push(Prisma.sql`position(${q} IN lower(concat_ws(' ', event->>'summary', event->>'entityId', event->>'requestId'))) > 0`)
  const cte = Prisma.sql`WITH events AS (
    SELECT to_jsonb(s) || jsonb_build_object('occurredAt', to_char(s."occurredAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'recordedAt', to_char(s."recordedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS event, s."occurredAt" AS time FROM "SystemLog" s
    WHERE ${scope} AND s."occurredAt" >= ${since} AND s."occurredAt" <= ${until} ${batch}
  ), filtered AS (SELECT * FROM events WHERE ${filters.length ? Prisma.join(filters, ' AND ') : Prisma.sql`TRUE`})`
  const stats = await prisma.$queryRaw<{ total: bigint; activeUsers: bigint; errors: bigint; failedJobs: bigint }[]>(Prisma.sql`${cte}
    SELECT count(*) AS total, count(DISTINCT event->>'actorId') AS "activeUsers",
    count(*) FILTER (WHERE event->>'severity' = 'error') AS errors,
    count(*) FILTER (WHERE event->>'category' = 'batch' AND event->>'outcome' = 'failed') AS "failedJobs" FROM filtered`)
  const total = Number(stats[0].total)
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / 25)))
  const bucketSeconds = until.getTime() - since.getTime() <= 86400000 ? 3600 : 86400
  const [rows, grouped, workspaces] = await Promise.all([
    prisma.$queryRaw<{ event: SystemLog }[]>(Prisma.sql`${cte} SELECT event FROM filtered ORDER BY time DESC, event->>'id' COLLATE "C" DESC OFFSET ${(page - 1) * 25} LIMIT 25`),
    prisma.$queryRaw<{ bucket: number; category: string; count: bigint }[]>(Prisma.sql`${cte}
      SELECT floor(extract(epoch FROM time) / ${bucketSeconds})::double precision * ${bucketSeconds} AS bucket,
      event->>'category' AS category, count(*) AS count FROM filtered GROUP BY bucket, event->>'category' ORDER BY bucket`),
    prisma.workspace.findMany({ where: isSuperAdmin(admin) ? {} : { id: { in: scopeIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  const buckets: { time: string; count: number; usage: number; audit: number; batch: number; error: number; auth: number; system: number }[] = []
  for (let time = Math.floor(since.getTime() / (bucketSeconds * 1000)) * bucketSeconds; time <= until.getTime() / 1000; time += bucketSeconds) {
    const categories = { usage: 0, audit: 0, batch: 0, error: 0, auth: 0, system: 0 }
    let count = 0
    for (const group of grouped) if (group.bucket === time) { count += Number(group.count); if (Object.hasOwn(categories, group.category)) categories[group.category as keyof typeof categories] += Number(group.count) }
    buckets.push({ time: new Date(time * 1000).toISOString(), count, ...categories })
  }
  return { logs: rows.map((row) => row.event), total, page, summary: { activeUsers: Number(stats[0].activeUsers), events: total, errors: Number(stats[0].errors), failedJobs: Number(stats[0].failedJobs) }, buckets, workspaces, updatedAt: new Date().toISOString(), warnings: [] }
}
