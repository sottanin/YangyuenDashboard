'use client'

import { useEffect, useRef, useState } from 'react'
import { useWorkspace } from '@/lib/WorkspaceContext'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'

type Data = { rows: { userId: string; walletAddress: string }[]; page: number; total: number; totalPages: number }
export default function WalletAddressPage() {
  const { selected } = useWorkspace()
  return <Content key={selected.id} workspace={selected.id} />
}
function Content({ workspace }: { workspace: number | 'all' }) {
  const [retry, setRetry] = useState(0)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [working, setWorking] = useState(false)
  const [mappingMessage, setMappingMessage] = useState('')
  useEffect(() => {
    if (workspace === 'all') return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true); setError('')
      try {
        const response = await fetch(`/api/wallet-address?${new URLSearchParams({ workspace: String(workspace), search, page: String(page) })}`, { signal: controller.signal, cache: 'no-store' })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error)
        setData(body)
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Unable to load data')
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [workspace, search, page, retry])
  async function map() {
    if (!file) return
    setWorking(true); setMappingMessage('')
    try {
      const form = new FormData(); form.set('file', file)
      const response = await fetch(`/api/wallet-address?workspace=${workspace}`, { method: 'POST', body: form })
      if (!response.ok) throw new Error((await response.json()).error)
      const url = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'wallet-address-mapped.xlsx'; document.body.appendChild(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMappingMessage('Mapping complete. Your Excel file has been downloaded.')
    } catch (caught) { setMappingMessage(caught instanceof Error ? caught.message : 'Mapping failed') }
    finally { setWorking(false) }
  }
  return <div><PageHeader title="Wallet Address" subtitle="Search User IDs and wallet addresses or complete an Excel file." />{workspace === 'all' ? <Card>Select a workspace to view wallet addresses.</Card> : <>
    <Card title="Mapping Data">
      <p className="mb-4 text-sm leading-relaxed text-muted">อัปโหลดไฟล์ .xlsx ที่มี 1 ชีต และมีคอลัมน์ User ID และ Wallet Address (ขนาดไม่เกิน 10 MB และไม่เกิน 10,000 แถว) โดยแต่ละแถวสามารถกรอกค่าใดค่าหนึ่งได้ ระบบจะจับคู่กับข้อมูลที่บันทึกไว้ใน Workspace โดยไม่แยกตัวพิมพ์เล็กและตัวพิมพ์ใหญ่ หากพบหลายคู่ ระบบจะแสดงผลแยกเป็นหลายแถว หากกรอกทั้งสองค่า ข้อมูลต้องตรงกับคู่เดียวกันในฐานข้อมูล หากไม่พบข้อมูล ค่าที่ขาดจะแสดงเป็น Unmapped และหากทั้งสองค่าไม่ตรงกัน จะแสดง Unmapped ในทั้งสองคอลัมน์</p>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={fileInputRef} aria-label="Excel mapping file" type="file" accept=".xlsx" className="hidden" disabled={working} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setMappingMessage('') }} />
        <button type="button" className="btn btn-ghost min-h-11" disabled={working} onClick={() => fileInputRef.current?.click()}>Choose File</button>
        {file && <>
          <span className="min-w-0 max-w-full break-all text-sm text-muted">{file.name}</span>
          <button type="button" className="btn btn-primary min-h-11" disabled={working} onClick={() => void map()}>{working ? 'Mapping…' : 'Mapping Data'}</button>
        </>}
      </div>
      <p role="status" className="mt-3 text-sm text-muted">{mappingMessage}</p>
    </Card>
    <Card className="mt-4" title="Wallet Address"><label className="block text-sm">Search User ID or Wallet Address<input type="search" className="input mt-2 w-full" maxLength={200} value={search} onChange={(event) => { setLoading(true); setSearch(event.target.value); setPage(1) }} placeholder="User ID or Wallet Address" /></label><div className="mt-4 overflow-auto" aria-busy={loading}>{loading ? <p role="status">Loading…</p> : error ? <div role="alert">{error}<button className="btn btn-ghost" onClick={() => setRetry(retry + 1)}>Retry</button></div> : !data?.rows.length ? <p>No wallet addresses found.</p> : <table className="w-full text-left text-sm"><thead><tr><th className="p-3">User ID</th><th className="p-3">Wallet Address</th></tr></thead><tbody>{data.rows.map((row, index) => <tr key={index} className="border-t border-default"><td className="p-3 font-mono whitespace-nowrap">{row.userId}</td><td className="p-3 font-mono whitespace-nowrap">{row.walletAddress}</td></tr>)}</tbody></table>}</div><div className="mt-4 flex items-center justify-between gap-3 text-sm"><span>{data ? `${data.total} mappings · Page ${data.page} of ${data.totalPages}` : ''}</span><div className="flex gap-2"><button className="btn btn-ghost" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-ghost" disabled={loading || !data || page >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button></div></div></Card>
  </>}</div>
}
