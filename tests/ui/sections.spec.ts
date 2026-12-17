import { test, expect } from '../../src/fixtures/test';

test.describe('UI | Following', () => {
  test('UI-FOL-01 Following page shows status filters and metric toggles @smoke', async ({ followingPage }) => {
    await followingPage.openPage();
    await expect(followingPage.heading('Following')).toBeVisible();
    await expect(followingPage.statusOpen).toBeVisible();
    await expect(followingPage.statusClosed).toBeVisible();
    await expect(followingPage.main.getByText('Top Volume (24hr)')).toBeVisible();
  });

  test('UI-FOL-02 switching to Closed and back keeps the page usable', async ({ followingPage }) => {
    await followingPage.openPage();
    await followingPage.statusClosed.click();
    await followingPage.statusOpen.click();
    await expect(followingPage.heading('Following')).toBeVisible();
  });
});

test.describe('UI | Dashboards', () => {
  test('UI-DSH-01 dashboard list and "New dashboard" control @smoke', async ({ dashboardsPage }) => {
    await dashboardsPage.openPage();
    await expect(dashboardsPage.heading('Dashboards')).toBeVisible();
    await expect(dashboardsPage.newDashboardBtn).toBeVisible();
    await expect(dashboardsPage.customDashboardsLabel).toBeVisible();
  });

  test('UI-DSH-02 selecting a dashboard shows its title', async ({ dashboardsPage }) => {
    await dashboardsPage.openPage();
    const names = await dashboardsPage.dashboardNames();
    test.skip(names.length === 0, 'Test user has no dashboards');
    await dashboardsPage.main.getByText(names[0], { exact: true }).first().click();
    await expect(dashboardsPage.main.getByText(names[0], { exact: true }).nth(0)).toBeVisible();
  });

  test('UI-DSH-03 dashboard list can be hidden', async ({ dashboardsPage }) => {
    await dashboardsPage.openPage();
    await dashboardsPage.hideListBtn.click();
    await expect(dashboardsPage.customDashboardsLabel).toBeHidden();
  });
});

test.describe('UI | Alerts', () => {
  test('UI-ALR-01 alerts page renders alert cards with their fields @smoke', async ({ alertsPage }) => {
    await alertsPage.openPage();
    await expect(alertsPage.heading('Alerts')).toBeVisible();
    const count = await alertsPage.fieldLabel('STATUS').count();
    test.skip(count === 0, 'Test user has no alerts');
    for (const f of ['STATE', 'FREQUENCY', 'NEXT CHECK', 'STATUS'] as const) {
      await expect(alertsPage.fieldLabel(f).first()).toBeVisible();
    }
  });
});

test.describe('UI | Notifications', () => {
  test('UI-NTF-01 notifications page renders the Data Alerts feed @smoke', async ({ notificationsPage }) => {
    await notificationsPage.openPage();
    await expect(notificationsPage.heading('Notifications')).toBeVisible();
    await expect(notificationsPage.dataAlertsTab).toBeVisible();
    await expect(notificationsPage.markAllRead).toBeVisible();
  });

  test('UI-NTF-02 bell icon opens notifications', async ({ page, notificationsPage }) => {
    await notificationsPage.open('/');
    await notificationsPage.notificationsBell.click();
    await expect(page.getByText(/Data Alert|No notifications|Mark all as read/).first()).toBeVisible();
  });
});
