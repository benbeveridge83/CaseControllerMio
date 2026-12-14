export function formatTexasResearchCopy(result, includeSources = false) {
  if (!includeSources || !result.sources?.length) return result.text
  const sources = result.sources.map((source, index) => [
    `[${index + 1}] ${[source.title, source.court, source.decided_on, source.citation].filter(Boolean).join(' · ')}`,
    source.source_url,
    source.excerpt && `Excerpt: ${source.excerpt.replaceAll('[[', '').replaceAll(']]', '')}`
  ].filter(Boolean).join('\n')).join('\n\n')
  return `${result.text}\n\nSource opinions to review\n\n${sources}`
}
