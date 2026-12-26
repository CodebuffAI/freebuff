import {
  AD_REPORT_REASON_MIN_LENGTH,
  AD_REPORT_REASON_MAX_LENGTH,
  AdReportReasonSchema,
} from '@codebuff/common/ads/ad-report'
import { sanitizeTerminalText } from '@codebuff/common/util/terminal-safe-text'
import { useKeyboard } from '@opentui/react'
import React, { useState, useSyncExternalStore } from 'react'

import { Button } from './button'
import { FocusLayer, useFocusable } from '../focus/focus-react'
import { MultilineInput } from './multiline-input'
import {
  adReports,
  type AdReportPrompt as ReportPrompt,
  type AdReportRegistry,
} from '../ads/ad-reports'
import { useTheme } from '../hooks/use-theme'
import { createTextPasteHandler } from '../utils/strings'
import { isPlainEnterKey } from '../utils/terminal-enter-detection'
import { BORDER_CHARS } from '../utils/ui-constants'

export function useAdReportPrompt(registry: AdReportRegistry = adReports) {
  return useSyncExternalStore(registry.subscribe, registry.getPrompt)
}

/**
 * A private client form: never the composer, history, transcript, or
 * model. Keyboard ownership lives in the KeyboardFocusManager: this
 * dialog is a modal layer whose explanation field, Submit button, and
 * Cancel button are its Tab-ordered elements. While sending, every
 * element is disabled, so the layer has no keyboard owner and keys
 * cannot fall through to the composer below.
 */
export function AdReportPrompt(props: {
  prompt: ReportPrompt
  registry?: AdReportRegistry
}) {
  return (
    <FocusLayer id="ad-report" modal tabNavigation>
      <AdReportForm {...props} />
    </FocusLayer>
  )
}

function AdReportForm({
  prompt,
  registry = adReports,
}: {
  prompt: ReportPrompt
  registry?: AdReportRegistry
}) {
  const theme = useTheme()
  const [value, setValue] = useState('')
  const [cursor, setCursor] = useState(0)
  const { status } = prompt
  const busy = status === 'sending'
  const valid = AdReportReasonSchema.safeParse(value).success
  const explanation = useFocusable('explanation', {
    order: 0,
    enabled: !busy,
    autoFocus: true,
  })
  const submitButton = useFocusable('submit', { order: 1, enabled: !busy })
  const cancelButton = useFocusable('cancel', { order: 2, enabled: !busy })
  const submit = () => {
    if (valid && !busy) void registry.submit(value)
  }
  useKeyboard((key) => {
    if (busy) return
    if (key.name === 'escape' || (key.ctrl && key.name === 'c')) {
      key.preventDefault()
      registry.cancel()
    } else if (key.ctrl && key.name === 's') {
      key.preventDefault()
      submit()
    } else if (!explanation.isKeyboardOwner && isPlainEnterKey(key)) {
      // Tab is handled by the focus layer; Enter activates whichever
      // button currently owns the keyboard.
      key.preventDefault()
      if (submitButton.isKeyboardOwner) submit()
      else if (cancelButton.isKeyboardOwner) registry.cancel()
    }
  })
  const change = ({
    text,
    cursorPosition,
  }: {
    text: string
    cursorPosition: number
  }) => {
    if (busy) return
    setValue(text)
    setCursor(cursorPosition)
  }
  return (
    <box
      border
      borderStyle="single"
      borderColor={theme.primary}
      customBorderChars={BORDER_CHARS}
      style={{ flexDirection: 'column', paddingLeft: 1, paddingRight: 1 }}
    >
      <text style={{ fg: theme.foreground }}>
        {`Report ad: ${sanitizeTerminalText(prompt.ad.title)}`}
      </text>
      <text style={{ fg: theme.secondary }}>
        {`Explain the problem (${AD_REPORT_REASON_MIN_LENGTH}–${AD_REPORT_REASON_MAX_LENGTH} characters).`}
      </text>
      <box onMouseDown={() => explanation.claim()}>
        <MultilineInput
          value={value}
          cursorPosition={cursor}
          onChange={change}
          onSubmit={() => {}}
          onKeyIntercept={(key) => {
            // Enter edits the explanation; submitting is always deliberate.
            if (!isPlainEnterKey(key)) return false
            key.preventDefault()
            change({
              text: value.slice(0, cursor) + '\n' + value.slice(cursor),
              cursorPosition: cursor + 1,
            })
            return true
          }}
          onPaste={createTextPasteHandler(value, cursor, change)}
          placeholder="What is wrong with this ad?"
          focused={explanation.isKeyboardOwner}
          minHeight={3}
          maxHeight={5}
        />
      </box>
      <text style={{ fg: valid ? theme.muted : theme.warning }}>
        {`${value.trim().length}/${AD_REPORT_REASON_MAX_LENGTH} characters${valid ? '' : ` · Enter ${AD_REPORT_REASON_MIN_LENGTH}–${AD_REPORT_REASON_MAX_LENGTH} characters to submit`}`}
      </text>
      {status === 'error' && (
        <text style={{ fg: theme.error }}>
          Could not send the report. Your explanation is saved here; try again.
        </text>
      )}
      <box style={{ flexDirection: 'row', gap: 2 }}>
        <Button
          onClick={() => {
            submitButton.claim()
            submit()
          }}
        >
          <text style={{ fg: valid && !busy ? theme.primary : theme.muted }}>
            {`${submitButton.isKeyboardOwner ? '› ' : ''}[${busy ? 'Sending…' : 'Submit report'}]`}
          </text>
        </Button>
        <Button
          onClick={() => {
            cancelButton.claim()
            registry.cancel()
          }}
        >
          <text style={{ fg: busy ? theme.muted : theme.secondary }}>
            {`${cancelButton.isKeyboardOwner ? '› ' : ''}[Cancel]`}
          </text>
        </Button>
      </box>
      <text style={{ fg: theme.muted }}>
        Ctrl+S submit · Esc cancel · Tab choose a button · Enter newline
      </text>
    </box>
  )
}
