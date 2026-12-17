/**
 * One entry per market type in "Table 1" (EventHedge / NextHedge staging).
 *
 * Events expire daily, so nothing here hard-codes an event ticker. Each type says how to
 * FIND a live event (a series ticker, or a rule that derives it) and what a correct event
 * of that type looks like in the API and in the UI. Specs loop over this list.
 *
 * Verified against app-staging.nexthedge.io on 2026-11-19.
 */

/** Where the app lands when you open `#/event/<eventTicker>` */
export type Layout =
  | 'ladder' // redirects to #/ladder/<line>?event=<event>&view=event (line strip + "N of M lines")
  | 'event' // stays on #/event/<event> ("N contenders", Ranked list, Contracts)
  | 'perp'; // #/perp/<venue>:<ticker>

export type Finder =
  | { kind: 'series'; series: string; venue?: 1 | 5 }
  | { kind: 'bundledGame' } // venue 5 game derived from the next live KXNFLGAME event
  | { kind: 'goldUpDown' } // gold-updown-1d-YYYY-MM-DD-2315z (venue 5, no series ticker)
  | { kind: 'perp'; venueId: number; ticker: string };

/** How chance should move across a ladder, by the line's number (strike, margin, total, date) */
export type Monotonic = 'falls' | 'rises';

export interface MarketTypeSpec {
  /** short code used in test IDs, e.g. UI-TYP-SA-01 */
  code: string;
  /** name as in Table 1 */
  label: string;
  find: Finder;
  layout: Layout;
  /** first breadcrumb link (the category scope) */
  scope: 'Commodities' | 'Climate' | 'Economics' | 'Sports' | 'Perps';
  /** every line subtitle must match */
  subtitle: RegExp;
  minLines: number;
  maxLines?: number;
  /** outcomes are mutually exclusive, so YES prices across lines add up to ~100% */
  exclusive?: boolean;
  /** ladder lines are split by a "Side" toggle (spread teams, "Before" vs "Before July") */
  sideSplit?: boolean;
  /** number to sort ladder lines by, read from the subtitle */
  lineNumber?: (subtitle: string) => number;
  monotonic?: Monotonic;
  /** chart view buttons that must be present on the ladder ("Chart view" group) */
  chartViews?: string[];
  /** chart view buttons that must NOT be present */
  noChartViews?: string[];
  /** EA-180: ladder opens on ~10 lines around 50% */
  opensAround50?: boolean;
  /** EA-180: the event crumb on the ladder goes to the parent GAME */
  crumbGoesToGame?: boolean;
}

const num = (s: string) => Number((s.match(/-?[\d,]+(\.\d+)?/)?.[0] ?? 'NaN').replace(/,/g, ''));
const year = (s: string) => {
  // "Before 2029" -> 2029.0, "Before July 2028" -> 2028.5
  const y = num(s);
  return /July/i.test(s) ? y + 0.5 : y;
};

