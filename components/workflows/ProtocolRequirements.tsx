import type { Definition } from '@/lib/protocols/definition'
import { requirements } from '@/lib/protocols/requirements'

export function ProtocolRequirements({definition}:{definition:Definition}){
  return <details className="min-w-0">
    <summary>Permissions and required records</summary>
    <p>Managers publish workflows. Gardeners and managers with two-factor authentication can enroll accessions and review tasks.</p>
    <p>Depending on the path taken, you may need the following actions. Enrollment grants no additional permissions.</p>
    <ul className="list-disc pl-5">{requirements(definition).map(item=><li key={item}>{item}</li>)}</ul>
    <p>Connected apps need separate permissions for each operation and its underlying records.</p>
  </details>
}
