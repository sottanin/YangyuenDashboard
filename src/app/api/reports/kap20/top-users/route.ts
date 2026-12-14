import { withSystemLog } from '@/lib/system/logging'
import { parseReportDateRange, ReportPeriodError } from '@/lib/reporting/reportPeriod'
import { NextRequest, NextResponse } from 'next/server'
import { canAccessAnyChart, canAccessChart, canAccessMenu, canAccessWorkspace, getCurrentAdmin } from '@/lib/auth/admin'
import { getKap20TopUsers } from '@/lib/reporting/kap20Analysis'
import { parseWorkspaceSelection } from '@/lib/reporting/workspaceScope'

async function GETHandler(request: NextRequest): Promise<NextResponse> {
  try {
  const admin = await getCurrentAdmin(); if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canAccessMenu(admin, 'kap20-analysis') || !canAccessAnyChart(admin, ['kap20.top-recipients', 'kap20.top-holders'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const params = request.nextUrl.searchParams; const workspace = parseWorkspaceSelection(params.get('workspace')); const token = params.get('token')
  if (workspace === null || !token) return NextResponse.json({ error: 'Invalid parameters' }, { status: 400 }); if (!canAccessWorkspace(admin, workspace)) return NextResponse.json({ error: 'Workspace access denied' }, { status: 403 })
  const range = await parseReportDateRange(request.nextUrl.searchParams)
    const data = await getKap20TopUsers(token, workspace, range); if (!data) return NextResponse.json({ error: 'Token not found' }, { status: 404 })
  return NextResponse.json({ ...data, topReceived: canAccessChart(admin, 'kap20.top-recipients') ? data.topReceived : [], topBalances: canAccessChart(admin, 'kap20.top-holders') ? data.topBalances : [] })
  } catch (error) { if (error instanceof ReportPeriodError) return NextResponse.json({ error: error.message }, { status: 400 }); console.error('Token report error:', error instanceof Error ? error.message : 'unknown'); return NextResponse.json({ error: 'Unable to load token report' }, { status: 500 }) }
}

export const GET = withSystemLog("/api/reports/kap20/top-users", "GET", GETHandler)
