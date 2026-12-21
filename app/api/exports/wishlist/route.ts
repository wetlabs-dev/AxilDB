export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { wishlistPdf, wishlistPdfLimit } from '@/lib/wishlist-pdf'
import { wishlistFilters, filterWishlist, wishlistStatusLabels } from '@/lib/wishlist'
import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isServerAdminRole } from '@/lib/roles'
import { formatDate } from '@/lib/time'
import { plantName, plantDisplayName } from '@/lib/utils'
import {
  canBrowseWishlist,
  isPublicWishlistVisitor,
  loadWishlistEntries,
  normalizeWishlistPublicSettings,
  wishlistEnvironmentSummary,
  wishlistPriceRange,
} from '@/lib/wishlist'

function csvCell(value: unknown) {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function publicRows(
  entries: Awaited<ReturnType<typeof loadWishlistEntries>>,
  settings: ReturnType<typeof normalizeWishlistPublicSettings>
) {
  return entries.map((entry) => {
    const range = wishlistPriceRange(entry.plantObservations)
    const latest = entry.plantObservations[0]
    return {
      name: plantName(entry),
      status: entry.acquisitionStatus || '',
      priority: settings.showPriority ? entry.acquisitionPriority : null,
      catSafety: settings.showCatSafety ? entry.husbandryGuide?.toxicityPets || '' : '',
      difficulty: settings.showDifficulty ? entry.husbandryGuide?.propagationDifficulty || '' : '',
      desiredSize: settings.showDesiredSize ? entry.desiredSpecimenSize || '' : '',
      publicSummary: settings.showPublicResearchSummary ? entry.acquisitionResearchSummary || '' : '',
      environment: wishlistEnvironmentSummary(entry.husbandryGuide) || '',
      owned: settings.showOwnedCount ? entry.instances.length : '',
      observedRange:
        settings.showObservedPriceRange && range ? `${range.low}-${range.high} ${range.currency}` : '',
      latestObservation: settings.showLatestPublicObservation && latest ? formatDate(latest.observedAt) : '',
      plannedLocationCategory: settings.showPlannedLocationCategory
        ? entry.desiredLocation?.locationType.name || ''
        : '',
      tags: settings.showTags ? entry.tags.map((item) => item.plantTag.name).join('; ') : '',
    }
  })
}

function privateRows(entries: Awaited<ReturnType<typeof loadWishlistEntries>>) {
  return entries.map((entry) => {
    const range = wishlistPriceRange(entry.plantObservations)
    return {
      name: plantName(entry),
      status: entry.acquisitionStatus || '',
      priority: entry.acquisitionPriority,
      catSafety: entry.husbandryGuide?.toxicityPets || '',
      difficulty: entry.husbandryGuide?.propagationDifficulty || '',
      desiredSize: entry.desiredSpecimenSize || '',
      publicSummary: entry.acquisitionResearchSummary || '',
      environment: wishlistEnvironmentSummary(entry.husbandryGuide) || '',
      owned: entry.instances.length,
      idealPrice: entry.idealPurchasePrice?.toString() ?? '',
      maximumPrice: entry.maximumPurchasePrice?.toString() ?? '',
      observedRange: range ? `${range.low}-${range.high} ${range.currency}` : '',
      latestObservation: entry.plantObservations[0] ? formatDate(entry.plantObservations[0].observedAt) : '',
      plannedLocation: entry.desiredLocation?.name || '',
      interestNotes: entry.acquisitionInterestNotes || '',
      preferredSellers: entry.preferredSellers.map((item) => item.seller.name).join('; '),
      preferredStorefronts: entry.preferredSellers
        .flatMap((item) => (item.sellerStorefront ? [item.sellerStorefront.handleOrName] : []))
        .join('; '),
      preferredDistributors: entry.preferredDistributors.map((item) => item.distributor.name).join('; '),
      tags: entry.tags.map((item) => item.plantTag.name).join('; '),
    }
  })
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const slug = String(url.searchParams.get('collection') || '').trim()
  const collection = await prisma.collection.findUnique({ where: { slug } })
  if (!collection || collection.status === 'ARCHIVED')
    return NextResponse.json({ error: 'Collection not found.' }, { status: 404 })
  const user = await getCurrentUser()
  const membership = user
    ? await prisma.collectionMembership.findUnique({
        where: { collectionId_userId: { collectionId: collection.id, userId: user.id } },
      })
    : null
  const allowed = canBrowseWishlist({
    acquisitionVisibility: collection.acquisitionVisibility,
    membershipRole: membership?.role,
    collectionVisibility: collection.visibility,
    userRole: user?.role,
    membershipStatus: membership?.status,
  })
  if (!allowed) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const publicOnly =
    isPublicWishlistVisitor({ userRole: user?.role, membershipStatus: membership?.status }) ||
    url.searchParams.get('public') === '1'
  if (!publicOnly && !isServerAdminRole(user?.role) && membership?.status !== 'ACTIVE')
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const settings = normalizeWishlistPublicSettings(collection.wishlistPublicSettingsJson)
  const allEntries = await loadWishlistEntries(prisma, collection.id, {
    includeFulfilled: publicOnly ? settings.showFulfilled : true,
    publicOnly,
  })
  const visibility = publicOnly ? settings : undefined
  const filters = wishlistFilters(Object.fromEntries(url.searchParams), visibility)
  const filtered = filterWishlist(allEntries, filters, visibility)
  const ids = new Set(url.searchParams.getAll('definition'))
  const selected = url.searchParams.get('scope') === 'selected' || ids.size > 0
  const entries = selected ? filtered.filter((entry) => ids.has(entry.id)) : filtered
  if (selected && (!ids.size || entries.length !== ids.size))
    return NextResponse.json(
      { error: 'Selection changed or is unavailable. Review the list again.' },
      { status: 409 }
    )
  const rows = publicOnly ? publicRows(entries, settings) : privateRows(entries)
  const format = url.searchParams.get('format') || 'csv'
  const filename = `${collection.slug}-wishlist`
  const headers = { 'Cache-Control': 'private, no-store' }
  if (format === 'pdf') {
    if (entries.length > wishlistPdfLimit)
      return NextResponse.json({ error: 'Choose up to ' + wishlistPdfLimit + ' plants per PDF.' }, { status: 413 })
    const scope = selected
      ? 'Selected plants'
      : Object.keys(filters).some((key) => !['sort', 'status'].includes(key))
      ? 'Filtered results'
      : 'All results'
    const status =
      filters.status === 'ACTIVE'
        ? 'Active'
        : filters.status
        ? wishlistStatusLabels[filters.status]
        : 'All visible statuses'
    const items = rows.map((row, index) => ({
      ...row,
      name: plantDisplayName(entries[index]),
      alias: entries[index].aliases[0]?.name,
      photo: publicOnly ? null : entries[index].coverPhoto,
    }))
    let body: Buffer
    try {
      body = await wishlistPdf(
        collection.name,
        scope + '   /   ' + status,
        items,
        url.searchParams.get('layout') === 'checklist'
      )
    } catch (error) {
      if (error instanceof RangeError)
        return NextResponse.json(
          { error: 'Content exceeds the PDF layout limits. Use CSV or reduce the selection.' },
          { status: 422 }
        )
      throw error
    }
    return new NextResponse(new Uint8Array(body), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}.pdf"`,
      },
    })
  }
  const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))))
  const csv = [keys.join(','), ...rows.map((row) => keys.map((key) => csvCell((row as any)[key])).join(','))].join(
    '\n'
  )
  return new NextResponse(csv, {
    headers: {
      ...headers,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}.csv"`,
    },
  })
}
