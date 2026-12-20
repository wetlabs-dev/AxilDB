import './dashboard.css'
import Link from 'next/link'
import { requireServerAdmin } from '@/lib/auth'
import { deploymentAgentConfigured } from '@/lib/deployment-agent'
import { applicationRevision } from '@/lib/application-revision'
import { ApplicationUpdates } from '@/components/ApplicationUpdates'
import packageInfo from '@/package.json'
export default async function ApplicationUpdatesPage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string }>
}) {
  const requested = (await searchParams).jobId
  const initialJobId = requested && /^[a-f0-9]{32}$/.test(requested) ? requested : ''
  await requireServerAdmin()
  const revision = await applicationRevision()
  return (
    <div className="updates">
      <header>
        <Link className="underline" href="/server">
          Server Management
        </Link>
        <h1 className="mt-2 text-3xl font-bold">Application Updates</h1>
        <p>Check for releases and monitor deployments.</p>
      </header>
      <ApplicationUpdates
        version={packageInfo.version}
        imageRevision={revision}
        configured={deploymentAgentConfigured()}
        initialJobId={initialJobId}
      />
    </div>
  )
}
