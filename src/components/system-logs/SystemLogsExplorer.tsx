'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'
import { resolveColor } from '@/components/charts/chartUtils'

interface LogRow {
  id: string; occurredAt: string; category: string; action: string; severity: string; outcome: string
  actorName: string; actorId: string | null; actorType: string; workspaceId: number | null
  summary: string; entityType: string | null; entityId: string | null; requestId: string | null
  correlationId: string | null; jobId: string | null; route: string | null; httpMethod: string | null
  statusCode: number | null; durationMs: number | null; metadata: unknown
}
interface LogsResponse {
  logs: LogRow[]; total: number; page: number
  summary: { activeUsers: number; events: number; errors: number; failedJobs: number }
  buckets: ({ time: string; count: number } & Partial<Record<SeriesKey, number>>)[]; workspaces: { id: number; name: string }[]; updatedAt: string; warnings?: string[]
}
interface Filters { hours: string; from: string; to: string; category: string; q: string; actor: string; workspaceId: string; outcome: string; severity: string }
const defaults: Filters = { hours: '24', from: '', to: '', category: '', q: '', actor: '', workspaceId: '', outcome: '', severity: '' }
const series = [['usage', 'Usage', '--accent'], ['audit', 'Data & access', '--accent-2'], ['batch', 'Batch & Sync', '--success'], ['error', 'Errors', '--danger'], ['auth', 'Authentication', '--accent-3'], ['system', 'System', '--warn']] as const
type SeriesKey = typeof series[number][0]
function record(value: unknown): Record<string, unknown> | null { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null }
function changeRows(metadata: unknown): { field: string; before: unknown; after: unknown }[] {
  const details = record(metadata)
  const changes = details?.changes
  if (Array.isArray(changes)) return changes.flatMap((value: unknown) => { const row = record(value); return row && typeof row.field === 'string' ? [{ field: row.field, before: row.before, after: row.after }] : [] })
  const entries = record(changes)
  if (entries) return Object.entries(entries).map(([field, value]) => ({ field, before: record(value)?.before, after: record(value)?.after }))
  const before = record(details?.before); const after = record(details?.after)
  return before || after ? Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])).map((field) => ({ field, before: before?.[field], after: after?.[field] })) : []
}
function showValue(value: unknown): string { return value === undefined || value === null ? '—' : typeof value === 'string' ? value : JSON.stringify(value) }
const control = 'input min-h-11 w-full focus-visible:ring-2 focus-visible:ring-accent'
const button = 'btn btn-ghost min-h-11 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50'
const categories = [['', 'All'], ['usage', 'Usage'], ['audit', 'Data & access'], ['batch', 'Batch & Sync'], ['error', 'Errors'], ['auth', 'Authentication'], ['system', 'System']] as const
function timestamp(value: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value))
}
function Outcome({ value }: { value: string }): React.JSX.Element {
  return <span className={`pill ${['failed', 'denied'].includes(value) ? 'pill-danger' : value === 'success' || value === 'completed' ? 'pill-success' : 'pill-accent'}`}>{value}</span>
}

