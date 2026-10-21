/** Pull a 64-character invitation code out of whatever the user pasted (a full link or just the code). */
export function extractInvitationToken(text: string): string | null {
  const m = text.match(/[0-9a-fA-F]{64}/);
  return m ? m[0].toLowerCase() : null;
}
