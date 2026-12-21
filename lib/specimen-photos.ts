import type { PrismaClient, Prisma } from '@prisma/client'

export const photoPreviewSelect = { id: true, path: true, caption: true, createdAt: true, isCover: true, cropX: true, cropY: true, cropWidth: true, cropHeight: true, focalX: true, focalY: true, nsfwFlagged: true, moderationStatus: true } as const

export async function lockPhotoTarget(tx: Prisma.TransactionClient, collectionId: string, entityType: string, entityId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`photo:${collectionId}:${entityType}:${entityId}`}, 0))`
}

/** Shared by the existing detail-page action and the in-place photo chooser. */
export async function selectSpecimenCover(db: PrismaClient, collectionId: string, photoId: string) {
  return db.$transaction(tx=>selectCoverWithinTransaction(tx,collectionId,photoId))
}
export async function selectCoverWithinTransaction(tx:Prisma.TransactionClient,collectionId:string,photoId:string){
    const photo = await tx.photo.findFirstOrThrow({ where: { id: photoId, collectionId, entityType: 'PLANT_INSTANCE' }, select: { ...photoPreviewSelect, entityId: true } })
    await lockPhotoTarget(tx, collectionId, 'PLANT_INSTANCE', photo.entityId)
    await tx.plantInstance.findFirstOrThrow({ where: { id: photo.entityId, collectionId, status: 'ACTIVE' }, select: { id: true } })
    await tx.photo.updateMany({ where: { collectionId, entityType: 'PLANT_INSTANCE', entityId: photo.entityId }, data: { isCover: false } })
    return tx.photo.update({ where: { id: photo.id }, data: { isCover: true }, select: { ...photoPreviewSelect, entityId: true } })
}

type PhotoFrame = Pick<import('@prisma/client').Photo,
  'cropX'|'cropY'|'cropWidth'|'cropHeight'|'focalX'|'focalY'>

export async function framePhoto(
  db: Prisma.TransactionClient, collectionId: string, photo: {id:string;entityType:string;entityId:string},
  framing: PhotoFrame, requireApproved = false,
) {
  return db.photo.update({
    where: { id:photo.id, collectionId, entityType:photo.entityType, entityId:photo.entityId,
      ...(requireApproved ? {moderationStatus:'APPROVED',nsfwFlagged:false} : {}) },
    data: framing,
    select: {id:true},
  })
}

// Native and reviewed choices serialize on the same definition. Resolve only the selected
// image and incumbent types. No unrelated sibling, cover or definition photo is updated.
export async function specimenTypeImpact(
  db: Prisma.TransactionClient, collectionId: string, photoId: string, bounded: boolean,
) {
  const entityType='PLANT_INSTANCE'
  const photo=await db.photo.findFirstOrThrow({where:{id:photoId,collectionId,entityType},select:{entityId:true}})
  const {plantDefinitionId}=await db.plantInstance.findFirstOrThrow({
    where:{collectionId,id:photo.entityId},select:{plantDefinitionId:true},
  })
  await lockPhotoTarget(db,collectionId,'PLANT_DEFINITION',plantDefinitionId)
  const siblings=await db.plantInstance.findMany({
    where:{collectionId,plantDefinitionId},
    select:{id:true,plantId:true,status:true},orderBy:{id:'asc'},take:bounded?101:undefined,
  })
  const affected=await db.photo.findMany({
    where:{collectionId,entityType,entityId:{in:siblings.map(p=>p.id)},OR:[{isType:true},{id:photoId}]},
    orderBy:{id:'asc'},take:bounded?51:undefined,
    select:{id:true,entityType:true,entityId:true,isType:true,isCover:true,uploadedByUserId:true,moderationStatus:true,nsfwFlagged:true},
  })
  return {collectionId,photoId,plantDefinitionId,siblings,affected}
}

export async function applySpecimenType(
  db: Prisma.TransactionClient, impact: Awaited<ReturnType<typeof specimenTypeImpact>>,
) {
  const {photoId,collectionId,affected}=impact
  if (!affected.some(p=>p.id===photoId)) throw new Error('Photo selection changed.')
  for(const p of affected) {
    const isType=p.id===photoId
    if(isType===p.isType)continue
    await db.photo.update({
      where: {id:p.id,collectionId,entityType:'PLANT_INSTANCE',entityId:p.entityId,
        isType:p.isType,moderationStatus:p.moderationStatus,nsfwFlagged:p.nsfwFlagged},
      data:{isType},select:{id:true},
    })
  }
}
