import { NextResponse } from 'next/server'
import { getCurrentAdmin } from '@/lib/auth/admin'
import { writeSystemLog } from '@/lib/system/logging'
import { SESSION_COOKIE } from '@/lib/auth/session'

export async function POST() {
  const admin = await getCurrentAdmin()
  if (admin) await writeSystemLog({ category: 'auth', action: 'auth.logout', summary: 'Signed out', actorId: admin.id, actorName: admin.username, outcome: 'success' })
  const response = NextResponse.json({ ok: true })
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  })
  return response
}