export function SystemLogsExplorer(): React.JSX.Element {
  const [filters, setFilters] = useState<Filters>(defaults)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<LogsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [selected, setSelected] = useState<LogRow | null>(null)
  const [related, setRelated] = useState<LogRow[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [detailRefresh, setDetailRefresh] = useState(0)
  const [chartColors, setChartColors] = useState<string[]>(series.map(() => 'currentColor'))
  const dialog = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const close = useCallback((): void => setSelected(null), [])

  useEffect(() => {
    const update = (): void => setChartColors(series.map(([, , variable]) => resolveColor(`rgb(var(${variable}))`)))
    const timer = window.setTimeout(update, 0)
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => { window.clearTimeout(timer); observer.disconnect() }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(async (): Promise<void> => {
      setLoading(true); setError('')
      try {
        const params = new URLSearchParams({ ...filters, page: String(page) })
        if (filters.hours === 'custom') {
          const start = new Date(`${filters.from}+07:00`); const end = new Date(`${filters.to}+07:00`)
          if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || end.getTime() - start.getTime() > 90 * 86400000) throw new Error('Choose a valid start and end time, with a range of at most 90 days (Bangkok time).')
          params.set('from', start.toISOString()); params.set('to', end.toISOString()); params.set('hours', '24')
        } else { params.delete('from'); params.delete('to') }
        const response = await fetch(`/api/system/logs?${params}`, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error(response.status === 401 ? 'Your session has expired. Please sign in again.' : response.status === 403 ? 'You do not have permission to view these logs.' : 'Unable to load events. Please retry.')
        const body = await response.json() as LogsResponse
        if (controller.signal.aborted) return
        setData(body)
        if (body.page !== page) setPage(body.page)
      } catch (failure: unknown) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Unable to load events')
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }, 300)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [filters, page, refresh])

  useEffect(() => {
    if (!autoRefresh || selected) return
    const interval = window.setInterval(() => { if (!document.hidden) setRefresh((value) => value + 1) }, 30000)
    return () => window.clearInterval(interval)
  }, [autoRefresh, selected])

  const selectedId = selected?.id
  useEffect(() => {
    if (!selectedId) return
    const controller = new AbortController()
    const timer = window.setTimeout(async (): Promise<void> => {
      setDetailLoading(true); setDetailError(''); setRelated([])
      try {
        const response = await fetch(`/api/system/logs/${encodeURIComponent(selectedId)}`, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('Event details are unavailable or access is restricted.')
        const body = await response.json() as { log: LogRow; related: LogRow[] }
        if (!controller.signal.aborted) { setSelected(body.log); setRelated(body.related) }
      } catch (failure: unknown) { if (!controller.signal.aborted) setDetailError(failure instanceof Error ? failure.message : 'Unable to load details') }
      finally { if (!controller.signal.aborted) setDetailLoading(false) }
    }, 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [selectedId, detailRefresh])

  const isOpen = Boolean(selected)
  useEffect(() => {
    if (!isOpen) return
    const panel = dialog.current
    if (!panel) return
    const oldOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const inert: { element: HTMLElement; previous: boolean }[] = []
    let branch: HTMLElement = panel
    while (branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling !== branch && sibling instanceof HTMLElement) { inert.push({ element: sibling, previous: sibling.inert }); sibling.inert = true }
      }
      if (branch.parentElement === document.body) break
      branch = branch.parentElement
    }
    const focusables = (): HTMLElement[] => Array.from(panel.querySelectorAll<HTMLElement>('button, a[href], input, select, [tabindex="0"]')).filter((element) => !element.matches(':disabled'))
    focusables()[0]?.focus()
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return }
      if (event.key !== 'Tab') return
      const elements = focusables(); const first = elements[0]; const last = elements.at(-1)
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
    }
    const focusin = (event: FocusEvent): void => { if (event.target instanceof Node && !panel.contains(event.target)) focusables()[0]?.focus() }
    document.addEventListener('keydown', keydown); document.addEventListener('focusin', focusin)
    return () => { document.body.style.overflow = oldOverflow; inert.forEach(({ element, previous }) => { element.inert = previous }); document.removeEventListener('keydown', keydown); document.removeEventListener('focusin', focusin); trigger.current?.focus() }
  }, [isOpen, close])

  function change(key: keyof Filters, value: string): void { setFilters((current) => ({ ...current, [key]: value })); setPage(1); close() }
  function open(log: LogRow, element?: HTMLElement): void { if (element) trigger.current = element; setSelected(log) }
  const maxCount = Math.max(1, ...(data?.buckets.map((bucket) => bucket.count) ?? []))
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / 25))
  const metrics: [string, number | undefined][] = [['Active users', data?.summary.activeUsers], ['Events', data?.summary.events], ['Errors', data?.summary.errors], ['Failed jobs', data?.summary.failedJobs]]
  const changes = changeRows(selected?.metadata)
  const remainingMetadata = record(selected?.metadata)
  const extraMetadata = remainingMetadata ? Object.fromEntries(Object.entries(remainingMetadata).filter(([key]) => !['changes', 'before', 'after'].includes(key))) : selected?.metadata

  return <div className="space-y-5">
    <PageHeader title="System Logs" subtitle="Activity, audit events and sync jobs in one place" actions={<>
      <label className="text-xs text-muted">Time range<select className={control} value={filters.hours} onChange={(event) => change('hours', event.target.value)}><option value="24">Last 24 hours</option><option value="168">Last 7 days</option><option value="720">Last 30 days</option><option value="custom">Custom range</option></select></label>
      <button className={button} disabled={loading} onClick={() => setRefresh((value) => value + 1)}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      <label className="flex min-h-11 items-center gap-2 text-xs text-muted"><input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />Auto refresh · 30s</label>
    </>} />
    {filters.hours === 'custom' && <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs text-muted">From · Bangkok (UTC+7)<input type="datetime-local" className={control} value={filters.from} onChange={(event) => change('from', event.target.value)} /></label><label className="text-xs text-muted">To · Bangkok (UTC+7)<input type="datetime-local" className={control} value={filters.to} onChange={(event) => change('to', event.target.value)} /></label></div>}
    <div className="flex flex-wrap justify-between gap-2 text-xs text-muted"><span>Asia/Bangkok (UTC+7)</span><span>Summary and chart follow all selected filters</span></div>
    <section aria-label="Event summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{metrics.map(([label, value]) => <Card key={label}><div className="text-xs text-muted">{label}</div><div className="mt-2 text-3xl font-semibold tabular-nums text-default">{value === undefined ? '—' : value.toLocaleString()}</div><div className="mt-1 text-xs text-faint">{label === 'Active users' ? 'Distinct authenticated actors in range' : 'Selected time range'}</div></Card>)}</section>
    <Card title="Events over time" subtitle="Event volume across the selected range">
      {!data && loading ? <div className="h-40 animate-pulse rounded-xl bg-surface-2" role="status">Loading chart…</div> : !data ? <p className="py-12 text-center text-sm text-muted">Chart unavailable</p> : <>
        <svg viewBox="0 0 720 160" className="h-40 w-full md:h-48" role="img" aria-label={`${data.summary.events} events across ${data.buckets.length} time intervals, stacked by category`} preserveAspectRatio="none"><line x1="0" y1="155" x2="720" y2="155" stroke={chartColors[0]} strokeOpacity="0.2" />{data.buckets.flatMap((bucket, index) => {
          let offset = 0
          return series.map(([key, label], seriesIndex) => {
            const count = bucket[key] ?? (seriesIndex === 0 && series.every(([category]) => bucket[category] === undefined) ? bucket.count : 0)
            offset += count
            return <rect key={`${bucket.time}-${key}`} x={index * 720 / Math.max(1, data.buckets.length) + 2} y={155 - offset / maxCount * 140} width={Math.max(1, 720 / Math.max(1, data.buckets.length) - 4)} height={count / maxCount * 140} fill={chartColors[seriesIndex]}><title>{timestamp(bucket.time)} · {label}: {count}</title></rect>
          })
        })}</svg>
        <ul aria-label="Chart legend" className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted">{series.map(([key, label], index) => <li key={key} className="flex items-center gap-1.5"><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="2" fill={chartColors[index]} /></svg>{label}</li>)}</ul>
        <div className="mt-2 flex justify-between text-xs text-muted"><span>{data.buckets[0] ? timestamp(data.buckets[0].time) : 'No events in this period'}</span><span>{data.buckets.at(-1) ? timestamp(data.buckets.at(-1)!.time) : ''}</span></div>
        <details className="mt-3 text-xs text-muted"><summary className="min-h-11 cursor-pointer py-3 focus-visible:ring-2 focus-visible:ring-accent">View chart data</summary><ul className="grid gap-1 sm:grid-cols-2">{data.buckets.map((bucket) => <li key={bucket.time}>{timestamp(bucket.time)} · {bucket.count}</li>)}</ul></details>
      </>}
    </Card>
    <Card>
      <nav aria-label="Log categories" className="mb-5 flex flex-wrap gap-2">{categories.map(([key, label]) => <button key={key} aria-pressed={filters.category === key} className={`${button} ${filters.category === key ? 'pill-accent' : ''}`} onClick={() => change('category', key)}>{label}</button>)}</nav>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs text-muted xl:col-span-2">Search event, target or request ID<input className={control} value={filters.q} maxLength={200} onChange={(event) => change('q', event.target.value)} placeholder="Search logs…" /></label>
        <label className="text-xs text-muted">Actor<input className={control} value={filters.actor} maxLength={100} onChange={(event) => change('actor', event.target.value)} placeholder="Name, System or Scheduler" /></label>
        <label className="text-xs text-muted">Workspace<select className={control} value={filters.workspaceId} onChange={(event) => change('workspaceId', event.target.value)}><option value="">All authorized workspaces</option>{data?.workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>
        <label className="text-xs text-muted">Outcome<select className={control} value={filters.outcome} onChange={(event) => change('outcome', event.target.value)}><option value="">All outcomes</option>{['success', 'failed', 'denied', 'running', 'cancelled'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="text-xs text-muted">Severity<select className={control} value={filters.severity} onChange={(event) => change('severity', event.target.value)}><option value="">All severities</option>{['info', 'warning', 'error', 'critical'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <div className="flex items-end"><button className={button} disabled={JSON.stringify(filters) === JSON.stringify(defaults)} onClick={() => { setFilters(defaults); setPage(1) }}>Clear filters</button></div>
      </div>
      <p className="mt-5 text-xs text-muted">Activity history begins when logging is enabled. Existing batch history is included.</p>
      {data?.warnings?.map((warning) => <p key={warning} role="alert" className="mt-3 rounded-xl border border-default p-3 text-sm text-danger">{warning}</p>)}
      <div role="status" aria-live="polite" className="my-4 text-xs text-muted">{loading ? 'Loading events…' : data ? `${data.total.toLocaleString()} events · Updated ${timestamp(data.updatedAt)} UTC+7` : 'No results loaded'}</div>
      {error && <div role="alert" className="mb-4 rounded-xl border border-default p-4 text-sm text-danger">{error}{data && <p className="mt-1 text-xs text-muted">Showing previous results updated at {timestamp(data.updatedAt)}. These may not match the selected filters.</p>}<button className={`${button} mt-2`} onClick={() => setRefresh((value) => value + 1)}>Retry</button></div>}
      <div aria-busy={loading}>
        {!data && loading ? <div className="space-y-2">{[0, 1, 2, 3, 4].map((value) => <div key={value} className="h-14 animate-pulse rounded-lg bg-surface-2" />)}</div> : data?.logs.length === 0 ? <div className="py-12 text-center"><p className="text-sm text-default">No events match these filters</p><p className="mt-2 text-xs text-muted">New activity will appear here after it is recorded.</p></div> : <>
          <div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-xs"><thead className="border-b border-default text-muted"><tr>{['Time (UTC+7)', 'Actor', 'Event', 'Target', 'Workspace', 'Outcome', 'Severity'].map((label) => <th key={label} scope="col" className="px-3 py-3 font-medium">{label}</th>)}</tr></thead><tbody>{data?.logs.map((log) => <tr key={log.id} className="border-b border-default text-default hover:bg-surface-2"><td className="whitespace-nowrap px-3 py-3 tabular-nums">{timestamp(log.occurredAt)}</td><td className="px-3 py-3">{log.actorName}<div className="text-faint">{log.actorType}</div></td><td className="max-w-xs px-3 py-3"><button className="min-h-11 text-left font-medium focus-visible:ring-2 focus-visible:ring-accent" onClick={(event) => open(log, event.currentTarget)}>{log.summary}</button><div className="text-faint">{log.category} · {log.action}</div></td><td className="max-w-40 break-all px-3 py-3">{log.entityId ?? log.entityType ?? '—'}</td><td className="px-3 py-3">{log.workspaceId ?? '—'}</td><td className="px-3 py-3"><Outcome value={log.outcome} /></td><td className="px-3 py-3">{log.severity}</td></tr>)}</tbody></table></div>
          <ul className="space-y-3 md:hidden">{data?.logs.map((log) => <li key={log.id} className="min-w-0 rounded-xl border border-default p-3"><div className="flex flex-wrap justify-between gap-2 text-xs text-muted"><time>{timestamp(log.occurredAt)}</time><Outcome value={log.outcome} /></div><button className="min-h-11 w-full break-words py-2 text-left text-sm font-medium text-default focus-visible:ring-2 focus-visible:ring-accent" onClick={(event) => open(log, event.currentTarget)}>{log.summary}</button><p className="break-words text-xs text-muted">{log.actorName} · {log.category} · {log.severity}</p><p className="mt-1 break-all text-xs text-faint">{log.entityId ?? log.entityType ?? '—'}</p></li>)}</ul>
        </>}
      </div>
      <nav aria-label="Log pages" className="mt-5 flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-muted">{data?.total ? `${(page - 1) * 25 + 1}–${Math.min(page * 25, data.total)} of ${data.total}` : '0 events'}</span><div className="flex items-center gap-2"><button className={button} disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span className="text-xs text-muted">{page} / {pageCount}</span><button className={button} disabled={loading || page >= pageCount} onClick={() => setPage((value) => value + 1)}>Next</button></div></nav>
    </Card>
    {selected && <div className="fixed inset-0 z-[70] bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}><div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="log-detail-title" className="glass-strong absolute inset-y-0 right-0 w-full overflow-y-auto overscroll-contain border-l border-default p-5 shadow-xl md:max-w-xl">
      <div className="flex items-start justify-between gap-3"><div><p className="text-xs uppercase tracking-wider text-muted">Event details</p><h2 id="log-detail-title" className="mt-2 break-words text-lg font-semibold text-default">{selected.summary}</h2></div><button className={button} onClick={close} aria-label="Close event details">Close</button></div>
      <div className="my-4 flex items-center gap-3"><Outcome value={selected.outcome} /><span className="text-xs text-muted">{selected.severity}</span></div>
      {detailLoading && <p role="status" className="mb-3 text-sm text-muted">Loading details…</p>}{detailError && <div role="alert" className="mb-3 text-sm text-danger"><p>{detailError}</p><button className={button} onClick={() => setDetailRefresh((value) => value + 1)}>Retry details</button></div>}
      <dl className="grid grid-cols-1 gap-3 text-sm">{Object.entries({ Time: `${timestamp(selected.occurredAt)} UTC+7`, Actor: selected.actorName, 'Actor type': selected.actorType, Category: selected.category, Action: selected.action, Workspace: selected.workspaceId, Target: selected.entityId ?? selected.entityType, Route: selected.route, Method: selected.httpMethod, Status: selected.statusCode, Duration: selected.durationMs === null ? null : `${selected.durationMs} ms`, 'Request ID': selected.requestId, 'Correlation ID': selected.correlationId, 'Job ID': selected.jobId, 'Event ID': selected.id }).map(([label, value]) => <div key={label} className="border-b border-default pb-2"><dt className="text-xs text-muted">{label}</dt><dd className="mt-1 break-all text-default">{value ?? '—'}</dd></div>)}</dl>
      {changes.length > 0 && <section className="mt-5"><h3 className="text-sm font-medium text-default">Changes</h3><div className="mt-2 overflow-x-auto"><table className="w-full table-fixed text-left text-xs"><thead><tr className="border-b border-default text-muted"><th className="p-2">Field</th><th className="p-2">Before</th><th className="p-2">After</th></tr></thead><tbody>{changes.map((row) => <tr key={row.field} className="border-b border-default text-default"><th scope="row" className="break-all p-2 font-medium">{row.field}</th><td className="break-all p-2">{showValue(row.before)}</td><td className="break-all p-2">{showValue(row.after)}</td></tr>)}</tbody></table></div></section>}
      {extraMetadata !== null && extraMetadata !== undefined && JSON.stringify(extraMetadata) !== '{}' && <section className="mt-5"><h3 className="text-sm font-medium text-default">Recorded details</h3><pre className="mt-2 max-w-full whitespace-pre-wrap break-all rounded-xl border border-default p-3 text-xs text-muted">{JSON.stringify(extraMetadata, null, 2)}</pre></section>}
      <section className="mt-6"><h3 className="text-sm font-semibold text-default">Related events</h3>{!detailLoading && related.length === 0 && <p className="mt-2 text-xs text-muted">No related events recorded</p>}<ol className="mt-3 space-y-2">{related.filter((log) => log.id !== selected.id).map((log) => <li key={log.id}><button className={`${button} w-full flex-col items-start text-left`} onClick={() => open(log)}><span className="text-xs text-muted">{timestamp(log.occurredAt)}</span><span className="break-words">{log.summary}</span></button></li>)}</ol></section>
    </div></div>}
  </div>
}
