import { manualSections } from './user-manual'

function list(items: string[] = []) {
  if (items.length === 0) return '_None._'
  return items.map((item) => `- ${item}`).join('\n')
}

export function manualMarkdown() {
  const lines: string[] = [
    '# AxilDB User Manual',
    '',
    'This manual is generated from the same structured help content used by the in-app Help page. It covers AxilDB’s major workflows, permissions, warnings, and operational notes.',
    '',
    'Sign in and open Help to enlarge the illustrations for each topic. Server administrators can refresh the fictional sample collection in Server Management → Documentation Illustrations. Published screenshots stay inside AxilDB.',
    '',
    '## Contents',
    '',
    ...manualSections.map((section) => `- [${section.title}](#${section.id})`),
    '',
  ]

  for (const section of manualSections) {
    lines.push(`## ${section.title}`, '')
    lines.push(section.purpose, '')
    if (section.route) lines.push(`App route: \`${section.route}\``, '')
    lines.push('### How It Is Used', '', list(section.howTo), '')
    if (section.notes?.length) lines.push('### Notes', '', list(section.notes), '')
    if (section.warnings?.length) lines.push('### Warnings', '', list(section.warnings), '')
  }

  return lines.join('\n')
}
