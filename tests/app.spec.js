const { test, expect } = require('@playwright/test');
const {
  seedConfig,
  seedAuth,
  seedActiveJob,
  mockHaloAPI,
} = require('./helpers');

// ─────────────────────────────────────────────────────────────────────────────
// First run — config screen
// ─────────────────────────────────────────────────────────────────────────────
test.describe('First run', () => {
  test('shows config screen when no config is stored', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#screen-config')).toBeVisible();
    await expect(page.locator('#screen-auth')).toBeHidden();
    await expect(page.locator('#screen-app')).toBeHidden();
  });

  test('saving config starts the OAuth PKCE flow', async ({ page }) => {
    await page.goto('/');
    await page.fill('#cfg-auth', 'https://auth.test');
    await page.fill('#cfg-api', 'https://api.test');
    await page.fill('#cfg-client-id', 'test-client-id');

    const [req] = await Promise.all([
      page.waitForRequest(r => r.url().includes('auth.test')),
      page.click('#btn-save-config'),
    ]);
    expect(req.url()).toContain('client_id=test-client-id');
    expect(req.url()).toContain('code_challenge_method=S256');
  });

  test('saved config persists across page loads', async ({ page }) => {
    // Let the auth redirect succeed (returns a static page) so we can navigate back
    await page.route('https://auth.test/**', route =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>ok</body></html>' })
    );
    await page.goto('/');
    await page.fill('#cfg-auth', 'https://auth.test');
    await page.fill('#cfg-api', 'https://api.test');
    await page.fill('#cfg-client-id', 'test-client-id');
    await page.click('#btn-save-config');

    // Navigate back to the app — if config persisted, it skips the config screen
    await page.goto('/');
    await expect(page.locator('#screen-auth')).toBeVisible();
    await expect(page.locator('#screen-config')).toBeHidden();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Auth screen
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Auth screen', () => {
  test.beforeEach(async ({ page }) => {
    await seedConfig(page);
  });

  test('shows auth screen when config is present but no token', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#screen-auth')).toBeVisible();
    await expect(page.locator('#screen-config')).toBeHidden();
    await expect(page.locator('#screen-app')).toBeHidden();
  });

  test('sign in button initiates PKCE redirect', async ({ page }) => {
    await page.goto('/');
    const [request] = await Promise.all([
      page.waitForRequest(req => req.url().includes('auth.test')),
      page.click('#btn-sign-in'),
    ]);
    expect(request.url()).toContain('response_type=code');
    expect(request.url()).toContain('code_challenge_method=S256');
    expect(request.url()).toContain('test-client-id');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Ticket list
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Ticket list', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
  });

  test('loads and displays tickets assigned to the current agent', async ({ page }) => {
    await page.goto('/');
    // MOCK_TICKETS has 2 tickets for agent 37 and 1 for agent 99; 'mine' filter shows 2
    await expect(page.locator('.ticket-card')).toHaveCount(2);
    await expect(page.locator('.ticket-card').first()).toContainText('Server down at client site');
  });

  test('shows all tickets when filter is "all"', async ({ page }) => {
    await page.addInitScript(() => {
      const cfg = JSON.parse(localStorage.getItem('fo_config') || '{}');
      cfg.ticketFilter = 'all';
      localStorage.setItem('fo_config', JSON.stringify(cfg));
    });
    await page.goto('/');
    await expect(page.locator('.ticket-card')).toHaveCount(3);
  });

  test('shows empty state when no tickets match', async ({ page }) => {
    await mockHaloAPI(page, { tickets: [] });
    await page.goto('/');
    await expect(page.locator('#ticket-list')).toContainText('No tickets');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Ticket detail
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Ticket detail', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
    await page.goto('/');
  });

  test('opens ticket detail overlay when a ticket is tapped', async ({ page }) => {
    await page.locator('.ticket-card').first().click();
    await expect(page.locator('#ticket-detail')).toBeVisible();
    await expect(page.locator('#detail-tid')).toContainText('#101');
    await expect(page.locator('#detail-summary')).toContainText('Server down at client site');
  });

  test('shows job action buttons in detail', async ({ page }) => {
    await page.locator('.ticket-card').first().click();
    await expect(page.locator('#job-actions-container')).toBeVisible();
  });

  test('shows manual time entry form', async ({ page }) => {
    await page.locator('.ticket-card').first().click();
    await expect(page.locator('#te-start')).toBeVisible();
    await expect(page.locator('#te-end')).toBeVisible();
    await expect(page.locator('#btn-post-time')).toBeVisible();
  });

  test('closes detail overlay when back is pressed', async ({ page }) => {
    await page.locator('.ticket-card').first().click();
    await expect(page.locator('#ticket-detail')).toBeVisible();
    await page.locator('#btn-back').click();
    await expect(page.locator('#ticket-detail')).toBeHidden();
    await expect(page.locator('.bottom-nav')).toBeVisible();
  });

  async function leaveWhileLoading(page) {
    // Observe completion of the real render. Fulfilling a route alone doesn't
    // guarantee that the page has consumed the response and run its handlers.
    await page.evaluate(() => {
      const render = window.renderDetailBody;
      window.renderDetailBody = ticket => {
        window.renderDetailBody = render;
        window.firstRender = render(ticket);
        return window.firstRender;
      };
    });
    let delayed;
    await page.route('https://api.test/Client/10', route => { delayed = route; }, { times: 1 });
    await page.locator('.ticket-card[data-ticket-id="101"]').click();
    await expect.poll(() => !!delayed).toBe(true);
    await page.click('#btn-back');
    return async () => {
      await delayed.fulfill({ json: { id: 10, name: 'Old client response' } });
      await page.evaluate(() => window.firstRender);
    };
  }

  test('late details cannot replace the next ticket or redirect its time entry', async ({ page }) => {
    const finishFirst = await leaveWhileLoading(page);
    await page.route('https://api.test/Client/11', route =>
      route.fulfill({ json: { id: 11, name: 'Second client' } })
    );
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    await expect(page.locator('#detail-body')).toContainText('Second client');
    await finishFirst();

    await expect(page.locator('#detail-tid')).toHaveText('#102');
    expect.soft(await page.locator('#detail-body').innerText()).toContain('Second client');
    await page.fill('#te-start', '10:00');
    await page.fill('#te-end', '10:30');
    const action = page.waitForRequest('https://api.test/Actions');
    await page.click('#btn-post-time');
    expect((await action).postDataJSON()[0]).toMatchObject({ ticket_id: 102, timetaken: 30 });
  });

  test('Back discards a late render while details are closed', async ({ page }) => {
    const finishFirst = await leaveWhileLoading(page);
    await finishFirst();
    await expect(page.locator('#ticket-detail')).toBeHidden();
    await expect(page.locator('#btn-post-time')).toHaveCount(0);
  });

  test('reopening the same ticket protects the new draft from the first load', async ({ page }) => {
    const finishFirst = await leaveWhileLoading(page);
    await page.locator('.ticket-card[data-ticket-id="101"]').click();
    await page.fill('#te-note', 'New draft');
    await finishFirst();
    await expect(page.locator('#te-note')).toHaveValue('New draft');
    await page.click('#btn-back');
    await page.locator('.ticket-card[data-ticket-id="101"]').click();
    await expect(page.locator('#detail-body')).toContainText('Acme Corp');
  });
});

