'use client'
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { useWorkspace } from '@/lib/WorkspaceContext'

export function ActivityTracker(): null {
  const pathname = usePathname()
  const { selected, loading } = useWorkspace()
  useEffect(() => {
    if (loading) return
    void fetch('/api/system/activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: pathname, workspaceId: selected.id === 'all' ? null : selected.id }) }).catch(() => undefined)
  }, [pathname, selected.id, loading])
  return null
}
