import { BREAKPOINTS } from './constants';

/**
 * When the route editor uses its stacked phone layout: one scrolling column
 * with a sticky bottom action bar. A sideways phone (844x390) is wider than
 * the mobile breakpoint, so short screens count as phones too; the floating
 * desktop panels leave almost no room on them.
 */
export const EDITOR_STACKED_QUERY = `(max-width: ${BREAKPOINTS.mobile - 1}px), (max-height: 500px)`;
