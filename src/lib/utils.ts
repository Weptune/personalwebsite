import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDate(date: Date) {
  return Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date)
}

// Albums and movies are often logged with a score before the review is written
export function hasReview(body: string | undefined): boolean {
  const text = body?.trim() ?? ''
  return text !== '' && text !== 'Review coming soon.'
}

export function calculateWordCountFromHtml(
  html: string | null | undefined,
): number {
  if (!html) return 0
  const textOnly = html.replace(/<\/?[a-zA-Z][^>]*>/g, '')
  return textOnly.split(/\s+/).filter(Boolean).length
}

export function readingTime(wordCount: number, wordsPerMinute: number = 200): string {
  const readingTimeMinutes = Math.max(1, Math.round(wordCount / wordsPerMinute))
  if (readingTimeMinutes >= 60) {
    const hours = Math.floor(readingTimeMinutes / 60)
    const mins = readingTimeMinutes % 60
    return mins > 0 ? `${hours} hr ${mins} min read` : `${hours} hr read`
  }
  return `${readingTimeMinutes} min read`
}

export function getHeadingMargin(depth: number): string {
  const margins: Record<number, string> = {
    3: 'ml-4',
    4: 'ml-8',
    5: 'ml-12',
    6: 'ml-16',
  }
  return margins[depth] || ''
}
