import type { ProjectWorkspaceMode } from './workspace-mode'

/**
 * The new chat's role cards (Settings → Admin → Role cards): three per
 * onboarding role, each a picture of the result over a detailed prompt. A
 * click starts a chat holding the prompt and the card's written reply, which
 * asks for what the person adds (notes, a URL, a name) and may offer an app
 * to connect; no model runs until
 * they answer (history-store.ts `startRoleCardChat`).
 *
 * Ids are logged on `starter:clicked`, so they are append-only: retire a card
 * by removing it from its role, never by renaming it.
 */
export type RoleCard = {
  id: string
  title: string
  subtitle: string
  mode: ProjectWorkspaceMode
  prompt: string
  /** The chat's first reply, written here: it asks for what the person adds. */
  reply: string
  /** Apps the reply offers, each drawn under it as a Connect card (docs/freebuff-integrations.md). */
  apps?: readonly string[]
}

/** The onboarding role ids (`freebuff-onboarding.ts`), and `none` for an account without one. */
export const ROLE_CARD_SETS = [
  { value: 'professional_dev', label: 'Developer' },
  { value: 'hobbyist', label: 'Hobbyist' },
  { value: 'web_designer', label: 'Web designer' },
  { value: 'founder', label: 'Founder/CEO' },
  { value: 'creative', label: 'Creative' },
  { value: 'student', label: 'Student' },
  { value: 'operations', label: 'Operations' },
  { value: 'none', label: 'No role' },
] as const

export type RoleCardSet = (typeof ROLE_CARD_SETS)[number]['value']

const logo = (of: string) =>
  `Design four logo ideas for ${of}, then polish the one I pick.`
const sidekick = (kind: 'sidekick' | 'assistant') =>
  `Build me an AI ${kind} with its own name and personality that I can chat with.`
const LOGO_REPLY =
  "Sounds good. Tell me the name, what it's for and any colours you like, and I'll draw the options right away."
const SIDEKICK_REPLY =
  "Sounds good. Tell me what it should help with and the personality you want, and I'll build it right away."

