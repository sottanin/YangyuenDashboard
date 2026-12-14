import { redirect } from 'next/navigation'
import { canAccessMenu, requireAdmin } from '@/lib/auth/admin'
import { SystemLogsExplorer } from '@/components/system-logs/SystemLogsExplorer'

export default async function SystemLogsPage(): Promise<React.JSX.Element> {
  const admin = await requireAdmin()
  if (!canAccessMenu(admin, 'system-logs')) redirect('/dashboard')
  return <SystemLogsExplorer />
}
