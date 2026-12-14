import { NextRequest, NextResponse } from 'next/server'
import { canAccessMenu, getCurrentAdmin } from '@/lib/auth/admin'
import { readLogFeed } from '@/lib/system/logQuery'

export async function GET(request: NextRequest): Promise<NextResponse> {
  const admin = await getCurrentAdmin()
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canAccessMenu(admin, 'system-logs')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const from = request.nextUrl.searchParams.get('from'); const to = request.nextUrl.searchParams.get('to')
  if (from || to) {
    const start = new Date(from ?? ''); const end = to ? new Date(to) : new Date()
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || end.getTime() - start.getTime() > 90 * 86400000) return NextResponse.json({ error: 'Choose a valid date range of no more than 90 days' }, { status: 400 })
  }
  try { return NextResponse.json(await readLogFeed(admin, request.nextUrl.searchParams), { headers: { 'Cache-Control': 'no-store' } }) }
  catch { return NextResponse.json({ error: 'Unable to load system logs' }, { status: 500 }) }
}
