import { test as base, expect } from '@playwright/test';
import { ApiClient } from '../api/ApiClient';
import { getAccessToken } from '../utils/auth';
import { BrowsePage } from '../pages/BrowsePage';
import { PerpDetailPage } from '../pages/PerpDetailPage';
import { AlertsPage, DashboardsPage, FollowingPage, NotificationsPage, SearchResultsPage } from '../pages/SectionPages';

type Fixtures = {
  api: ApiClient;
  anonApi: ApiClient;
  browsePage: BrowsePage;
  perpPage: PerpDetailPage;
  followingPage: FollowingPage;
  dashboardsPage: DashboardsPage;
  alertsPage: AlertsPage;
  notificationsPage: NotificationsPage;
  searchPage: SearchResultsPage;
  consoleErrors: string[];
};

export const test = base.extend<Fixtures>({
  api: async ({}, use) => {
    const client = await ApiClient.create(getAccessToken());
    await use(client);
    await client.dispose();
  },
  anonApi: async ({}, use) => {
    const client = await ApiClient.create();
    await use(client);
    await client.dispose();
  },
  browsePage: async ({ page }, use) => use(new BrowsePage(page)),
  perpPage: async ({ page }, use) => use(new PerpDetailPage(page)),
  followingPage: async ({ page }, use) => use(new FollowingPage(page)),
  dashboardsPage: async ({ page }, use) => use(new DashboardsPage(page)),
  alertsPage: async ({ page }, use) => use(new AlertsPage(page)),
  notificationsPage: async ({ page }, use) => use(new NotificationsPage(page)),
  searchPage: async ({ page }, use) => use(new SearchResultsPage(page)),
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
    await use(errors);
  },
});

export { expect };
