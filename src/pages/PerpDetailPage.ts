import { Locator } from '@playwright/test';
import { BasePage } from './BasePage';

/** Perp detail screen: #/perp/{venueId}:{ticker} */
export class PerpDetailPage extends BasePage {
  readonly backToPerps = this.page.getByRole('link', { name: 'Back to Perps' });
  readonly breadcrumbPerps = this.page.getByRole('link', { name: 'Perps', exact: true });
  /** Venue link, e.g. link "Open BTC on Kalshi in a new tab" -> https://kalshi.com/perps/kxbtcperp */
  readonly openOnVenue = this.page.getByRole('link', { name: /^Open .+ on .+ in a new tab$/ });

  /** The ticker shown as a link to the venue, e.g. link "KXBTCPERP" -> https://kalshi.com/perps/kxbtcperp */
  tickerVenueLink(ticker: string): Locator {
    return this.page.getByRole('link', { name: ticker, exact: true });
  }
  readonly priceSection = this.main.getByText('Price', { exact: true }).first();
  readonly orderData = this.main.getByText('Order data', { exact: true });
  readonly orderFlow = this.main.getByText('Order flow', { exact: true });
  readonly tradesAndOrders = this.main.getByText('Trades and orders', { exact: true });

  /** Price chart frame: <section class="chart-frame ..."> that contains the "Price" <h2> */
  readonly priceChart = this.main
    .locator('section.chart-frame')
    .filter({ has: this.page.getByRole('heading', { name: 'Price', exact: true }) });

  /** Chart head title: <h2>Price</h2> inside the price chart */
  readonly priceChartTitle = this.priceChart.getByRole('heading', { name: 'Price', exact: true, level: 2 });

  /** Segmented range controls: <div class="segmented chart-controls" role="group" aria-label="Range"> */
  readonly priceRangeControls = this.priceChart.getByRole('group', { name: 'Range' });

  /**
   * Expected aria-label of the price chart SVG, e.g. "23 candles from $63,032.00 to $62,709.00".
   * The candle count changes with the range (24h / 7d / 30d / All) and time of day, so any number is accepted.
   */
  static readonly CHART_LABEL = /^\d+ candles? from \$[\d,.]+ to \$[\d,.]+$/;

  /** The chart drawing: <svg class="msp-svg" role="img" aria-label="23 candles from $63,032.00 to $62,709.00"> */
  readonly priceChartSvg = this.priceChart.locator('svg.msp-svg');

  /** The price line drawn inside the SVG: <path d="M81.9,50.8L115.6,52.9..."> */
  readonly priceChartLine = this.priceChartSvg.locator('path[d]');

  // ---- Key stats panel: <div class="detail-stats"><div class="stat"><span class="stat-label">…</span><span class="stat-value">…</span></div>…</div>
  readonly statsPanel = this.main.locator('.detail-stats');
  readonly statLabels = this.statsPanel.locator('.stat > .stat-label');

  /** One stat box in the panel, matched by its exact label */
  statBox(label: string): Locator {
    return this.statsPanel.locator('.stat').filter({ has: this.page.locator('.stat-label').getByText(label, { exact: true }) });
  }

  /** The value next to a stat label, e.g. statValue('Mark') -> "$71,517.00" */
  statValue(label: string): Locator {
    return this.statBox(label).locator('.stat-value');
  }

  /** A titled section: <section class="event-section"> whose <h2> is `title` (e.g. "Contract", "Funding") */
  section(title: string): Locator {
    return this.main
      .locator('section.event-section')
      .filter({ has: this.page.getByRole('heading', { name: title, exact: true, level: 2 }) });
  }

  // ---- Contract section: <dl class="perp-terms"><div><dt>Status</dt><dd>active</dd></div>...</dl>
  readonly contractSection = this.section('Contract');
  readonly contractTitle = this.contractSection.getByRole('heading', { name: 'Contract', exact: true, level: 2 });
  readonly contractLabels = this.contractSection.locator('dl.perp-terms dt');

  /** Value (<dd>) next to a contract label (<dt>), e.g. contractValue('Status') -> "active" */
  contractValue(label: string): Locator {
    return this.contractSection
      .locator('dl.perp-terms > div')
      .filter({ has: this.page.locator('dt').getByText(label, { exact: true }) })
      .locator('dd');
  }

  // ---- Funding section: subtitle + table of When / Rate / Mark
  readonly fundingSection = this.section('Funding');
  readonly fundingTitle = this.fundingSection.getByRole('heading', { name: 'Funding', exact: true, level: 2 });
  readonly fundingSubtitle = this.fundingSection.locator('.section-sub');
  readonly fundingTable = this.fundingSection.getByRole('table');
  readonly fundingColumnHeaders = this.fundingTable.getByRole('columnheader');
  readonly fundingRows = this.fundingTable.locator('tbody tr');

  /** Chart type toggle: <div class="segmented" role="group" aria-label="Chart type"> Candles / Line */
  readonly chartTypeControls = this.priceChart.getByRole('group', { name: 'Chart type' });

  /** One chart type button (Candles / Line) */
  chartTypeButton(type: 'Candles' | 'Line'): Locator {
    return this.chartTypeControls.getByRole('button', { name: type, exact: true });
  }

  /** Overlay checkboxes: <label class="chart-check"><input type="checkbox">VWAP</label> */
  readonly vwapCheckbox = this.priceChart.getByRole('checkbox', { name: 'VWAP', exact: true });
  readonly rsiCheckbox = this.priceChart.getByRole('checkbox', { name: 'RSI', exact: true });

  /** One range button (24h / 7d / 30d / All) inside the price chart's Range controls */
  priceRangeButton(range: '24h' | '7d' | '30d' | 'All'): Locator {
    return this.priceRangeControls.getByRole('button', { name: range, exact: true });
  }

  async openPerp(venueId: number, ticker: string) {
    await this.open(`/perp/${venueId}:${ticker}`);
  }

  rangeButton(range: '24h' | '7d' | '30d' | 'All'): Locator {
    return this.main.getByRole('button', { name: range, exact: true });
  }

  breadcrumbAssetClass(assetClass: string): Locator {
    return this.page.getByRole('link', { name: assetClass, exact: true });
  }

  addToSlip(symbol: string, side: 'Up' | 'Down'): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^Add ${symbol} ${side} at .* to the slip$`) });
  }

  stat(label: string): Locator {
    return this.main.getByText(label, { exact: true }).first();
  }
}
