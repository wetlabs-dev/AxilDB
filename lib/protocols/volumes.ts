import { Prisma } from '@prisma/client'

export type Measurement = { plantInstanceId: string; individualVolumeMl?: number }

/** Unknown quantities stay unknown. Only measured solution counts toward the lower bound. */
export function checkVolumes(rows: Measurement[], preparedMl: number | null) {
  const measured = new Map<string, number>()
  let total = new Prisma.Decimal(0)
  for (const {plantInstanceId, individualVolumeMl: amount} of rows) {
    if (amount === undefined) continue
    if (measured.has(plantInstanceId) || !Number.isFinite(amount) || amount <= 0 || amount > 1000000)
      throw Error('Enter one positive measured volume per treated plant.')
    measured.set(plantInstanceId, amount)
    total = total.add(amount)
  }
  if (measured.size && (!preparedMl || !Number.isFinite(preparedMl) || total.gt(preparedMl) ||
      (measured.size < rows.length && total.eq(preparedMl))))
    throw Error('Check measured volumes against the preparation and leave room for unmeasured applications.')
  return measured
}

export function measuredVolume(snapshot: Prisma.JsonValue) {
  const amount = (snapshot as {individualVolumeMl?: unknown} | null)?.individualVolumeMl
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : null
}

/** A measured dose and a measured volume for the same plant describe one allocation.
 * Compare cross-products so a repeating ratio never needs rounding. Do not persist
 * an inferred dose or volume when only one of the two was actually measured. */
export function checkBatchMeasurements(
  fd:FormData, plants:string[],
  preparation:{doseAmount:number|null;doseUnit:string|null;waterVolumeMl:number|null}
){
  const targets=new Set(plants)
  const doses=new Map<string,number>()
  const solution=new Map<string,number>()
  const seen=new Set<string>()
  for(const [key,value] of fd.entries()){
    const target=key.startsWith('doseAmount:')?doses:key.startsWith('individualVolumeMl:')?solution:null
    if(!target) continue
    if(seen.has(key)) throw Error('Duplicate individual measurement.')
    seen.add(key)
    if(!String(value).trim()) continue
    const id=key.slice(key.indexOf(':')+1)
    if(!targets.has(id)) throw Error('Enter measurements only for selected plants.')
    const amount=Number(value)
    if(!Number.isFinite(amount)||amount<=0) throw Error('Enter positive individual measurements.')
    target.set(id,amount)
  }
  const {doseAmount,doseUnit,waterVolumeMl}=preparation
  const volumes=checkVolumes(plants.map(plantInstanceId=>({
    plantInstanceId,individualVolumeMl:solution.get(plantInstanceId)
  })),waterVolumeMl)
  if(!doses.size) return {volumes,doses}
  if(!doseUnit||!doseAmount||!Number.isFinite(doseAmount)||doseAmount<=0||
    (waterVolumeMl!==null&&(!Number.isFinite(waterVolumeMl)||waterVolumeMl<=0)))
    throw Error('Enter the shared dose and unit before recording individual doses.')
  const total=new Prisma.Decimal(doseAmount)
  const scale=new Prisma.Decimal(waterVolumeMl??1)
  let allocated=new Prisma.Decimal(0)
  let unknown=false
  for(const id of plants){
    const dose=doses.get(id), volume=volumes.get(id)
    if(dose===undefined&&volume===undefined){unknown=true;continue}
    const byVolume=volume===undefined?undefined:total.mul(volume)
    const byDose=dose===undefined?undefined:scale.mul(dose)
    if(byVolume&&byDose&&!byVolume.eq(byDose))
      throw Error('Individual dose and volume must match the shared concentration.')
    allocated=allocated.add(byDose??byVolume!)
  }
  const capacity=total.mul(scale)
  if(allocated.gt(capacity)||(unknown&&allocated.eq(capacity)))
    throw Error('Check individual amounts against the preparation and leave room for unmeasured applications.')
  return {volumes,doses}
}
