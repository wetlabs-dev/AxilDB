export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { collectionPath, ensureDefaultCollection } from '@/lib/collections'
import { getCurrentUser } from '@/lib/auth'
import {labelOrientationFromValue} from '@/lib/plant-labels'
import {getLabelItems,renderLabels,parseFormat,filenameFor,type LabelTarget,type PlantLabelSort} from '@/lib/label-render'
export async function GET(req: Request) {
  const url=new URL(req.url)
  const forceDownload = url.searchParams.get('download') === '1'
  const ids=url.searchParams.getAll('id')
  const all=url.searchParams.get('all')==='1'
  const rawTarget = url.searchParams.get('target')
  const target: LabelTarget = rawTarget === 'locations' ? 'locations' : rawTarget === 'both' ? 'both' : 'plants'
  const rawSort = url.searchParams.get('sort')
  const sort: PlantLabelSort = rawSort === 'added-newest' || rawSort === 'added-oldest' ? rawSort : 'plant-id'
  const slug=url.searchParams.get('collectionSlug')
  const format = parseFormat(url)
  const orientation = labelOrientationFromValue(url.searchParams.get('orientation'), format)
  const collection=slug
    ? await prisma.collection.findUnique({where:{slug},select:{id:true,name:true,slug:true,visibility:true}})
    : await ensureDefaultCollection().then(collection=>({
      id: collection.id,
      name: collection.name,
      slug: collection.slug,
      visibility: collection.visibility,
    }))
  if (!collection) return NextResponse.json({error:'Collection not found'}, {status:404})
  const user=await getCurrentUser()
  if (collection.visibility !== 'PUBLIC') {
    if (!user) return NextResponse.json({error:'Unauthorized'}, {status:401})
    const membership=await prisma.collectionMembership.findUnique({where:{collectionId_userId:{collectionId:collection.id,userId:user.id}},select:{status:true}})
    if (membership?.status !== 'ACTIVE') return NextResponse.json({error:'Forbidden'}, {status:403})
  }
  const items=await getLabelItems(collection.id, all, ids, target, sort)
  const pdf=await renderLabels(items,collection,format,orientation)
  const filename = filenameFor(format, orientation)
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Content-Type': forceDownload ? 'application/octet-stream' : 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      ...(forceDownload ? { 'X-Content-Type-Options': 'nosniff' } : {}),
    },
  })
}
