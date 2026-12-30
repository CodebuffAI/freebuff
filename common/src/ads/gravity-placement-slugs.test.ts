import { describe, expect, test } from 'bun:test'

import {
  fromGravitySlug,
  gravityPlacementForClient,
  gravityRequestPlacement,
  toGravitySlug,
} from './gravity-placement-slugs'

const wire = (id: string, client: 'browser' | 'hosted_desktop' | 'native') =>
  toGravitySlug(gravityPlacementForClient(id, client))

describe('Gravity request copy limits', () => {
  test('applies the same budget to each spelling of a text placement', () => {
    for (const id of [
      'Above-Input-CLI',
      'Single-Ad-Unit-1',
      'Chat-AboveInput-Rotating-CLI',
    ]) {
      expect(gravityRequestPlacement(id)).toEqual({
        placement_id: 'Single-Ad-Unit-1',
        max_ad_text_chars: 50,
      })
    }
    expect(
      gravityRequestPlacement('Android-Coding-After-Assistant-Message'),
    ).toEqual(gravityRequestPlacement('Inline-After-Agent-Android'))
  })

  test('keeps the hosted Desktop slug and the corresponding format budget', () => {
    expect(
      gravityRequestPlacement('Inline-After-Buffy-Web', 'hosted_desktop'),
    ).toEqual({
      placement_id: 'Inline-After-Buffy-Desktop',
      max_ad_text_chars: 60,
    })
    expect(
      gravityRequestPlacement('Inline-Link-After-Agent-Web', 'hosted_desktop'),
    ).toEqual({
      placement_id: 'Inline-Link-After-Agent-Desktop',
      max_ad_text_chars: 50,
    })
  })

  test('leaves other dashboard settings intact', () => {
    for (const id of [
      'Desktop-Billboard-Sidebar:web',
      'Above-iFrame',
      'CLI-Chat-Inline-9',
      'new-slot',
    ]) {
      expect(gravityRequestPlacement(id)).toEqual({
        placement_id: toGravitySlug(id),
      })
    }
  })
})

describe('gravityPlacementForClient (COD-2257)', () => {
  test('hosted Desktop sends each Web workspace slot as a Desktop slug', () => {
    expect(wire('Inline-After-Agent-Web', 'hosted_desktop')).toBe(
      'Desktop-Inline-Chat',
    )
    expect(wire('Above-Input-Web', 'hosted_desktop')).toBe('Desktop-Below-Chat')
    expect(wire('Inline-Link-After-Agent-Web', 'hosted_desktop')).toBe(
      'Inline-Link-After-Agent-Desktop',
    )
    expect(wire('Desktop-Billboard-Sidebar:web', 'hosted_desktop')).toBe(
      'Sidebar-Desktop',
    )
    expect(wire('Inline-After-Buffy-Web', 'hosted_desktop')).toBe(
      'Inline-After-Buffy-Desktop',
    )
  })

  test('browsers keep the Web slugs', () => {
    expect(wire('Desktop-Billboard-Sidebar:web', 'browser')).toBe('Sidebar-Web')
    expect(wire('Inline-After-Buffy-Web', 'browser')).toBe(
      'Inline-After-Buffy-Web',
    )
    expect(wire('Inline-Link-After-Agent-Web', 'browser')).toBe(
      'Inline-Link-After-Agent-Web',
    )
  })

  test('only listed ids move, and inherited object keys are not slugs', () => {
    expect(gravityPlacementForClient('toString', 'hosted_desktop')).toBe(
      'toString',
    )
    expect(gravityPlacementForClient('Inline-After-Buffy-iOS', 'native')).toBe(
      'Inline-After-Buffy-iOS',
    )
  })

  test('the Desktop slugs Gravity echoes resolve back to an id we know', () => {
    expect(fromGravitySlug('Sidebar-Desktop')).toBe('Desktop-Billboard-Sidebar')
    expect(
      gravityPlacementForClient('Inline-After-Buffy-Web', 'hosted_desktop'),
    ).toBe(fromGravitySlug('Inline-After-Buffy-Desktop'))
  })
})
