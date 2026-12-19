import { describe, expect, test } from 'bun:test'

import { withoutTitleHeading } from './artifacts'

// The body is the user's content: only a first line that repeats the title may go.
describe('withoutTitleHeading', () => {
  const title = 'SF Thai Tables — 2 People, 7:00 PM'

  test('drops a first heading that repeats the title, and the blank lines after it', () => {
    expect(withoutTitleHeading(`# ${title}\n\nZen Yai Thai did not show up.`, title)).toBe('Zen Yai Thai did not show up.')
    expect(withoutTitleHeading(`## **sf thai  tables — 2 people, 7:00 pm** ##\r\n\r\nBody`, title)).toBe('Body')
  })

  test('keeps every other heading and the rest of the body as it was', () => {
    expect(withoutTitleHeading('# Restaurants\n\nBody', title)).toBe('# Restaurants\n\nBody')
    expect(withoutTitleHeading(`Intro\n\n# ${title}`, title)).toBe(`Intro\n\n# ${title}`)
    expect(withoutTitleHeading(`# ${title} and more\n\nBody`, title)).toBe(`# ${title} and more\n\nBody`)
    expect(withoutTitleHeading('# \n\nBody', '')).toBe('# \n\nBody')
  })
})
