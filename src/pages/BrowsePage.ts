import { Locator } from '@playwright/test';
import { BasePage } from './BasePage';

export type MapMetric = 'Open Interest' | 'Notional Value (24hr)' | 'OI (24hr)' | 'Top Mover (Price 24h)';

/** a subcategory as the map shows it now: "Energy" with its button text "Energy 70.3K" (Perps: "Crypto $581.5M") */
export type MapSubcategory = { name: string; text: string };

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Browse screen: a category map (treemap of tiles).
 * Subcategories are never hard-coded: the maps only list subcategories with live markets, and that set
 * changes from day to day, so tests read them from the map with readSubcategories().
 */

export class BrowsePage extends BasePage {
  readonly findOnMapBtn = this.page.getByRole('button', { name: 'Find on the map' });
  readonly customizeBtn = this.page.getByRole('button', { name: 'Customize the map' });
  readonly biggestSwings = this.main.getByText('BIGGEST VOLUME SWINGS');

  /** The treemap container: <div class="treemap-body"> holding the group headers and the tiles */
  readonly treemapBody = this.main.locator('.treemap-body');

  /** Group header buttons inside the treemap, e.g. <button class="treemap-band-label">Crypto <span>$772.3M</span></button> */
  readonly treemapGroups = this.treemapBody.locator('button.treemap-band-label');

  /** One group header inside the treemap, matched by its name ("Crypto $772.3M" -> "Crypto") */
  treemapGroup(group: string): Locator {
    return this.treemapGroups.filter({ hasText: new RegExp(`^\\s*${escRe(group)}\\s+\\$`) });
  }

  /** the subcategories this map shows now: "Browse <name>" buttons (prediction maps) or group headers (Perps) */
  async readSubcategories(perps: boolean): Promise<MapSubcategory[]> {
    if (perps) {
      return (await this.treemapGroups.allInnerTexts()).map((t) => {
        const text = t.replace(/\s+/g, ' ').trim();
        return { name: text.replace(/\s+\$?[\d.]+[KMB]?$/, ''), text };
      });
    }
    return this.subcategoryButtons.evaluateAll((bs) =>
      bs.map((b) => ({ name: (b.getAttribute('aria-label') ?? '').replace(/^Browse /, ''), text: (b.textContent ?? '').replace(/\s+/g, ' ').trim() })));
  }

  /** the button that opens a subcategory: "Browse AI Tokens" (prediction) or the "Metals $201.5M" group header (Perps) */
  subcategoryButton(perps: boolean, name: string): Locator {
    return perps ? this.treemapGroup(name) : this.subcategoryButtons.and(this.page.getByRole('button', { name: `Browse ${name}`, exact: true }));
  }

  // ---- any category map (prediction maps and Perps)
  /** heading of the map page, e.g. "Commodities", "AI Tokens", "Perps" */
  readonly mapTitle = this.main.getByRole('heading', { level: 1 });
  /** <div role="group" aria-label="Map view">: Top Volume (24hr) / ... (prediction) or Open Interest / ... (Perps) */
  readonly mapViewGroup = this.main.getByRole('group', { name: 'Map view' });
  /** the search box "Find on the map" opens */
  readonly findBox = this.page.getByRole('textbox', { name: /^Search markets/ })
    .or(this.page.getByRole('searchbox', { name: /^Search markets/ })).or(this.page.getByRole('combobox', { name: /^Search markets/ })).first();
  /** "Browse Energy" buttons on a prediction category map (one per subcategory) */
  readonly subcategoryButtons = this.main.getByRole('button', { name: /^Browse / });
  /** prediction map tiles (Sports: without the contract "legs" nested inside game tiles) */
  readonly predictionTiles = this.page.getByRole('region', { name: 'Market map' }).locator('a.treemap-tile:not(.treemap-leg)');

  // ---- "Customize the map" panel: two <div class="map-customize-column"> columns, "View" and "Filter"
  readonly customizePanel = this.page.locator('.map-customize-column').first();
  readonly customizeFilterTitle = this.page.getByRole('heading', { name: 'Filter', level: 3 });
  /** Group toggle: "Every event / Grouped" (prediction) or "By class / Every perp" (Perps) */
  readonly groupToggle = this.page.getByRole('group', { name: 'Group', exact: true });
  /** Filter > Show: "All events N / Followed N / Quoted N" (prediction maps) */
  readonly universeGroup = this.page.getByRole('group', { name: 'Universe' });
  /** Filter > Venue: "All venues N / Kalshi N / Polymarket US N" (Sports) */
  readonly venueGroup = this.page.getByRole('group', { name: 'Venue', exact: true });
  readonly customizeTitle = this.customizePanel.getByRole('heading', { name: 'View', exact: true });
  /** <fieldset><legend>Size by</legend> radios: Vol (Notional 24h) / Open interest / OI change 24h / 24h move */
  readonly sizeByGroup = this.customizePanel.getByRole('group', { name: 'Size by' });
  /** <fieldset><legend>Colour by</legend> radios: Volume vs prior 24h / Open interest vs prior 24h / 24h price move */
  readonly colourByGroup = this.customizePanel.getByRole('group', { name: 'Colour by' });
  /** <div class="segmented" role="group" aria-label="Scale"> buttons: Linear / √ */
  readonly scaleGroup = this.customizePanel.getByRole('group', { name: 'Scale' });

  async openPerps(assetClass?: string) {
    // same form the app uses in its own links: #/?scope=perps:Crypto
    await this.open(assetClass ? `/?scope=perps:${assetClass}` : '/?scope=perps');
  }

  metricButton(metric: MapMetric): Locator {
    return this.main.getByRole('button', { name: metric, exact: true });
  }

  /**
   * Group header button e.g. "Crypto $906.1M".
   * Careful: searches all of <main>, which also contains the side menu (Perps > Indices / Metals / Crypto).
   * Prefer treemapGroup(), which only looks inside the map.
   */
  groupButton(group: string): Locator {
    return this.main.getByRole('button', { name: new RegExp(`^${group}\\b`) });
  }

  /** Map tile link. Accessible name looks like "BTC, 24h volume $426.6M, open interest $23.5M" */
  tile(symbol: string): Locator {
    return this.main.getByRole('link', { name: new RegExp(`^${symbol}, 24h volume`) });
  }

  allTiles(): Locator {
    return this.main.locator('a[href^="#/perp/"][aria-label*="24h volume"]');
  }

  async tileTickers(): Promise<string[]> {
    const hrefs = await this.allTiles().evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    return hrefs.map((h) => h.replace('#/perp/', ''));
  }
}
