import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { CONFIG_DEFAULTS, validateConfigValue, ConfigKey } from '@/lib/system/config'

/** Bounded hourly cleanup. Existing BatchJobLog business/job records are retained. */
export async function pruneSystemLogs(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(93422001) AS locked`
    if (!locked[0]?.locked) return
    const recent = await tx.systemLog.findFirst({ where: { action: 'logs.retention', occurredAt: { gt: new Date(Date.now() - 3600000) } }, select: { id: true } })
    if (recent) return
    const keys: ConfigKey[] = ['logRetentionUsageDays', 'logRetentionErrorDays', 'logRetentionAuditDays']
    const rows = await tx.systemConfig.findMany({ where: { key: { in: keys } } })
    const values = Object.fromEntries(rows.map((row) => [row.key, row.value]))
    const days = (key: ConfigKey): number => Number(validateConfigValue(key, values[key] ?? CONFIG_DEFAULTS[key]) === null ? values[key] ?? CONFIG_DEFAULTS[key] : CONFIG_DEFAULTS[key])
    const now = Date.now()
    const criteria: Prisma.SystemLogWhereInput = { OR: [
      { category: 'usage', occurredAt: { lt: new Date(now - days('logRetentionUsageDays') * 86400000) } },
      { category: { in: ['error', 'batch', 'system'] }, occurredAt: { lt: new Date(now - days('logRetentionErrorDays') * 86400000) } },
      { category: { notIn: ['usage', 'error', 'batch', 'system'] }, occurredAt: { lt: new Date(now - days('logRetentionAuditDays') * 86400000) } },
    ] }
    const expired = await tx.systemLog.findMany({ where: criteria, select: { id: true }, orderBy: { occurredAt: 'asc' }, take: 1000 })
    const deleted = expired.length ? await tx.systemLog.deleteMany({ where: { id: { in: expired.map((row) => row.id) } } }) : { count: 0 }
    await tx.systemLog.create({ data: { category: 'system', action: 'logs.retention', outcome: 'success', actorName: 'Scheduler', actorType: 'scheduler', summary: 'Log retention maintenance completed', metadata: { deleted: deleted.count, limit: 1000, usageDays: days('logRetentionUsageDays'), errorDays: days('logRetentionErrorDays'), auditDays: days('logRetentionAuditDays') } } })
  })
}
