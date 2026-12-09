/**
 * Which stylesheets a page links (NFR-PERF-3). The CSS is split per element; every page links the shell (`tokens`,
 * `base`) and then only the element sheets its template draws with, always in this cascade order. A template that is
 * not listed links every sheet, so a new or rarely seen page is never left unstyled.
 */
export const STYLESHEETS = ['tokens', 'base', 'card', 'board', 'items', 'packs', 'collection', 'ranking', 'pages'] as const;

export type Stylesheet = (typeof STYLESHEETS)[number];

const SHELL: readonly Stylesheet[] = ['tokens', 'base'];

/** The element sheets of each page template, beyond the shell. Checked against full captures of every element. */
const BY_TEMPLATE: Readonly<Record<string, readonly Stylesheet[]>> = {
  'home.eta': ['card', 'pages'],
  'about.eta': ['pages'],
  'competitions.eta': ['pages'],
  'account.eta': ['pages'],
  'account-link-confirm.eta': ['pages'],
  // The 404 draws an empty card slot (`.empty-slot`, card.css).
  'not-found.eta': ['card', 'pages'],
  'lineup.eta': ['card', 'board', 'items'],
  'lineup-empty.eta': ['card', 'board', 'items'],
  'packs.eta': ['card', 'items', 'packs'],
  'pack.eta': ['card', 'items', 'packs'],
  'cards.eta': ['card', 'items', 'collection'],
  'tier-up.eta': ['card', 'items', 'collection'],
  'ranking.eta': ['ranking'],
  'leagues.eta': ['ranking'],
  'league.eta': ['ranking'],
  'league-join.eta': ['ranking'],
  'results.eta': ['card', 'ranking'],
};

/** The stylesheets a page rendered from `template` links, in cascade order. */
export function stylesFor(template: string): Stylesheet[] {
  const own = BY_TEMPLATE[template];
  if (!own) return [...STYLESHEETS];
  return STYLESHEETS.filter((sheet) => SHELL.includes(sheet) || own.includes(sheet));
}
