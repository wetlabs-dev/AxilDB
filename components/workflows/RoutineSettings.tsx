import type { RoutineContext } from '@/lib/protocols/context'
import { cadenceLabel } from '@/lib/care-cadences'
import { formatTypography as prose } from '@/lib/typography'

export function RoutineSettings({settings:s}:{settings:RoutineContext}){
  const interval=(v:RoutineContext['watering'])=>cadenceLabel(v.cadence??{status:v.status,interval:null,unit:null})+' · '+prose(v.source)
  const profile=(p:RoutineContext['accessionProfile'])=>p&&prose(p.name)+' · revision '+p.version+(p.archived?' · archived':'')
  const recipe=(v:RoutineContext['current'])=>v&&prose(v.name)+' · version '+v.version
  return <div className="break-words">
    <p>{s.plantId} · {s.location?prose(s.location.name):'Location unknown'}</p>
    <p>Watering default · {interval(s.definitionWatering)}</p>
    <p>Normal watering · {interval(s.watering)}</p>
    {s.accessionProfile&&<p>Accession profile · {profile(s.accessionProfile)}</p>}
    {s.definitionProfile&&<p>Definition profile · {profile(s.definitionProfile)}</p>}
    <p>Health inspection · {interval(s.health)}</p>
    <p>Pest inspection · {interval(s.pest)}</p>
    <p>Current substrate · {recipe(s.current)??s.substrateMode?.toLowerCase().replaceAll('_',' ')??'Unknown'}</p>
    <p>Recommended substrate · {recipe(s.recommended)??(s.recommendationAmbiguous?'Multiple top recommendations':'No active recommendation')}</p>
  </div>
}
