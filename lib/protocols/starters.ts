import { validateDefinition } from './definition'

function duration(key: string, label: string, days: number) {
  return { key, label, type: 'DURATION', unit: 'DAY', min: 1, max: 365, default: days }
}
function days(parameter: string) { return { unit: 'DAY', amount: { parameter } } }
const inspection = (parameter: string) => ({ dimension: 'GENERAL_INSPECTION', days: { parameter } })
const established = [{ dimension: 'WATERING', days: { parameter: 'later_water' } }, inspection('later_inspection')]
const review = (question: string, yes = 'complete') => ({
  question, answers: [
    { label: 'Yes', to: yes }, { label: 'No', to: 'recheck' }, { label: 'Uncertain', to: 'recheck' },
  ],
})

const culture = {
  kind: 'BOTANICAL', name: 'Tissue Culture Acclimatization', category: 'Establishment',
  description: 'An editable example. Review timing, media and care with your grower before enrollment.',
  outcome: 'Ready for normal substrate and repotted', estimatedDays: 112,
  parameters: [
    duration('initial_water', 'Initial watering interval', 2), duration('later_water', 'Later watering interval', 4),
    duration('initial_inspection', 'Initial inspection interval', 7), duration('later_inspection', 'Later inspection interval', 14),
    duration('establishment', 'Initial establishment', 28), duration('rooting', 'Root establishment', 28),
    duration('partial', 'Partial ventilation', 28), duration('full', 'Full ventilation', 28),
    duration('retry', 'Readiness review interval', 7),
  ],
  stages: [
    {
      key: 'initial', title: 'Initial establishment', anchor: 'ACTIONS', wait: days('establishment'), next: 'roots',
      actions: [
        { key: 'deflask', kind: 'DEFLASK', title: 'Deflask' },
        { key: 'rinse', kind: 'RINSE', title: 'Rinse thoroughly' },
        { key: 'inspect', kind: 'HEALTH_CHECK', title: 'Inspect the accession' },
        { key: 'plant', kind: 'PLANT', title: 'Plant in acclimatization media in a grow cup' },
      ],
      care: [
        { dimension: 'WATERING', days: { parameter: 'initial_water' } },
        inspection('initial_inspection'),
        { dimension: 'GUIDANCE', text: 'Keep lightly moist. Check the medium before watering.' },
      ].map(c => ({ ...c, start: 'AFTER_ACTIONS' })),
    },
    { key: 'roots', title: 'Root establishment', care: established, wait: days('rooting'), next: 'partial' },
    { key: 'partial', title: 'Partial ventilation', anchor: 'ACTIONS', care: established, wait: days('partial'),
      actions: [{ key: 'vent', title: 'Partially uncover the grow cup', kind: 'VENT' }], next: 'full' },
    { key: 'full', title: 'Full ventilation', anchor: 'ACTIONS', care: established, wait: days('full'),
      actions: [{ key: 'uncover', title: 'Remove the humidity cover', kind: 'UNCOVER' }], next: 'ready' },
    { key: 'ready', title: 'Readiness evaluation', care: established,
      evaluation: review('Is this plant ready for its normal substrate?', 'repot') },
    { key: 'recheck', title: 'Wait for another readiness check', care: established, wait: days('retry'), next: 'ready' },
    { key: 'repot', title: 'Transfer to normal substrate', care: established,
      actions: [{ key: 'repot', title: 'Repot using the recommended substrate', kind: 'REPOT', recommendedSubstrate: true }], next: 'complete' },
  ],
}

function monitor(name: string, question: string) {
  return {
    kind: 'BOTANICAL', name, category: 'Monitoring', outcome: question,
    description: 'Editable monitoring example. Confirm the interval for this accession.',
    parameters: [duration('interval', 'Review interval', 7)],
    stages: [
      { key: 'recheck', title: 'Monitor establishment', care: [inspection('interval')], wait: days('interval'), next: 'review' },
      { key: 'review', title: 'Review progress', care: [inspection('interval')], evaluation: review(question) },
    ],
  }
}

export function treatmentExample(followUp = true) {
  return validateDefinition({
    kind: 'TREATMENT', name: 'Multi-Application Treatment', category: 'Treatment',
    description: 'Choose an approved recipe and check its label, timing and application limits.',
    outcome: 'Record the actual applications and any requested follow-up.',
    parameters: [
      { key: 'recipe', type: 'TREATMENT', label: 'Treatment recipe' },
      { key: 'count', type: 'INTEGER', label: 'Total applications', min: 1, max: 100, default: 3 },
      duration('interval','Application interval',7),
      ...(followUp ? [duration('follow_up','Follow-up interval',7)] : []),
    ],
    stages: [
      { key: 'applications', title: 'Record applications', actions: [{
        key: 'apply', kind: 'TREAT', title: 'Apply the selected treatment', reference: 'recipe',
        repeat: { count: { parameter: 'count' }, interval: days('interval'), anchor: 'COMPLETION', missed: 'OUTSTANDING' },
      }], ...(followUp ? {anchor:'ACTIONS',wait:days('follow_up')} : {}), next: followUp ? 'observe' : 'complete' },
      ...(followUp ? [{ key: 'observe', title: 'Assess response',
        evaluation: { question: 'What response did you observe?', answers: ['Improved','Unchanged','Worse','Uncertain'].map(label => ({ label, to: 'complete' })) } }] : []),
    ],
  })
}

export const starters = [
  culture,
  monitor('Bare-Root Establishment','Has this plant established new roots?'),
  monitor('Propagation Establishment','Is the propagation independently established?'),
  monitor('Plant Rehabilitation and Monitoring','Is this plant ready to leave rehabilitation?'),
  treatmentExample(),
].map(validateDefinition)
