/** Presentation only. CLI ids and saved provider names must round-trip unchanged. */
export function formatPickerModelName(name: string): string {
  return name.trim()
    .replace(/[-_‐‑–\s]+/g, ' ')
    .replace(/\b[a-z]/g, letter => letter.toUpperCase())
    .replace(/\bGPT\s+(?=\d)/i, 'GPT-')
}

/** Leave user-named connections alone. Older generated GPT rows may include a suffix. */
export function providerModelName(name: string): string {
  const label = name.replace(/ \((ChatGPT|Codex)\)$/, '')
  return /^gpt[-_ ]?\d/i.test(label) ? formatPickerModelName(label) : label
}
