import type { DB } from './protocols/store'
import { guardAccessions } from './protocols/retention'
import { isHistoricalConstituent } from './plant-instance-merges'

export async function cleanupGenericEntity(db: DB, collectionId: string, entityType: string, entityId: string) {
  const photos = await db.photo.findMany({
    where: { collectionId, entityType, entityId },
    select: { id: true },
  })
  const photoIds = photos.map((photo) => photo.id)
  await db.sunshine.deleteMany({
    where: {
      collectionId,
      OR: [
        { targetType: entityType, targetId: entityId },
        ...(photoIds.length ? [{ targetType: 'PHOTO', targetId: { in: photoIds } }] : []),
      ],
    },
  })
  await db.note.deleteMany({ where: { collectionId, entityType, entityId } })
  await db.photo.deleteMany({ where: { collectionId, entityType, entityId } })
}

async function cleanupPlantInstanceDependents(db: DB, collectionId: string, id: string) {
  const blooms = await db.bloomEvent.findMany({
    where: { collectionId, plantInstanceId: id },
    select: { id: true },
  })

  const bloomIds = blooms.map((b) => b.id)

  if (bloomIds.length > 0) {
    const bloomPhotos = await db.photo.findMany({
      where: { collectionId, entityType: 'BLOOM_EVENT', entityId: { in: bloomIds } },
      select: { id: true },
    })
    await db.sunshine.deleteMany({
      where: {
        collectionId,
        OR: [
          { targetType: 'BLOOM_EVENT', targetId: { in: bloomIds } },
          ...(bloomPhotos.length ? [{ targetType: 'PHOTO', targetId: { in: bloomPhotos.map((photo) => photo.id) } }] : []),
        ],
      },
    })

    await db.photo.deleteMany({
      where: { collectionId, entityType: 'BLOOM_EVENT', entityId: { in: bloomIds } },
    })

    await db.note.deleteMany({
      where: { collectionId, entityType: 'BLOOM_EVENT', entityId: { in: bloomIds } },
    })
  }

  await cleanupGenericEntity(db, collectionId, 'PLANT_INSTANCE', id)
  await db.plantCareAdjustment.deleteMany({ where: { collectionId, plantInstanceId: id } })
  await db.plantCondition.deleteMany({ where: { collectionId, plantInstanceId: id } })
  await db.plantCareEvent.deleteMany({ where: { collectionId, plantInstanceId: id } })
}

// Caller supplies an authorized transaction. Lock the parent before enumerating a cascade.
export async function preserveWatchHistory(db:DB,plantDefinitionId:string){
  await db.$queryRaw`SELECT id FROM "PlantDefinition" WHERE id=${plantDefinitionId} FOR UPDATE`
  if(await db.watchJob.count({where:{plantDefinitionId}})||await db.watchListing.count({where:{plantDefinitionId}})){
    throw Error('This definition has monitoring records. Keep it separate to preserve seller history and research accounting.')
  }
}

export async function deleteAccessionRecords(db:DB,collectionId:string,kind:'INSTANCE'|'DEFINITION',id:string) {
  if(kind==='DEFINITION') {
    const locked=await db.$queryRaw<{id:string}[]>`SELECT id FROM "PlantDefinition"
      WHERE id=${id} AND "collectionId"=${collectionId} FOR UPDATE`
    if(!locked.length) throw Error('Plant definition not found in this collection.')
    await preserveWatchHistory(db,id)
  }
  type Row={id:string;collectionId:string|null;status:string}
  const rows=kind==='DEFINITION'
    ? await db.$queryRaw<Row[]>`SELECT id, "collectionId", status FROM "PlantInstance"
        WHERE "plantDefinitionId"=${id} ORDER BY id FOR UPDATE`
    : await db.$queryRaw<Row[]>`SELECT id, "collectionId", status FROM "PlantInstance"
        WHERE id=${id} AND "collectionId"=${collectionId} FOR UPDATE`
  if((kind==='INSTANCE' && !rows.length) || rows.some(row=>row.collectionId!==collectionId))
    throw Error('Review accession ownership before deletion.')
  const ids=rows.map(row=>row.id)
  if(rows.some(row=>isHistoricalConstituent(row.status)) ||
      await db.plantInstanceMerge.count({where:{survivingPlantInstanceId:{in:ids}}}))
    throw Error('Permanent Pot Together history must be retained. Archive the surviving specimen instead.')
  await guardAccessions(db,collectionId,ids,true)
  for(const row of rows) await cleanupPlantInstanceDependents(db,collectionId,row.id)
  if(kind==='DEFINITION'){
    await cleanupGenericEntity(db,collectionId,'PLANT_DEFINITION',id)
    await db.plantDefinition.delete({where:{id,collectionId}})
  } else {
    await db.plantInstance.delete({where:{id,collectionId}})
  }
}
