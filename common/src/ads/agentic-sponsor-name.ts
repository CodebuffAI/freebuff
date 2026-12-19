/** Product brands approved for individual agentic campaigns. */
const agenticSponsorNames = new Map([
  ['b6765b87-46a7-48ff-a810-6cf631b1cff9', 'Splain'],
])

export function agenticSponsorName(
  campaignId: string,
  advertiserName: string,
): string {
  return agenticSponsorNames.get(campaignId) ?? advertiserName
}
