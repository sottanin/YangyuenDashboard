'use client'

import { useRef, useState } from 'react'
import { Icon } from '@/components/ui/Icon'
import { downloadExcel, type ExcelExportData } from '@/lib/reporting/exportExcel'
import { recordExcelExport } from '@/lib/reporting/exportTelemetry'
import { useWorkspace } from '@/lib/WorkspaceContext'

interface Props {
  chartKeys: string[]
  title: string
  filename: string
  disabled: boolean
  getData: () => ExcelExportData | Promise<ExcelExportData>
}

export function ExportDataButton({ chartKeys, title, filename, disabled, getData }: Props): React.JSX.Element {
  const { selected } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState(false)
  const pending = useRef(false)
  const exportData = async (): Promise<void> => {
    if (pending.current || disabled) return
    pending.current = true
    setBusy(true); setError(false); setStatus('กำลังสร้างไฟล์ Excel')
    const exportId = crypto.randomUUID()
    const workspaceId = selected.id
    const attempted = recordExcelExport(chartKeys, workspaceId, exportId, 'attempted', filename, null)
    let rowCount: number | null = null
    try {
      const data = await getData()
      rowCount = data.rows.length
      await downloadExcel(data, filename)
      const recorded = await recordExcelExport(chartKeys, workspaceId, exportId, 'browser-triggered', filename, rowCount)
      const complete = recorded && await attempted
      setStatus(complete ? 'สร้างไฟล์ Excel และส่งคำสั่งดาวน์โหลดให้เบราว์เซอร์แล้ว' : 'ส่งคำสั่งดาวน์โหลดแล้ว แต่บันทึก System Logs ไม่ครบ กรุณาตรวจสอบ')
      if (!complete) setError(true)
    } catch (reason: unknown) {
      await recordExcelExport(chartKeys, workspaceId, exportId, 'failed', filename, rowCount)
      setError(true); setStatus(reason instanceof Error ? reason.message : 'ไม่สามารถส่งออกข้อมูลได้ กรุณาลองอีกครั้ง')
    } finally { pending.current = false; setBusy(false) }
  }
  return <div className="flex max-w-full shrink-0 flex-col items-end gap-1">
    <button type="button" title="Export Data" aria-label={`Export Data — ${title}`} aria-busy={busy} disabled={disabled || busy} onClick={() => void exportData()} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-default text-muted transition-colors duration-150 hover:bg-accent/10 hover:text-accent active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50">
      <span aria-hidden="true">{busy ? <span className="block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon name="download" size={17} />}</span>
    </button>
    {error ? <span role="alert" className="max-w-48 text-xs text-danger">{status}</span> : <span className="sr-only" role="status" aria-live="polite">{status}</span>}
  </div>
}
