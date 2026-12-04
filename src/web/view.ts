import { Eta } from 'eta';

export const VIEWS_DIR = new URL('./views/', import.meta.url).pathname;

/**
 * Template engine used by every page. `autoEscape` is on: `<%= %>` escapes
 * HTML, and raw output (`<%~ %>`) is reserved for the pre-rendered layout body.
 */
export function createEta(views: string = VIEWS_DIR): Eta {
  return new Eta({ views, autoEscape: true, useWith: false, cache: true });
}
