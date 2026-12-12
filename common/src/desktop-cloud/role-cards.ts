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
  `Design a logo for ${of}: four different directions side by side, each with a one-line reason. When I pick one, give me an icon, a wordmark and a dark version.`
const sidekick = (kind: 'sidekick' | 'assistant') =>
  `Build me my own AI ${kind}: a chat page with its own name and personality that I can talk to right away. Open it when it's ready, and show me how to change what it knows and how it talks.`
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
        'Fix a bug in my project. Reproduce it first, find the root cause, make the smallest change that fixes it, and add a test that would have caught it. Run the tests, then show me what changed and why.',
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
        'Automate a task I keep doing by hand. Build it to run on its own, run it once now and show me the result, and tell me how to change or stop it. Make sensible choices instead of asking me questions.',
      reply:
        "Sounds good. Describe the task and how often it should run, and I'll automate it right away.",
    },
    {
      id: 'dev-look-pro',
      title: 'Make my app look pro',
      subtitle: 'Paste a URL → a pro redesign',
      mode: 'code',
      prompt:
        'Make my app look polished and professional without breaking anything: consistent spacing and type, a clean colour palette, clear buttons, and proper empty, loading and error states. Start with the main screen, show it to me, then do the rest.',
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
        'Make me a small browser game I can play right away: simple controls, a score, rising difficulty and a restart button, drawn with shapes and colours instead of art files. Open it so I can play, then suggest one upgrade.',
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
        'Build and publish my portfolio: a strong intro with my name and what I do, my best work with images, a short about section and a way to contact me. Make it look great on phones and send me the live link.',
      reply:
        "Sounds good. Upload your work and tell me your name and what you do, and I'll build it right away.",
    },
    {
      id: 'web-redesign',
      title: 'Redesign any site',
      subtitle: 'Paste a URL → a fresh redesign',
      mode: 'code',
      prompt:
        'Redesign a website as a modern, polished homepage. Keep its content and brand, fix the layout, type and spacing, make it work well on phones, and show me the before and after.',
      reply:
        "Sounds good. Paste the site's URL or upload a screenshot, and I'll start the redesign right away.",
    },
    {
      id: 'web-app',
      title: 'Build a real app',
      subtitle: 'Describe it → a working app',
      mode: 'code',
      prompt:
        "Build me a web app I can use today: a clean design, data that's saved between visits, and the main feature working first. Open it so I can try it, then suggest what to add next.",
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
        "Build and publish a launch page for my idea: a headline that says what it does and who it's for, a few clear benefits, and an email signup that saves every signup. Send me the live link and show me where signups go.",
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
        'Build a clickable demo of my product that I can show people: the few core screens, realistic sample data and the main flow working end to end. Open it, then give me a link to share.',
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
        'Make me a brand kit on one page: a logo, a colour palette with hex codes, a font pairing, and the brand shown on a social post, a business card and a website header.',
      reply:
        "Sounds good. Tell me the brand's name and its vibe, or upload an image that feels right, and I'll make the kit right away.",
    },
    {
      id: 'creative-posts',
      title: 'A week of posts',
      subtitle: 'Upload your art → 7 posts ready',
      mode: 'chat',
      prompt:
        'Turn my work into a week of social posts: seven posts, each with a layout, a caption and hashtags, shown together so I can see the whole week, plus when to post each one.',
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
        'Design a printable poster for my event: a bold title, the date, time and place, and print-ready margins, in a style that fits the event. Then give me one alternative.',
      reply:
        "Sounds good. Tell me the event, date, time and place, and add a photo if you have one, and I'll design it right away.",
    },
    {
      id: 'student-club-site',
      title: 'Website for my club',
      subtitle: 'Type the name → a live club site',
      mode: 'code',
      prompt:
        'Build and publish a website for my club or group: what we do, upcoming events, photos and a sign-up form that saves names and emails. Make it look great on phones and send me the live link.',
      reply:
        "Sounds good. Tell me your group's name and what you do, and upload a few photos, and I'll build it right away.",
    },
    {
      id: 'student-flashcards',
      title: 'Flashcards from my notes',
      subtitle: 'Upload notes → a deck to study',
      mode: 'chat',
      prompt:
        "Turn my notes into flashcards I can study right now: short question-and-answer cards covering every key idea. Then quiz me one card at a time, tell me if I'm right, and keep score.",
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
        'Build a live dashboard from my data: the few numbers that matter most up top, a chart of how they change over time, and a table I can filter. Publish it with a link my team can open.',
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
        'Build a bot that answers my team\'s questions from our docs: a simple chat page anyone on the team can open, answers that cite the doc they came from, and an honest "I don\'t know" when the docs don\'t say.',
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
        "Build a simple tool my team can use today: sign-in by email, data that's saved, and a clean design. Get the main feature working first, open it so I can try it, then give me a link to share.",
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
        "Build and publish a website: a clear headline, what it's about, a few highlights and a way to get in touch, looking great on phones. Send me the live link.",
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
