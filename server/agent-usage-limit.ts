// Reads when a provider's subscription usage limit resets, so Mew can schedule a continuation.

export const usageLimitContinuationPrompt = '사용량 한도 때문에 중단된 작업을 이어서 진행하세요. 이전 대화와 현재 파일 상태를 확인하고 이미 완료한 작업이나 도구 실행은 반복하지 말고 남은 작업을 완료하세요.'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const UNIT_MS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 }
/** Send a minute after the named reset: providers print minute precision. */
const RESET_MARGIN_MS = 60_000

/** A standalone usage-limit line that some adapters print as assistant text instead of an error. */
export function terminalUsageLimitMessage(reply: string): string | null {
  const line = reply.trim().split(/\n/).at(-1)?.trim() ?? ''
  return /^(?:you(?:'|’)ve hit your (?:usage )?limit|claude ai usage limit reached|\d+-hour limit reached|weekly limit reached)\b/i.test(line) ? line : null
}

/**
 * When to retry after a usage-limit message such as Codex's "try again at 5:20 PM" or Claude's
 * "resets 5pm". Clock times are read in the server's local time zone, which is where the CLI
 * printed them; a named zone such as "(Asia/Seoul)" is ignored. Returns null without a reset time.
 */
export function usageLimitResetAt(text: string, now = new Date()): Date | null {
  const reset = parseReset(text, now)
  return reset ? new Date(Math.max(reset.getTime(), now.getTime()) + RESET_MARGIN_MS) : null
}

function parseReset(text: string, now: Date): Date | null {
  const epoch = /usage limit reached\|(\d{10})\b/i.exec(text)
  if (epoch) return new Date(Number(epoch[1]) * 1_000)

  const relative = /(?:try again|resets?|available)\s+in\s+((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,]*(?:and\s+)?)+)/i.exec(text)
  if (relative) {
    let ms = 0
    for (const [, amount, unit] of relative[1].matchAll(/(\d+)\s*([a-z]+)/gi)) ms += Number(amount) * UNIT_MS[unit[0].toLowerCase()]
    return new Date(now.getTime() + ms)
  }

  const absolute = /(?:try again at|resets?(?: at)?)\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:(\d{4}),?\s+)?(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?m?\.?/i.exec(text)
  if (!absolute) return null
  const [, monthName, day, year, hourText, minuteText, meridiem] = absolute
  if (minuteText === undefined && !meridiem) return null // A bare number is not a clock time.
  let hour = Number(hourText)
  if (meridiem) hour = hour % 12 + (meridiem.toLowerCase() === 'p' ? 12 : 0)
  const minute = Number(minuteText ?? 0)
  if (hour > 23 || minute > 59) return null
  const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) : -1
  if (monthName && month < 0) return null
  const at = new Date(now)
  at.setSeconds(0, 0)
  at.setHours(hour, minute)
  if (month >= 0) {
    at.setFullYear(year ? Number(year) : now.getFullYear(), month, Number(day))
    return at
  }
  // A clock time without a date is the next one; a moment ago means the message is slightly stale.
  if (at.getTime() < now.getTime() - 3_600_000) at.setDate(at.getDate() + 1)
  return at
}
