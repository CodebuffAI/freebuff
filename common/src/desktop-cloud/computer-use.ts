export const COMPUTER_LIST_TOOL_NAME = 'computer_list_tools'
export const COMPUTER_CALL_TOOL_NAME = 'computer_call'
export const COMPUTER_TOOL_PREFIX = 'computer_'
export const COMPUTER_SETUP_PROGRESS = 'computer_setup'
/** The macOS permissions computer use needs, in the order Desktop asks for them. A setup progress
 * value names one in `waiting` while Desktop waits for the user to turn it on. */
export const COMPUTER_PERMISSIONS = { accessibility: 'Accessibility', screen_recording: 'Screen Recording' } as const
export type ComputerPermission = keyof typeof COMPUTER_PERMISSIONS
/** The driver tools that act on the computer, rather than read it. */
export const COMPUTER_ACTIONS: ReadonlySet<string> = new Set(['click', 'type_text', 'press_key', 'hotkey', 'scroll', 'set_value', 'drag'])