export const ROLE_CARDS: Readonly<Record<RoleCardSet, readonly RoleCard[]>> = {
  professional_dev: [
    {
      id: 'dev-fix-bug',
      title: 'Fix my top bug',
      subtitle: 'Connect GitHub → a tested fix',
      mode: 'code',
      prompt:
        'Find and fix a bug in my project, add a test for it, and show me what changed.',
      reply:
        "Sounds good. Connect GitHub and tell me which issue, or paste the error and the code it points to, and I'll start right away.",
      apps: ['github'],
    },
    {
      id: 'dev-agent',
      title: 'Build my AI agent',
      subtitle: 'Describe a chore → it runs itself',
      mode: 'code',
      prompt:
        'Build an agent that does a task I keep doing by hand, then run it once.',
      reply:
        "Sounds good. Describe the task and how often it should run, and I'll automate it right away.",
    },
    {
      id: 'dev-look-pro',
      title: 'Make my app look pro',
      subtitle: 'Paste a URL → a pro redesign',
      mode: 'code',
      prompt:
        'Make my app look polished and professional without breaking anything.',
      reply:
        "Sounds good. Upload your app's files or a screenshot, or paste its URL, and I'll start right away.",
    },
  ],
  hobbyist: [
    {
      id: 'hobby-game',
      title: 'Make a game I can play',
      subtitle: 'Click once → play in a minute',
      mode: 'code',
      prompt:
        'Make me a simple browser game with a score that I can play right away.',
      reply:
        "Sounds good. Give me a theme or a game you love, or say surprise me, and I'll build it right away.",
    },
    {
      id: 'hobby-logo',
      title: 'Logo for my project',
      subtitle: 'Type a name → four logos to pick',
      mode: 'chat',
      prompt: logo('my project'),
      reply: LOGO_REPLY,
    },
    {
      id: 'hobby-sidekick',
      title: 'My own AI sidekick',
      subtitle: 'Describe it → chat right now',
      mode: 'code',
      prompt: sidekick('sidekick'),
      reply: SIDEKICK_REPLY,
    },
  ],
  web_designer: [
    {
      id: 'web-portfolio',
      title: 'Portfolio in minutes',
      subtitle: 'Add your work → a live portfolio',
      mode: 'code',
      prompt:
        'Build and publish my portfolio site, and send me the link.',
      reply:
        "Sounds good. Upload your work and tell me your name and what you do, and I'll build it right away.",
    },
    {
      id: 'web-redesign',
      title: 'Redesign any site',
      subtitle: 'Paste a URL → a fresh redesign',
      mode: 'code',
      prompt:
        'Redesign a website so it looks modern and works well on phones.',
      reply:
        "Sounds good. Paste the site's URL or upload a screenshot, and I'll start the redesign right away.",
    },
    {
      id: 'web-app',
      title: 'Build a real app',
      subtitle: 'Describe it → a working app',
      mode: 'code',
      prompt:
        'Build me a web app I can use today, with my data saved.',
      reply:
        "Sounds good. Describe what the app should do in a sentence or two, and I'll build it right away.",
    },
  ],
  founder: [
    {
      id: 'founder-waitlist',
      title: 'Launch page + waitlist',
      subtitle: 'Describe your idea → live signups',
      mode: 'code',
      prompt:
        'Build a launch page for my idea with an email waitlist, and publish it.',
      reply:
        "Sounds good. Tell me your idea in a sentence or two, and add a logo if you have one, and I'll build it right away.",
    },
    {
      id: 'founder-logo',
      title: 'Logo for my startup',
      subtitle: 'Type a name → four logos to pick',
      mode: 'chat',
      prompt: logo('my startup'),
      reply: LOGO_REPLY,
    },
    {
      id: 'founder-mvp',
      title: 'Build my MVP',
      subtitle: 'Describe it → a demo to share',
      mode: 'code',
      prompt:
        'Build a clickable demo of my product that I can share.',
      reply:
        "Sounds good. Describe your product and who it's for, or upload a deck or sketch, and I'll build it right away.",
    },
  ],
  creative: [
    {
      id: 'creative-brand-kit',
      title: 'My brand kit',
      subtitle: 'Add one image → a whole brand',
      mode: 'chat',
      prompt:
        'Make me a brand kit: a logo, colours and fonts, shown together.',
      reply:
        "Sounds good. Tell me the brand's name and its vibe, or upload an image that feels right, and I'll make the kit right away.",
    },
    {
      id: 'creative-posts',
      title: 'A week of posts',
      subtitle: 'Upload your art → 7 posts ready',
      mode: 'chat',
      prompt:
        'Turn my work into a week of social posts with captions.',
      reply:
        "Sounds good. Upload your work and tell me what your account is about, and I'll plan the week right away.",
    },
    {
      id: 'creative-sidekick',
      title: 'My own AI sidekick',
      subtitle: 'Describe it → chat right now',
      mode: 'code',
      prompt: sidekick('sidekick'),
      reply: SIDEKICK_REPLY,
    },
  ],
  student: [
    {
      id: 'student-poster',
      title: 'Poster for my event',
      subtitle: 'Add a photo → a poster to print',
      mode: 'chat',
      prompt:
        'Design a printable poster for my event.',
      reply:
        "Sounds good. Tell me the event, date, time and place, and add a photo if you have one, and I'll design it right away.",
    },
    {
      id: 'student-club-site',
      title: 'Website for my club',
      subtitle: 'Type the name → a live club site',
      mode: 'code',
      prompt:
        'Build a website for my club with events and a sign-up form.',
      reply:
        "Sounds good. Tell me your group's name and what you do, and upload a few photos, and I'll build it right away.",
    },
    {
      id: 'student-flashcards',
      title: 'Flashcards from my notes',
      subtitle: 'Upload notes → a deck to study',
      mode: 'chat',
      prompt:
        'Turn my notes into flashcards and quiz me.',
      reply:
        "Sounds good. Upload or paste your notes, and I'll make your flashcards right away.",
    },
  ],
  operations: [
    {
      id: 'ops-dashboard',
      title: 'Live team dashboard',
      subtitle: 'Link a sheet → a live dashboard',
      mode: 'code',
      prompt:
        'Build a live dashboard from my data that my team can open.',
      reply:
        "Sounds good. Connect Google Sheets and tell me which sheet, or upload a spreadsheet or CSV, and I'll build it right away.",
      apps: ['googlesheets'],
    },
    {
      id: 'ops-team-bot',
      title: 'Ask-anything team bot',
      subtitle: 'Add docs → it answers your team',
      mode: 'code',
      prompt:
        "Build a bot that answers my team's questions from our docs.",
      reply:
        "Sounds good. Connect Google Drive or Notion and tell me where the docs are, or upload them, and I'll build it right away.",
      apps: ['googledrive', 'notion'],
    },
    {
      id: 'ops-team-tool',
      title: 'Build a team tool',
      subtitle: 'Describe it → a team-ready tool',
      mode: 'code',
      prompt:
        'Build a simple tool my team can use today.',
      reply:
        "Sounds good. Describe what your team needs to track or get done, and I'll build it right away.",
    },
  ],
  none: [
    {
      id: 'norole-logo',
      title: 'Design a logo',
      subtitle: 'Type a name → four logos to pick',
      mode: 'chat',
      prompt: logo('me'),
      reply: LOGO_REPLY,
    },
    {
      id: 'norole-assistant',
      title: 'My own AI assistant',
      subtitle: 'Describe it → chat right now',
      mode: 'code',
      prompt: sidekick('assistant'),
      reply: SIDEKICK_REPLY,
    },
    {
      id: 'norole-website',
      title: 'My own website',
      subtitle: 'Type a name → a live website',
      mode: 'code',
      prompt:
        'Build and publish a website for me, and send me the link.',
      reply:
        "Sounds good. Tell me what the site is for and what it should say, and add a logo or photos if you have them, and I'll build it right away.",
    },
  ],
}

/** An onboarding role's cards; a role with none of its own (or none at all) gets the No-role set. */
export function roleCardsFor(role: string | null | undefined): readonly RoleCard[] {
  return role && Object.hasOwn(ROLE_CARDS, role) ? ROLE_CARDS[role as RoleCardSet] : ROLE_CARDS.none
}

export function roleCard(id: string): RoleCard | undefined {
  return Object.values(ROLE_CARDS).flat().find((card) => card.id === id)
}
