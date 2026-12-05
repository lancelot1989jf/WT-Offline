/**
 * The window's pages and the sections of those that have a section list in the side panel.
 */

export const PAGES = ['home', 'saves', 'tuning', 'mods', 'copies', 'settings', 'about'] as const;
export type PageId = (typeof PAGES)[number];

export const SAVE_SECTIONS = ['list', 'overview', 'battles', 'vehicles', 'official', 'backup'] as const;
export type SaveSection = (typeof SAVE_SECTIONS)[number];

export const TUNING_SECTIONS = ['rewards', 'battle', 'bots', 'newProfile', 'research'] as const;
export type TuningSection = (typeof TUNING_SECTIONS)[number];

export const MODS_SECTIONS = ['list', 'presets'] as const;
export type ModsSection = (typeof MODS_SECTIONS)[number];

export const COPY_SECTIONS = ['list', 'summary', 'features', 'maintain'] as const;
export type CopySection = (typeof COPY_SECTIONS)[number];

export const SETTINGS_SECTIONS = ['general', 'launch', 'diag', 'dev'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export interface Route {
  readonly page: PageId;
  readonly copies: CopySection;
  readonly saves: SaveSection;
  readonly tuning: TuningSection;
  readonly mods: ModsSection;
  readonly settings: SettingsSection;
}

export const START_ROUTE: Route = {
  page: 'home',
  saves: 'list',
  tuning: 'rewards',
  mods: 'list',
  copies: 'list',
  settings: 'general',
};

/** Where a link points: a page, and for pages with sections, which one. */
export type Destination =
  | { readonly page: 'home' | 'about' }
  | { readonly page: 'saves'; readonly section?: SaveSection }
  | { readonly page: 'tuning'; readonly section?: TuningSection }
  | { readonly page: 'mods'; readonly section?: ModsSection }
  | { readonly page: 'copies'; readonly section?: CopySection }
  | { readonly page: 'settings'; readonly section?: SettingsSection };

export function navigate(route: Route, to: Destination): Route {
  switch (to.page) {
    case 'saves':
      return { ...route, page: 'saves', saves: to.section ?? route.saves };
    case 'tuning':
      return { ...route, page: 'tuning', tuning: to.section ?? route.tuning };
    case 'mods':
      return { ...route, page: 'mods', mods: to.section ?? route.mods };
    case 'copies':
      return { ...route, page: 'copies', copies: to.section ?? route.copies };
    case 'settings':
      return { ...route, page: 'settings', settings: to.section ?? route.settings };
    default:
      return { ...route, page: to.page };
  }
}
