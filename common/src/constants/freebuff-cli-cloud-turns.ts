/**
 * Whether a CLI chat runs its turns in Freebuff Cloud, with tools on this
 * computer through the device bridge (docs/desktop/device-execution.md), or in
 * the CLI's own local agent loop as before.
 *
 * `cli_cloud_turns_2026_12` (experiments/records/cli_cloud_turns_2026_12.md):
 *
 *  - `control` (9500 bps): local turns, as before.
 *  - `cloud_turns` (500 bps): Cloud turns.
 *
 * The CLI asks `POST /api/v1/freebuff/cloud-turns` once per chat launch, as
 * soon as its sign-in is loaded. Freebuff admins get Cloud turns without being
 * assigned. Any failure answers local turns.
 */
export const CLI_CLOUD_TURNS_EXPERIMENT_KEY = 'cli_cloud_turns_2026_12'
export const CLI_CLOUD_TURNS_CONTROL_ARM = 'control'
export const CLI_CLOUD_TURNS_ARM = 'cloud_turns'

export const CLI_CLOUD_TURNS_PATH = '/api/v1/freebuff/cloud-turns'

export type CliCloudTurnsResponse = {
  cloudTurns: boolean
  /** The account's arm, for analytics; null when it has none (admins, the
   *  experiment not running, or a failed read). */
  arm: string | null
}
