import { describe, expect, it } from 'bun:test'

import {
  cutAtOpenThinkTag,
  isThinkOnlyResponse,
  removePairedThinkBlocks,
  stripThinkTags,
} from '../think-tags'

describe('stripThinkTags', () => {
  it('strips paired think tags', () => {
    expect(stripThinkTags('<think>plan the change</think>')).toBe('')
    expect(stripThinkTags('<think>a</think>\n\n<think>b</think>')).toBe('')
  })

  it('strips unclosed open think tags', () => {
    expect(stripThinkTags('<think>partial thought')).toBe('')
  })

  it('strips orphan close think tags', () => {
    expect(stripThinkTags('</think>')).toBe('')
    expect(stripThinkTags('</think> ')).toBe('')
    expect(stripThinkTags('  </think>\n')).toBe('')
  })

  it('preserves non-think content around tags', () => {
    expect(stripThinkTags('<think>x</think>\nI will edit the file.')).toBe(
      'I will edit the file.',
    )
    expect(stripThinkTags('</think>\nNext I will spawn the editor.')).toBe(
      'Next I will spawn the editor.',
    )
  })
})

describe('isThinkOnlyResponse', () => {
  it('is false for empty / whitespace-only responses', () => {
    expect(isThinkOnlyResponse('')).toBe(false)
    expect(isThinkOnlyResponse('   \n')).toBe(false)
  })

  it('is true for paired, unclosed, and orphan think scaffolding', () => {
    expect(isThinkOnlyResponse('<think>reasoning</think>')).toBe(true)
    expect(isThinkOnlyResponse('<think>partial')).toBe(true)
    expect(isThinkOnlyResponse('</think>')).toBe(true)
    expect(isThinkOnlyResponse('</think> ')).toBe(true)
  })

  it('is false when there is real content besides think tags', () => {
    expect(isThinkOnlyResponse('Done.')).toBe(false)
    expect(isThinkOnlyResponse('<think>x</think>\nDone.')).toBe(false)
    expect(isThinkOnlyResponse('</think>\nDone.')).toBe(false)
  })
})

// The model's text is a BYOK endpoint's to choose: these must stay linear.
describe('think tag scans on hostile text', () => {
  const fragments = ['<think>', '</think>', 'a', ' ', '\n', '<', '</thi', 'nk>', '<th']
  let seed = 7
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return seed / 2 ** 31
  }
  const randomText = () =>
    Array.from({ length: Math.floor(random() * 24) }, () =>
      fragments[Math.floor(random() * fragments.length)],
    ).join('')

  it('removes paired blocks and cuts an open tag exactly as the regexes did', () => {
    for (let i = 0; i < 5000; i++) {
      const text = randomText()
      const paired = text.replace(/<think>[\s\S]*?<\/think>/g, '')
      expect(removePairedThinkBlocks(text)).toBe(paired)
      expect(cutAtOpenThinkTag(paired)).toBe(paired.replace(/<think>[\s\S]*$/g, ''))
    }
  })

  it('answers in linear time for a megabyte of unclosed opens', () => {
    const text = 'x' + '<think>'.repeat(150_000)
    const started = performance.now()
    expect(isThinkOnlyResponse(text)).toBe(false)
    expect(stripThinkTags(text)).toBe('x')
    // The regexes took ~40 s here (0.6 s at 128 KB, four times per doubling).
    expect(performance.now() - started).toBeLessThan(1000)
  })
})
