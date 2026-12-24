import { manualMarkdown } from '@/lib/manual-markdown'

// Same public instructions as the bundled manual. No image URLs or collection data.
export function GET() {
  return new Response(manualMarkdown(), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': 'attachment; filename="AxilDB-Manual.md"',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
