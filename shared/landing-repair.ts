const OPENING = 'Your finished work conflicts with newer commits on '

/** Sent by the server, not the user, when finished work does not merge cleanly. */
export function landingRepairPrompt(branch: string, files: string[]): string {
  return [
    `${OPENING}${branch}, so Mew could not add it there automatically:`,
    ...files.map(file => `- ${file}`),
    '',
    `In this worktree, commit your work, run \`git rebase ${branch}\`, and resolve the conflicts so that both changes keep working.`,
    'Do not change unrelated files or touch the main checkout. Mew lands the result when you finish.',
  ].join('\n')
}

/**
 * The branch named by a repair prompt, or null for any other message. The text itself is the marker, because it survives
 * saved transcripts, runtime replays, and agent hosts started by an older server.
 */
export function landingRepairBranch(text: string): string | null {
  if (!text.startsWith(OPENING)) return null
  const end = text.indexOf(', so Mew could not add it there automatically:', OPENING.length)
  return end < 0 ? null : text.slice(OPENING.length, end)
}
