import { Locator } from '@playwright/test';
import { BasePage } from './BasePage';

export class FollowingPage extends BasePage {
  readonly statusOpen = this.main.getByText('Open', { exact: true }).first();
  readonly statusClosed = this.main.getByText('Closed', { exact: true }).first();
  readonly refresh = this.main.getByText('Refresh', { exact: true }).first();
  readonly customize = this.main.getByText('Customize', { exact: true }).first();

  async openPage() {
    await this.open('/following');
  }
}

export class DashboardsPage extends BasePage {
  readonly newDashboardBtn = this.page.getByRole('button', { name: 'New dashboard' });
  readonly hideListBtn = this.page.getByRole('button', { name: 'Hide the dashboard list' });
  readonly customDashboardsLabel = this.main.getByText('Custom Dashboards');

  async openPage() {
    await this.open('/dashboards');
  }

  /** Dashboard entries are identified by their sibling "Delete <name>" control. */
  deleteButtons(): Locator {
    return this.page.getByRole('button', { name: /^Delete / });
  }

  async dashboardNames(): Promise<string[]> {
    const labels = await this.deleteButtons().evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    return labels.map((l) => l.replace(/^Delete /, ''));
  }
}

export class AlertsPage extends BasePage {
  async openPage() {
    await this.open('/alerts');
  }
  fieldLabel(label: 'STATE' | 'FREQUENCY' | 'NEXT CHECK' | 'STATUS'): Locator {
    return this.main.getByText(label, { exact: true });
  }
}

export class NotificationsPage extends BasePage {
  readonly dataAlertsTab = this.main.getByText('Data Alerts', { exact: true }).first();
  readonly markAllRead = this.main.getByText('Mark all as read', { exact: true });
  readonly select = this.main.getByText('Select', { exact: true }).first();

  async openPage() {
    await this.open('/notifications');
  }
}

export type SearchCategory = 'Commodities' | 'Perps' | 'Climate' | 'Economics' | 'Crypto' | 'Finance' | 'Sports';

export class SearchResultsPage extends BasePage {
  readonly includeEnded = this.main.getByText('Include ended');

  async openFor(q: string) {
    await this.open(`/search?q=${encodeURIComponent(q)}`);
  }

  resultsHeading(q: string): Locator {
    return this.main.getByRole('heading', { name: `Results for “${q}”` });
  }

  /** a results group heading: <h2><button aria-expanded>▸ Perps <span class="following-section-count">0</span></button></h2> */
  categorySection(name: SearchCategory): Locator {
    return this.main.getByRole('heading', { name: new RegExp(name) });
  }

  /** the number of results in a group, from its count badge ("Perps 0" -> 0) */
  async resultCount(name: SearchCategory): Promise<number> {
    const badge = this.categorySection(name).locator('.following-section-count');
    return Number((await badge.innerText()).trim());
  }

  /** expands a results group (they start collapsed) and returns the group's container */
  async expandResults(name: SearchCategory): Promise<Locator> {
    const toggle = this.categorySection(name).getByRole('button');
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    return this.categorySection(name).locator('xpath=ancestor::section[1] | following-sibling::*[1]').first();
  }
}
