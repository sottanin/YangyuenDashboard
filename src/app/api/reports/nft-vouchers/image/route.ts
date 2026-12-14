import { withSystemLog } from '@/lib/system/logging'
import { NextRequest, NextResponse } from 'next/server'
import { canAccessChart, canAccessMenu, canAccessWorkspace, getCurrentAdmin } from '@/lib/auth/admin'
import { prisma } from '@/lib/prisma'
import { isSelectableReportWorkspace, parseWorkspaceSelection } from '@/lib/reporting/workspaceScope'
import { normalizeAddress } from '@/lib/system/addresses'
import { fetchRemoteImage } from '@/lib/system/remoteImage'
import { detectTokenImageType, readTokenImage } from '@/lib/system/tokenImages'

async function GETHandler(request: NextRequest): Promise<NextResponse> {
  const admin = await getCurrentAdmin()
  if (!admin) return new NextResponse(null, { status: 401 })
  const canViewActivity = canAccessChart(admin, 'nft-vouchers.purchase-redeem')
  const canViewVouchers = canAccessChart(admin, 'nft-vouchers.voucher-list')
  if (!canAccessMenu(admin, 'nft-vouchers') || (!canViewActivity && !canViewVouchers)) return new NextResponse(null, { status: 403 })

  const workspace = parseWorkspaceSelection(request.nextUrl.searchParams.get('workspace'))
  if (workspace === null || workspace === 'all' || !await isSelectableReportWorkspace(workspace)) return new NextResponse(null, { status: 400 })
  if (!canAccessWorkspace(admin, workspace)) return new NextResponse(null, { status: 403 })

  const contract = request.nextUrl.searchParams.get('contract')?.trim() ?? ''
  const tokenId = request.nextUrl.searchParams.get('tokenId')?.trim() ?? ''
  if (!/^0x[0-9a-fA-F]{40}$/.test(contract) || !tokenId || tokenId.length > 256) return new NextResponse(null, { status: 400 })

  const normalizedTokenAddress = normalizeAddress(contract)
  const registry = await prisma.tokenContract.findFirst({
    where: {
      normalizedAddress: normalizedTokenAddress,
      standard: 'KAP-721',
      active: true,
      OR: [{ workspaceId: workspace }, { aggregateAcrossWorkspaces: true }],
    },
    select: { imageKey: true },
  })
  if (!registry) return new NextResponse(null, { status: 404 })

  const instance = await prisma.nFTInstance.findUnique({
    where: { normalizedTokenAddress_id: { normalizedTokenAddress, id: tokenId } },
    select: { imageUrl: true, visible: true },
  })
  if (!instance?.visible) return new NextResponse(null, { status: 404 })
  if (instance?.imageUrl) {
    const remote = await fetchRemoteImage(instance.imageUrl)
    if (remote) return new NextResponse(Uint8Array.from(remote.bytes).buffer, { headers: { 'Content-Type': remote.contentType, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
  }
  if (registry.imageKey) {
    try {
      const bytes = await readTokenImage(registry.imageKey)
      const contentType = detectTokenImageType(bytes)
      if (contentType) return new NextResponse(Uint8Array.from(bytes).buffer, { headers: { 'Content-Type': contentType, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
    } catch (error) {
      console.error('NFT voucher fallback image error:', error)
    }
  }
  return new NextResponse(null, { status: 404 })
}

export const GET = withSystemLog("/api/reports/nft-vouchers/image", "GET", GETHandler)
