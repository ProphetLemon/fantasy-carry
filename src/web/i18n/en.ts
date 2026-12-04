export const en = {
  'site.name': 'Fantasy Carry',
  'layout.skipToContent': 'Skip to main content',
  'layout.homeLink': 'Fantasy Carry, home',
  'footer.language': 'Language',
  'footer.dataBefore': 'Game data comes from ',
  'footer.dataAfter': ', licensed under ',
  'footer.dataEnd': '.',
  'footer.noAffiliation': 'Fantasy Carry is a free, non-profit fan project with no affiliation with Riot Games.',
  'footer.source': 'Source code',
  'home.documentTitle': 'Fantasy Carry: a free fantasy game for LoL esports',
  'home.heading': 'Build your weekly lineup. Carry your league.',
  'home.pitch':
    'Fantasy Carry is a free, fan-made fantasy game for League of Legends esports. Each week you pick one player per role plus a coach, then compete with other fans in your league. It is in closed alpha for the LEC 2027 Winter split: invited users only.',
  'home.signInHeading': 'Sign in',
  'home.signInDiscord': 'Sign in with Discord',
  'home.signInGoogle': 'Sign in with Google',
} as const;

export type MessageKey = keyof typeof en;
