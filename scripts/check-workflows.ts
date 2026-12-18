import './check-protocols'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

for (const path of ['app/workflow-actions.ts','app/api/photos/route.ts','app/workflows/page.tsx']) {
  const source=readFileSync(path,'utf8')
  assert.doesNotMatch(source,/workflowRunStep\.(create|update)|ensureStarterWorkflow|completeWorkflowStep/)
}
console.log('Legacy execution routes retired')