test.describe('Field notes', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
  });

  test('a first note starts its own job and subsequent notes stay with it', async ({ page }) => {
    await page.goto('/');
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    for (const note of ['First visit', 'Work complete']) {
      await page.fill('#field-note-text', note);
      await page.click('#btn-log-note');
      await expect(page.locator('#field-note-text')).toHaveValue('');
      await expect(page.locator('#detail-activity-log')).toContainText(note);
    }
    const job = await page.evaluate(() => JSON.parse(localStorage.fo_job));
    expect(job.ticketId).toBe(102);
    expect(job.log.slice(-2).map(entry => entry.text)).toEqual(['First visit', 'Work complete']);
    const today = await page.evaluate(() => JSON.parse(localStorage.fo_today));
    expect(today.map(entry => [entry.ticketId, entry.text])).toEqual([[102, 'First visit'], [102, 'Work complete']]);
    await page.click('#btn-back');
    await expect(page.locator('#job-banner')).toBeVisible();
    await expect(page.locator('#banner-id')).toHaveText('#102');
  });

  test('a conflicting note stays out of the active job, Today and Finish & Log', async ({ page }) => {
    await seedActiveJob(page, 101);
    await page.goto('/');
    await page.locator('.ticket-card[data-ticket-id="101"]').click();
    await page.fill('#field-note-text', 'Existing work');
    await page.click('#btn-log-note');
    const logs = () => page.evaluate(() => [localStorage.fo_job, localStorage.fo_today]);
    const before = await logs();
    await page.click('#btn-back');
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    await page.fill('#field-note-text', 'Draft for 102');
    await page.click('#btn-log-note');

    expect.soft(await logs()).toEqual(before);
    expect.soft(await page.inputValue('#field-note-text')).toBe('Draft for 102');
    expect.soft(await page.locator('#detail-activity-log').innerText()).toContain('No activity yet');
    await expect.soft(page.locator('.toast-warning')).toContainText(/finish.*#101/i);
    await page.click('#btn-back');
    await page.click('#banner-btn');
    expect.soft(await page.inputValue('#finish-note')).toBe('Existing work');
    const action = page.waitForRequest('https://api.test/Actions');
    await page.click('#btn-post-finish');
    expect((await action).postDataJSON()[0]).toMatchObject({ ticket_id: 101, note: 'Existing work' });
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    await expect(page.locator('#field-note-text')).toHaveValue('Draft for 102');
    await page.click('#btn-log-note');
    await expect(page.locator('#detail-activity-log')).toContainText('Draft for 102');
    await page.click('#btn-back');
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    await expect(page.locator('#field-note-text')).toHaveValue('');
  });

  test('finishing a job after leaving the sheet preserves the next ticket’s forms', async ({ page }) => {
    await seedActiveJob(page, 101);
    let delayed;
    await page.route('https://api.test/Actions', route => { delayed = route; });
    await page.goto('/');
    await page.click('#banner-btn');
    await page.click('#btn-post-finish');
    await expect.poll(() => !!delayed).toBe(true);
    await page.click('#btn-cancel-sheet');
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    await page.fill('#te-note', 'Time draft');
    await page.fill('#field-note-text', 'Field draft');
    await delayed.fulfill({ json: [{ id: 999 }] });
    await expect(page.locator('#job-banner')).toBeHidden();
    await expect(page.locator('#te-note')).toHaveValue('Time draft');
    await expect(page.locator('#field-note-text')).toHaveValue('Field draft');
  });

  test('a dismissed finish cannot be submitted twice and can be retried after failure', async ({ page }) => {
    await seedActiveJob(page, 101);
    let pending;
    await page.route('https://api.test/Actions', route => { pending = route; }, { times: 1 });
    await page.goto('/');
    await page.click('#banner-btn');
    await page.click('#btn-post-finish');
    await expect.poll(() => !!pending).toBe(true);
    await page.click('#btn-cancel-sheet');
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    await page.click('#banner-btn');
    await expect(page.locator('#btn-post-finish')).toBeHidden();
    await expect(page.locator('.toast-info')).toContainText(/posting.*#101/i);
    await pending.fulfill({ status: 400, body: 'Rejected' });
    await expect(page.locator('.toast-error')).toContainText(/failed/i);
    await page.click('#banner-btn');
    await page.click('#btn-post-finish');
    await expect(page.locator('#job-banner')).toBeHidden();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Job flow — state machine
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Job flow', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
    await page.goto('/');
    await page.locator('.ticket-card').first().click();
  });

  test('Start Travel transitions to traveling phase and shows banner', async ({ page }) => {
    await page.locator('[data-action="startTravel"]').first().click();
    await expect(page.locator('#job-banner')).toBeVisible();
    // In traveling phase the banner button label changes to "Stop Travel"
    await expect(page.locator('#banner-btn')).toContainText(/stop travel/i);
  });

  test('Stop Travel transitions to arrived phase', async ({ page }) => {
    await page.locator('[data-action="startTravel"]').first().click();
    await page.locator('#job-actions-container [data-action="stopTravel"]').click();
    await expect(page.locator('#job-actions-container')).toContainText(/check in/i);
  });

  test('Check In transitions to onsite phase', async ({ page }) => {
    await page.locator('[data-action="startTravel"]').first().click();
    await page.locator('#job-actions-container [data-action="stopTravel"]').click();
    await page.locator('#job-actions-container [data-action="checkIn"]').click();
    // In onsite phase the banner button changes to "Check Out"
    await expect(page.locator('#banner-btn')).toContainText(/check out/i);
  });

  test('Check Out shows Finish & Log and posting resets the job controls', async ({ page }) => {
    await page.locator('[data-action="startTravel"]').first().click();
    await page.locator('#job-actions-container [data-action="stopTravel"]').click();
    await page.locator('#job-actions-container [data-action="checkIn"]').click();
    await page.locator('#job-actions-container [data-action="checkOut"]').click();
    await page.locator('#job-actions-container [data-action="finishLog"]').click();
    await page.click('#btn-post-finish');
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    await expect(page.locator('#job-actions-container [data-action="startTravel"]')).toBeVisible();
    await expect(page.locator('#detail-activity-log')).toContainText('No activity yet');
  });

  test('job events appear in the activity log', async ({ page }) => {
    await page.locator('[data-action="startTravel"]').first().click();
    await expect(page.locator('#detail-activity-log')).toContainText(/travel started/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Time entry
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Time entry', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
    await page.goto('/');
    await page.locator('.ticket-card').first().click();
  });

  test('shows validation toast when times are missing', async ({ page }) => {
    await page.click('#btn-post-time');
    await expect(page.locator('.toast')).toContainText(/start and end/i);
  });

  test('shows validation toast when end is before start', async ({ page }) => {
    await page.fill('#te-start', '14:00');
    await page.fill('#te-end', '13:00');
    await page.click('#btn-post-time');
    await expect(page.locator('.toast')).toContainText(/end time must be after/i);
  });

  test('posts time entry and shows success toast', async ({ page }) => {
    let postedBody = null;
    await page.route(/https:\/\/api\.test\//, async route => {
      if (new URL(route.request().url()).pathname === '/Actions' && route.request().method() === 'POST') {
        postedBody = JSON.parse(route.request().postData());
        return route.fulfill({ status: 200, json: [{ id: 999 }] });
      }
      return route.continue();
    });

    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '10:30');
    await page.fill('#te-note', 'Replaced failed hard drive');
    await page.click('#btn-post-time');

    await expect(page.locator('.toast')).toContainText(/posted/i);
    expect(postedBody).toBeTruthy();
    expect(postedBody[0].ticket_id).toBe(101);
    expect(postedBody[0].timetaken).toBe(90);
    expect(postedBody[0].note).toBe('Replaced failed hard drive');
    expect(postedBody[0].actiontype_id).toBe(2);
  });

  test('clears time fields after successful post', async ({ page }) => {
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '10:00');
    await page.click('#btn-post-time');
    await expect(page.locator('.toast')).toContainText(/posted/i);
    await expect(page.locator('#te-start')).toHaveValue('');
    await expect(page.locator('#te-end')).toHaveValue('');
  });

  test('a delayed post cannot clear the next ticket’s time form', async ({ page }) => {
    let delayed;
    await page.route('https://api.test/Actions', route => { delayed = route; });
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '10:00');
    await page.click('#btn-post-time');
    await expect.poll(() => !!delayed).toBe(true);
    await page.click('#btn-back');
    await page.locator('.ticket-card[data-ticket-id="102"]').click();
    await page.fill('#te-start', '11:00');
    await page.fill('#te-end', '12:00');
    await page.fill('#te-note', 'New work');
    await delayed.fulfill({ json: [{ id: 999 }] });
    await expect(page.locator('.toast-success')).toContainText(/posted/i);
    await expect(page.locator('#te-start')).toHaveValue('11:00');
    await expect(page.locator('#te-end')).toHaveValue('12:00');
    await expect(page.locator('#te-note')).toHaveValue('New work');
  });

  for (const stage of ['denial', 'discovery']) {
    test(`late ${stage} cannot change another ticket’s action type or tab`, async ({ page }) => {
      let pending;
      let discoveries = 0;
      const denial = { status: 403, body: 'You do not have access' };
      const permitted = { json: [{ id: 88, name: 'Only for 101' }] };
      await page.route('https://api.test/Actions', route => {
        if (stage === 'denial') pending = route;
        else return route.fulfill(denial);
      });
      await page.route('https://api.test/Ticket/101/ActionTypes', route => {
        discoveries++;
        if (stage === 'discovery') pending = route;
        else return route.fulfill(permitted);
      });
      await page.fill('#te-start', '09:00');
      await page.fill('#te-end', '10:00');
      const originalButton = await page.locator('#btn-post-time').elementHandle();
      await originalButton.click();
      await expect.poll(() => !!pending).toBe(true);
      await page.click('#btn-back');
      await page.locator('.ticket-card[data-ticket-id="102"]').click();
      await page.fill('#te-note', 'For 102');
      await pending.fulfill(stage === 'denial' ? denial : permitted);
      // Wait for the original handler's finally block, even after the form was replaced.
      await expect.poll(() => originalButton.evaluate(btn => btn.disabled)).toBe(false);
      expect(await page.evaluate(() => JSON.parse(localStorage.fo_config).actionTypeId)).toBe(2);
      expect(discoveries).toBe(stage === 'denial' ? 0 : 1);
      await page.click('#btn-back');
      await expect(page.locator('#tab-dashboard')).toBeVisible();
    });
  }

  test('an access denial still discovers action types for the current ticket', async ({ page }) => {
    await page.route('https://api.test/Actions', route =>
      route.fulfill({ status: 403, body: 'You do not have access' })
    );
    await page.route('https://api.test/Ticket/101/ActionTypes', route =>
      route.fulfill({ json: [{ id: 88, name: 'Only for 101' }] })
    );
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '10:00');
    await page.click('#btn-post-time');
    await expect(page.locator('.toast-info')).toContainText('selected 88');
    await page.click('#btn-back');
    await expect(page.locator('#tab-settings')).toBeVisible();
    await expect(page.locator('#set-action-type')).toHaveValue('88');
  });

  test('autofill populates times from a completed job', async ({ page }) => {
    // seedActiveJob adds fo_job to localStorage on top of what beforeEach seeded
    await seedActiveJob(page);
    await page.reload();
    await page.locator('.ticket-card').first().click();
    await page.click('#btn-autofill');
    const start = await page.inputValue('#te-start');
    const end = await page.inputValue('#te-end');
    expect(start).toBeTruthy();
    expect(end).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Settings
// ─────────────────────────────────────────────────────────────────────────────
test.describe('Settings', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
    await page.goto('/');
  });

  test('settings tab is accessible from nav', async ({ page }) => {
    await page.locator('.nav-btn[data-tab="settings"]').click();
    await expect(page.locator('#tab-settings')).toBeVisible();
  });

  test('persists agent ID change to localStorage', async ({ page }) => {
    await page.locator('.nav-btn[data-tab="settings"]').click();
    await page.fill('#set-agent-id', '42');
    await page.click('#btn-save-settings');
    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('fo_config'))
    );
    // agentId is stored as a number (parseInt'd by collectConfigForm)
    expect(stored.agentId).toBe(42);
  });

  test('sign out clears auth and returns to auth screen', async ({ page }) => {
    await page.locator('.nav-btn[data-tab="settings"]').click();
    // sign out button shows a confirm() dialog — accept it
    page.once('dialog', dialog => dialog.accept());
    await page.click('#btn-sign-out');
    await expect(page.locator('#screen-auth')).toBeVisible();
    const auth = await page.evaluate(() => sessionStorage.getItem('fo_auth'));
    expect(auth).toBeNull();
  });
});
