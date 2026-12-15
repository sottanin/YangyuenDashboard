export function excelFilename(filename: string): string {
  return `${filename.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 160) || 'export'}.xlsx`
}

export type ExportStage = 'attempted' | 'browser-triggered' | 'failed'

export async function recordExcelExport(chartKeys: string[], workspaceId: number | 'all', exportId: string, stage: ExportStage, filename: string, rowCount: number | null): Promise<boolean> {
  try {
    const response = await fetch('/api/system/exports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chartKeys, workspaceId, exportId, stage, filename: excelFilename(filename), rowCount }), signal: AbortSignal.timeout(4000), keepalive: true })
    return response.ok
  } catch { return false }
}
