/** In-app Help: how UpForge works, in the order a player meets it. Pure data so tests can check it. */
import { HELP_GLOSSARY_URL, HELP_TROUBLESHOOTING_URL, HELP_URL } from '../../../lib/help-links'

export interface HelpStep {
  title: string
  text: string
  /** In-app place to go next. */
  action: { label: string; to: string }
}

export const HELP_STEPS: readonly HelpStep[] = [
  {
    title: 'Play with UpForge open',
    text: 'Recording starts by itself when a match loads and stops when it ends. Choose which modes are recorded in Settings.',
    action: { label: 'Recording settings', to: '/settings?tab=recording' },
  },
  {
    title: 'Read your match report',
    text: 'A couple of minutes after each match, the free report shows one headline, your focus check and the rounds worth rewatching.',
    action: { label: 'Open Matches', to: '/recordings' },
  },
  {
    title: 'Analyse the matches that matter',
    text: 'AI coaching watches your recording and explains what cost you rounds. Pick the games you want to learn from.',
    action: { label: 'Choose a match', to: '/recordings' },
  },
  {
    title: 'Practise one habit',
    text: 'Your coach turns your focus into a short drill. Do it before you queue, then check it in your next games.',
    action: { label: 'Open Practice', to: '/training' },
  },
]

export interface HelpLink { label: string; url: string; note: string }

/** Pages outside the app. Each one says it opens in the browser. */
export const HELP_LINKS: readonly HelpLink[] = [
  { label: 'Fix a problem', url: HELP_TROUBLESHOOTING_URL, note: 'Upload, analysis and recording problems' },
  { label: 'What the stats mean', url: HELP_GLOSSARY_URL, note: 'Every stat name in your reports' },
  { label: 'All help topics', url: HELP_URL, note: 'The full help page' },
  { label: 'Ask on Discord', url: 'https://discord.gg/MDD3WVRaEq', note: 'Players and the UpForge team' },
]