export const MARKET_TYPES: MarketTypeSpec[] = [
  {
    code: 'SA', label: 'Strike – above', layout: 'ladder', scope: 'Commodities',
    find: { kind: 'series', series: 'KXWTI' },
    subtitle: /^Above \$[\d,]+(\.\d+)?$/, minLines: 5,
    lineNumber: num, monotonic: 'falls',
    chartViews: ['Over time', 'Across lines', 'Distribution'], opensAround50: true,
  },
  {
    code: 'SB', label: 'Strike – below', layout: 'ladder', scope: 'Commodities',
    find: { kind: 'series', series: 'KXWTIMIN' },
    subtitle: /^[\d,]+(\.\d+)? or below$/, minLines: 3,
    lineNumber: num, monotonic: 'rises',
    chartViews: ['Over time', 'Distribution'], opensAround50: true,
  },
  {
    code: 'RG', label: 'Range (buckets)', layout: 'ladder', scope: 'Climate',
    find: { kind: 'series', series: 'KXHIGHNY' },
    subtitle: /^(\d+° to \d+°|\d+° or (below|above))$/, minLines: 3,
    exclusive: true,
    // ranges get "Across ranges" in place of the strike types' "Across lines"
    // "Dates" is required everywhere: on 2026-11-23 it was on staging only, so this fails on production until it ships
    chartViews: ['Over time', 'Across ranges', 'Distribution', 'Dates'], noChartViews: ['Across lines'],
  },
  {
    code: 'EX', label: 'Exact count', layout: 'event', scope: 'Economics',
    find: { kind: 'series', series: 'KXRATECUTCOUNT' },
    subtitle: /^Exactly \d+ cuts?$/, minLines: 3, exclusive: true,
  },
  {
    code: 'DL', label: 'Date ladder', layout: 'ladder', scope: 'Economics',
    find: { kind: 'series', series: 'KXFEDHIKE' },
    subtitle: /^Before (July )?\d{4}$/, minLines: 2, sideSplit: true,
    lineNumber: year, monotonic: 'rises',
    chartViews: ['Over time', 'Distribution'],
  },
  {
    code: 'GM', label: 'Game (moneyline)', layout: 'event', scope: 'Sports',
    find: { kind: 'series', series: 'KXNFLGAME' },
    subtitle: /^[A-Z][A-Za-z .'()-]+$/, minLines: 2, maxLines: 2, exclusive: true,
  },
  {
    code: 'SP', label: 'Spread', layout: 'ladder', scope: 'Sports',
    find: { kind: 'series', series: 'KXNFLSPREAD' },
    subtitle: /^.+ wins by over \d+(\.5)? (points|goals|runs)$/, minLines: 2, sideSplit: true,
    lineNumber: num, monotonic: 'falls',
    chartViews: ['Over time', 'Distribution'], opensAround50: true, crumbGoesToGame: true,
  },
  {
    code: 'TT', label: 'Total', layout: 'ladder', scope: 'Sports',
    find: { kind: 'series', series: 'KXNFLTOTAL' },
    subtitle: /^Over \d+(\.5)? points$/, minLines: 2,
    lineNumber: num, monotonic: 'falls',
    chartViews: ['Over time', 'Distribution'], opensAround50: true, crumbGoesToGame: true,
  },
  {
    code: 'BG', label: 'Bundled game (venue 5)', layout: 'event', scope: 'Sports',
    find: { kind: 'bundledGame' },
    subtitle: /.+/, minLines: 3,
  },
  {
    code: 'CT', label: 'Contenders', layout: 'event', scope: 'Sports',
    find: { kind: 'series', series: 'KXSB' },
    subtitle: /^[A-Z][A-Za-z .'()-]+$/, minLines: 3, exclusive: true,
  },
  {
    code: 'CO', label: 'Categorical outcome', layout: 'event', scope: 'Economics',
    find: { kind: 'series', series: 'KXFEDDECISION' },
    subtitle: /^(Cut|Hike) (>)?\d+bps$|^Fed maintains rate$/, minLines: 3, exclusive: true,
  },
  {
    code: 'MP', label: 'Multi-pick', layout: 'event', scope: 'Climate',
    find: { kind: 'series', series: 'KXRAIN' },
    subtitle: /^[A-Z][A-Za-z .'-]+$/, minLines: 3,
    // NOT exclusive: several cities can be YES, so no sum-to-100% check
  },
  {
    code: 'BN', label: 'Binary (Yes/No)', layout: 'event', scope: 'Economics',
    find: { kind: 'series', series: 'KXRECSSNBER' },
    subtitle: /.+/, minLines: 1, maxLines: 1,
  },
  {
    code: 'UD', label: 'Up/Down', layout: 'event', scope: 'Commodities',
    find: { kind: 'goldUpDown' },
    subtitle: /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}[AP]M - .+$/, minLines: 1, maxLines: 1,
  },
  {
    code: 'PP', label: 'Live Price (Perp)', layout: 'perp', scope: 'Perps',
    find: { kind: 'perp', venueId: 1, ticker: 'KXBTCPERP' },
    subtitle: /.*/, minLines: 1,
  },
];

export const typeByCode = (code: string) => {
  const t = MARKET_TYPES.find((x) => x.code === code);
  if (!t) throw new Error(`Unknown market type code ${code}`);
  return t;
};

/** All types that are prediction-market events (everything except perps) */
export const EVENT_TYPES = MARKET_TYPES.filter((t) => t.layout !== 'perp');
