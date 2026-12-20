import { ArrowRight, Droplets, BookOpen, Thermometer } from 'lucide-react'
import { formatTypography } from '@/lib/typography'

type Metric = {
  measure: string
  sample: number
  count: number
  interpretation: string
  key?: string
}
export function Finding({
  metric,
  path,
  fingerprint,
  total,
  source = false,
}: {
  metric: Metric
  path: string
  fingerprint: string
  total?: number
  source?: boolean
}) {
  const { key, count, sample } = metric
  const excluded = total === undefined ? 0 : Math.max(0, total - sample)
  const link = (result: string) =>
    path +
    '?' +
    new URLSearchParams({ metric: key!, result, fingerprint }) +
    '#findings'
  const Icon = source ? BookOpen : key === 'humidity' ? Droplets : Thermometer
  return (
    <article className="care-highlight">
      <h2>
        <Icon aria-hidden="true" />
        {source
          ? 'Acquisition sources'
          : key === 'humidity'
          ? 'Humidity ranges'
          : 'Temperature ranges'}
      </h2>
      {sample > 0 ? (
        <>
          <strong className="care-count">
            {count}{' '}
            <small>
              of {sample}{' '}
              {source ? 'missing a source' : 'outside the preferred range'}
            </small>
          </strong>
          <div className="care-bar" aria-hidden="true">
            <span style={{ width: (100 * count) / sample + '%' }} />
          </div>
          <small>
            {count} {source ? 'missing' : 'outside'} · {sample - count}{' '}
            {source ? 'with a source' : 'overlap'}
          </small>
          <p>
            {source
              ? count
                ? 'Check where these plants came from before relying on their acquisition history.'
                : 'Every acquisition has a recorded source.'
              : count
              ? 'The recorded location and plant ranges don’t overlap. Check conditions before moving any plants.'
              : 'Each assessed plant’s preferred range overlaps its recorded location range.'}
          </p>
        </>
      ) : (
        <p>
          {source
            ? 'No acquisitions recorded.'
            : 'No plants have enough valid data for this comparison.'}
        </p>
      )}
      <div className="care-links">
        {count > 0 && (
          <a
            className="ax-care-action"
            href={
              source
                ? path + '?view=sources&fingerprint=' + fingerprint
                : link('affected')
            }
          >
            Review {count}{' '}
            {source
              ? count === 1
                ? 'record'
                : 'records'
              : count === 1
              ? 'plant'
              : 'plants'}{' '}
            <ArrowRight size={16} />
          </a>
        )}
        {excluded > 0 && (
          <a href={link('excluded')}>
            Why {excluded} {excluded === 1 ? 'plant was' : 'plants were'}{' '}
            excluded
          </a>
        )}
      </div>
    </article>
  )
}

export function MetricList({
  metrics,
  path,
  fingerprint,
}: {
  metrics: Metric[]
  path: string
  fingerprint: string
}) {
  return (
    <div className="care-metrics">
      {!metrics.length && <p>No records to compare.</p>}
      {metrics.map((m) => {
        const label = /^[A-Z_]+$/.test(m.measure)
          ? m.measure.charAt(0) +
            m.measure.slice(1).replaceAll('_', ' ').toLowerCase()
          : m.measure
        return (
          <div key={m.measure}>
            <h3>{label}</h3>
            <strong>
              {m.sample ? m.count + ' of ' + m.sample : 'No comparison data'}
            </strong>
            {m.sample > 0 && (
              <div className="care-bar neutral" aria-hidden="true">
                <span
                  style={{
                    width: Math.min(100, (100 * m.count) / m.sample) + '%',
                  }}
                />
              </div>
            )}
            <p>{formatTypography(m.interpretation)}</p>
            {m.key && m.count > 0 && (
              <a
                aria-label={'View records for '+label}
                href={
                  path +
                  '?metric=' +
                  m.key +
                  '&result=affected&fingerprint=' +
                  fingerprint +
                  '#findings'
                }
              >
                View records →
              </a>
            )}
          </div>
        )
      })}
    </div>
  )
}
