import { prisma } from '@/lib/prisma'
import type { regimenReview } from '@/lib/protocols/regimen'
import { labelizeTreatment } from '@/lib/treatments'
import { formatMeasurement, formatTypography as prose } from '@/lib/typography'
import { formatTemperature, getUserUnitPreferences } from '@/lib/units'

export type ReviewedRecipe = NonNullable<Awaited<ReturnType<typeof regimenReview>>>['recipe']

const units:Record<string,string>={ML:'mL',L:'L',G:'g',MG:'mg',TSP:'tsp',TBSP:'tbsp',OZ:'oz',FL_OZ:'fl oz',DROPS:'drops'}

// Keep the dose in the reviewed formulation’s units. A preparation is not an
// allocation to each plant, even when only one accession is being reviewed.
export async function RecipeReview({recipe,userId}:{recipe:ReviewedRecipe;userId:string}) {
  const {safety,defaults,dose}=recipe
  const {temperatureUnit}=await getUserUnitPreferences(prisma,userId)
  const ppe=Array.isArray(safety.ppeRequirements)
    ? safety.ppeRequirements.filter((p):p is string=>typeof p==='string').map(labelizeTreatment) : []
  const flags=[
    safety.requiresQuarantine&&'Quarantine required',
    safety.ventilationRequired&&'Ventilation required',
    safety.indoorUseAllowed===false&&'Indoor use excluded',
    safety.outdoorApplicationPreferred&&'Outdoor application preferred',
    safety.keepAwayAquaticSystems&&'Keep away from aquatic systems',
    safety.avoidBlooms&&'Avoid blooms',
    safety.avoidHeat&&'Avoid heat',
    safety.avoidDirectLight&&'Avoid direct light',
  ].filter(Boolean)
  return <div className="space-y-2 break-words text-sm">
    <p>Application method · {labelizeTreatment(defaults.applicationMethod)}
      {defaults.targetArea&&' · '+labelizeTreatment(defaults.targetArea)}</p>
    {recipe.products.map(p=><p key={p.id}>Product · {prose(p.name)}
      {p.concentration&&' · '+prose(p.concentration)}</p>)}
    {dose?<p>Recipe reference · {formatMeasurement(dose.amount+' '+(units[dose.unit]??dose.unit))}
      {dose.volume!=null&&' in '+formatMeasurement(dose.volume+' mL')+' of water'}</p>:
      <p>Reference dose unavailable. Review the original recipe.</p>}
    {defaults.strength&&<p>Strength · {prose(defaults.strength)}</p>}
    {recipe.manufacturerDoseText&&<p>Manufacturer’s directions · {prose(recipe.manufacturerDoseText)}</p>}
    <p className="whitespace-pre-wrap">{prose(recipe.instructions??'')}</p>
    {safety.minimumIntervalDays!=null&&safety.minimumIntervalDays>0
      ?<p>Minimum interval · {safety.minimumIntervalDays} {safety.minimumIntervalDays===1?'day':'days'}</p>
      :<p>Minimum interval unavailable. Review the recipe before any repeat application.</p>}
    {recipe.maximumApplications!=null&&<p>Maximum applications · {recipe.maximumApplications}</p>}
    <h3 className="font-semibold">Precautions</h3>
    <p>Protective equipment · {ppe.join(', ')||'Not recorded'}</p>
    {flags.length>0&&<p>{flags.join(' · ')}</p>}
    {safety.petSafety&&<p>Pet safety · {labelizeTreatment(safety.petSafety)}</p>}
    {safety.reentryIntervalHours!=null&&<p>Reentry interval · {safety.reentryIntervalHours} {safety.reentryIntervalHours===1?'hour':'hours'}</p>}
    {safety.temperatureMinC!=null&&<p>Minimum temperature · {formatTemperature(safety.temperatureMinC,temperatureUnit)}</p>}
    {safety.temperatureMaxC!=null&&<p>Maximum temperature · {formatTemperature(safety.temperatureMaxC,temperatureUnit)}</p>}
    {safety.precautions&&<p className="whitespace-pre-wrap">Precautions · {prose(safety.precautions)}</p>}
    {safety.incompatibilities&&<p className="whitespace-pre-wrap">Incompatibilities · {prose(safety.incompatibilities)}</p>}
    {safety.disposalNotes&&<p className="whitespace-pre-wrap">Disposal · {prose(safety.disposalNotes)}</p>}
    {safety.contraindications&&<p className="whitespace-pre-wrap">Contraindications · {prose(safety.contraindications)}</p>}
    {safety.safetyNotes&&<p className="whitespace-pre-wrap">Safety notes · {prose(safety.safetyNotes)}</p>}
  </div>
}
