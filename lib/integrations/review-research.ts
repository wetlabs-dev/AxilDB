import { researchOptions, reviewDefinitionJob } from './definition-research'
import { researchJobs, researchResults } from '../curator-research'
import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import { fail } from './contracts'
import { jobs, results } from './review-research-contracts'

export async function read(db: DB, _ctx: Context, op: string, input: unknown) {
  if (op === 'intelligence.research.options.read') return researchOptions(db, input)
  if (op === 'intelligence.research.jobs.read') {
    const query = jobs.parse(input)
    if (query.jobId && query.afterJobId) return fail(400, 'invalid_input')
    return (await researchJobs(db, query)) ?? fail(404, 'resource_not_found')
  }
  if (op === 'intelligence.research.results.read') {
    return (await researchResults(db, results.parse(input))) ?? fail(404, 'resource_not_found')
  }
  return fail(400, 'invalid_operation')
}

export async function review(db: DB, _ctx: Context, op: string, input: unknown): Promise<Proposal> {
  return reviewDefinitionJob(db, op, input)
}
