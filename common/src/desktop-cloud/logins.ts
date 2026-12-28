import { z } from 'zod/v4'

/**
 * Command-line logins Desktop keeps in step with a Cloud project (docs/cloud-logins.md): the AWS
 * SSO profiles the project names, and Infisical's token where it has an `.infisical.json`.
 */
export const CLOUD_LOGIN_TOOLS = ['aws', 'infisical'] as const
export type CloudLoginTool = (typeof CLOUD_LOGIN_TOOLS)[number]
export const CLOUD_LOGIN_BYTES_MAX = 128 * 1024

/** Files by the path the tool's launcher or CLI reads, relative to the chat's home. */
export const SECRETS_CLI_TOKEN_FILE = '.cache/freebuff-logins/infisical-token'
/** The project id and default environment from the project's `.infisical.json`: often kept out of Git,
 * so no copy of the project brings it. The launcher reads it where the chat has no such file. */
export const SECRETS_CLI_PROJECT_FILE = '.cache/freebuff-logins/infisical-project.json'
export const CLOUD_LOGIN_FILES: Record<CloudLoginTool, RegExp> = {
  aws: /^\.aws\/(config|sso\/cache\/[0-9a-f]{40}\.json)$/,
  infisical: /^\.cache\/freebuff-logins\/infisical-(token|project\.json)$/,
}

/** `digest` is Desktop's own, over what a new sign-in changes; null removes the login from Cloud. */
export const cloudLoginsUpdateSchema = z
  .object({
    logins: z.partialRecord(
      z.enum(CLOUD_LOGIN_TOOLS),
      z.object({
        digest: z.string().regex(/^[0-9a-f]{64}$/),
        files: z.record(z.string().max(200), z.string().max(CLOUD_LOGIN_BYTES_MAX)),
      }).strict().nullable(),
    ),
  })
  .strict()
export type CloudLoginsUpdate = z.infer<typeof cloudLoginsUpdateSchema>
/** What the server holds: no login ever comes back. */
export type CloudLoginsSnapshot = { digests: Partial<Record<CloudLoginTool, string>> }

/**
 * An AWS config as it may travel: SSO profiles and plain settings only. A line like
 * `credential_process` runs a program, which the other computer must not.
 */
const AWS_CONFIG_KEYS = new Set([
  'sso_session', 'sso_account_id', 'sso_role_name', 'sso_start_url', 'sso_region',
  'sso_registration_scopes', 'region', 'output',
])
/** Sections by name, e.g. `profile dev`, `sso-session corp`, `default`. */
export function parseAwsConfig(text: string): Map<string, Record<string, string>> {
  const sections = new Map<string, Record<string, string>>()
  let current: Record<string, string> | null = null
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const header = /^\[\s*([^\]]+?)\s*\]/.exec(line)
    if (header) {
      const name = header[1]!.replace(/\s+/g, ' ')
      current = /^((profile|sso-session) [\w.@+-]+|default)$/.test(name) ? {} : null
      if (current) sections.set(name, current)
      continue
    }
    const setting = /^([a-z_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (current && setting && AWS_CONFIG_KEYS.has(setting[1]!)) current[setting[1]!] = setting[2]!
  }
  return sections
}
export const formatAwsConfig = (sections: Map<string, Record<string, string>>) =>
  [...sections]
    .map(([name, settings]) => `[${name}]\n${Object.entries(settings).map(([k, v]) => `${k} = ${v}\n`).join('')}`)
    .join('\n')
