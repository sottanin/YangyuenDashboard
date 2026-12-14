import { withSystemLog } from '@/lib/system/logging'
import ExcelJS from 'exceljs'
import { NextRequest, NextResponse } from 'next/server'
import { canAccessMenu, canAccessWorkspace, getCurrentAdmin } from '@/lib/auth/admin'
import { prisma } from '@/lib/prisma'
import { isSelectableReportWorkspace } from '@/lib/reporting/workspaceScope'

export const runtime = 'nodejs'
const PAGE_SIZE = 10
class ValidationError extends Error {}
function validateZip(buffer: Buffer) {
  let end = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break }
  }
  if (end < 0) throw new ValidationError('Invalid Excel archive')
  const count = buffer.readUInt16LE(end + 10)
  let offset = buffer.readUInt32LE(end + 16)
  const size = buffer.readUInt32LE(end + 12)
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) || buffer.readUInt16LE(end + 8) !== count || !count || count > 1000 || offset + size !== end) throw new ValidationError('Unsupported Excel archive')
  let total = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) throw new ValidationError('Invalid Excel archive')
    const flags = buffer.readUInt16LE(offset + 8)
    const compressed = buffer.readUInt32LE(offset + 20)
    const expanded = buffer.readUInt32LE(offset + 24)
    total += expanded
    if ((flags & 1) || compressed === 0xffffffff || expanded === 0xffffffff || total > 50 * 1024 * 1024) throw new ValidationError('Excel archive exceeds safe size limits')
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32)
    if (offset > end) throw new ValidationError('Invalid Excel archive')
  }
  if (offset !== end) throw new ValidationError('Invalid Excel archive')
}
async function authorize(request: NextRequest) {
  const admin = await getCurrentAdmin()
  if (!admin) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const workspaceId = Number(request.nextUrl.searchParams.get('workspace'))
  if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0) return { error: NextResponse.json({ error: 'Select a workspace' }, { status: 400 }) }
  if (!canAccessMenu(admin, 'wallet-address') || !canAccessWorkspace(admin, workspaceId)) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  const workspace = await isSelectableReportWorkspace(workspaceId)
  if (!workspace) return { error: NextResponse.json({ error: 'Workspace not found' }, { status: 404 }) }
  return { workspaceId }
}
async function GETHandler(request: NextRequest) {
  try {
    const auth = await authorize(request)
    if (auth.error) return auth.error
    const search = (request.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase().slice(0, 200)
    const where = { workspaceId: auth.workspaceId, OR: [{ normalizedUserId: { contains: search } }, { normalizedWalletAddress: { contains: search } }] }
    const total = await prisma.walletMapping.count({ where })
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
    const page = Math.min(totalPages, Math.max(1, Math.floor(Number(request.nextUrl.searchParams.get('page'))) || 1))
    const rows = await prisma.walletMapping.findMany({ where, select: { userId: true, walletAddress: true }, orderBy: [{ normalizedUserId: 'asc' }, { normalizedWalletAddress: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE })
    return NextResponse.json({ rows, page, total, totalPages })
  } catch { return NextResponse.json({ error: 'Unable to load wallet addresses' }, { status: 500 }) }
}
async function POSTHandler(request: NextRequest) {
  try {
    const auth = await authorize(request)
    if (auth.error) return auth.error
    if (Number(request.headers.get('content-length')) > 11 * 1024 * 1024) throw new ValidationError('File must not exceed 10 MB')
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.xlsx')) throw new ValidationError('Select an .xlsx file up to 10 MB')
    const workbook = new ExcelJS.Workbook()
    const buffer = Buffer.from(await file.arrayBuffer())
    validateZip(buffer)
    try { await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]) } catch { throw new ValidationError('Unable to read Excel workbook') }
    if (workbook.worksheets.length !== 1) throw new ValidationError('Use exactly one worksheet')
    const sheet = workbook.worksheets[0]
    if (sheet.rowCount > 10001 || sheet.columnCount !== 2) throw new ValidationError('Use two columns and at most 10,000 rows')
    const text = (row: number, col: number): string => {
      const value = sheet.getCell(row, col).value
      if (value === null) return ''
      if (typeof value !== 'string' && typeof value !== 'number') throw new ValidationError(`Row ${row}: use plain text cells only`)
      const result = String(value).trim()
      if (result.length > 200) throw new ValidationError(`Row ${row}: value exceeds 200 characters`)
      return result
    }
    if (text(1, 1) !== 'User ID' || text(1, 2) !== 'Wallet Address') throw new ValidationError('Columns must be User ID, Wallet Address')
    const input: string[][] = []
    for (let row = 2; row <= sheet.rowCount; row++) {
      const pair = [text(row, 1), text(row, 2)]
      if (pair.some(Boolean)) input.push(pair)
    }
    if (!input.length) throw new ValidationError('No data rows found')
    const users = [...new Set(input.map(([user]) => user.toLowerCase()).filter(Boolean))]
    const wallets = [...new Set(input.map(([, wallet]) => wallet.toLowerCase()).filter(Boolean))]
    const saved = await prisma.walletMapping.findMany({ where: { workspaceId: auth.workspaceId, OR: [{ normalizedUserId: { in: users } }, { normalizedWalletAddress: { in: wallets } }] }, select: { userId: true, walletAddress: true, normalizedUserId: true, normalizedWalletAddress: true }, take: 50001, orderBy: [{ normalizedUserId: 'asc' }, { normalizedWalletAddress: 'asc' }] })
    if (saved.length > 50000) throw new ValidationError('Too many matching records; split the input file')
    const byUser = new Map<string, typeof saved>()
    const byWallet = new Map<string, typeof saved>()
    const byPair = new Map<string, typeof saved>()
    for (const pair of saved) {
      for (const [map, key] of [[byUser, pair.normalizedUserId], [byWallet, pair.normalizedWalletAddress], [byPair, `${pair.normalizedUserId}\u0000${pair.normalizedWalletAddress}`]] as const) {
        const entries = map.get(key) ?? []; entries.push(pair); map.set(key, entries)
      }
    }
    const output = new ExcelJS.Workbook()
    const result = output.addWorksheet('Wallet Address')
    result.columns = [{ header: 'User ID', key: 'userId', width: 44 }, { header: 'Wallet Address', key: 'walletAddress', width: 48 }]
    for (const [user, wallet] of input) {
      const matches = (user && wallet ? byPair.get(`${user.toLowerCase()}\u0000${wallet.toLowerCase()}`) : user ? byUser.get(user.toLowerCase()) : byWallet.get(wallet.toLowerCase())) ?? []
      if (result.rowCount + Math.max(1, matches.length) > 50001) throw new ValidationError('Mapping output exceeds 50,000 rows; split the input file')
      if (matches.length) matches.forEach((pair) => result.addRow([pair.userId, pair.walletAddress]))
      else result.addRow(user && wallet ? ['Unmapped', 'Unmapped'] : [user || 'Unmapped', wallet || 'Unmapped'])
    }
    result.getRow(1).font = { bold: true }
    return new NextResponse(new Uint8Array(await output.xlsx.writeBuffer()), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="wallet-address-mapped.xlsx"', 'Cache-Control': 'no-store' } })
  } catch (error) {
    return NextResponse.json({ error: error instanceof ValidationError ? error.message : 'Unable to map file' }, { status: error instanceof ValidationError ? 400 : 500 })
  }
}

export const GET = withSystemLog("/api/wallet-address", "GET", GETHandler)

export const POST = withSystemLog("/api/wallet-address", "POST", POSTHandler)
