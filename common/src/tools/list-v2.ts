import { toolParams } from './list'
import { applyPatchParams } from './params/tool-v2/apply-patch'
import { askUserParams } from './params/tool-v2/ask-user'
import { codeSearchDisplayVariants, codeSearchParams } from './params/tool-v2/code-search'
import { endTurnParams } from './params/tool-v2/end-turn'
import { generateImageParams } from './params/tool-v2/generate-image'
import { globParams } from './params/tool-v2/glob'
import { gravityIndexParams } from './params/tool-v2/gravity-index'
import { listDirectoryParams } from './params/tool-v2/list-directory'
import { readFilesDisplayVariants, readFilesParams } from './params/tool-v2/read-files'
import { readUrlParams } from './params/tool-v2/read-url'
import { renderUIParams } from './params/tool-v2/render-ui'
import { runFileChangeHooksParams } from './params/tool-v2/run-file-change-hooks'
import {
  runTerminalCommandNoAttributionDescription,
  runTerminalCommandParams,
} from './params/tool-v2/run-terminal-command'
import { skillParams } from './params/tool-v2/skill'
import { spawnAgentsParams } from './params/tool-v2/spawn-agents'
import { strReplaceParams } from './params/tool-v2/str-replace'
import { suggestFollowupsParams } from './params/tool-v2/suggest-followups'
import { webSearchParams } from './params/tool-v2/web-search'
import { writeFileParams } from './params/tool-v2/write-file'
import { writeTodosParams } from './params/tool-v2/write-todos'

import type { $ToolParams, ToolName } from './constants'

/**
 * The tool definitions the new agent's model is shown (`agentV2` on the agent
 * template): `toolParams` with every tool whose text changed taken from
 * `params/tool-v2`. Only descriptions differ, so a call is still checked and
 * run with `toolParams`.
 */
export const toolParamsV2 = {
  ...toolParams,
  apply_patch: applyPatchParams,
  ask_user: askUserParams,
  code_search: codeSearchParams,
  end_turn: endTurnParams,
  generate_image: generateImageParams,
  glob: globParams,
  gravity_index: gravityIndexParams,
  list_directory: listDirectoryParams,
  read_files: readFilesParams,
  read_url: readUrlParams,
  render_ui: renderUIParams,
  run_file_change_hooks: runFileChangeHooksParams,
  run_terminal_command: runTerminalCommandParams,
  skill: skillParams,
  spawn_agents: spawnAgentsParams,
  str_replace: strReplaceParams,
  suggest_followups: suggestFollowupsParams,
  web_search: webSearchParams,
  write_file: writeFileParams,
  write_todos: writeTodosParams,
} satisfies {
  [K in ToolName]: $ToolParams<K>
}

export {
  codeSearchDisplayVariants as codeSearchDisplayVariantsV2,
  readFilesDisplayVariants as readFilesDisplayVariantsV2,
  runTerminalCommandNoAttributionDescription as runTerminalCommandNoAttributionDescriptionV2,
}

/** What the new agent's skill tool says in place of the list when no skill is installed. */
export const NO_SKILLS_TEXT_V2 = 'No skills are installed, so there is nothing to load.'
