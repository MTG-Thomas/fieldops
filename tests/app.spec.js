const { test, expect } = require('@playwright/test');
const {
  MOCK_JOB,
  MOCK_RECEIPTS,
  MOCK_TODAY,
  MOCK_TICKETS,
  seedConfig,
  seedAuth,
  seedActiveJob,
  mockHaloAPI,
} = require('./helpers');

function capturePosts(page) {
  const posts = [];
  page.on('request', request => {
    if (request.url() === 'https://api.test/Actions' && request.method() === 'POST') {
      posts.push(request.postDataJSON());
    }
  });
  return posts;
}

// The page mocks below handle Halo and OAuth. Keep external resources off the network.
test.beforeEach(async ({ context }) => {
  await context.route('https://**/*', route => route.abort());
  await context.route('https://auth.test/**', route => route.fulfill({ status: 204 }));
  await context.route('https://fonts.googleapis.com/**', route =>
    route.fulfill({ contentType: 'text/css', body: '' }));
});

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
    const job = await page.evaluate(key => JSON.parse(localStorage[key]), MOCK_JOB);
    expect(job.ticketId).toBe(102);
    expect(job.log.slice(-2).map(entry => entry.text)).toEqual(['First visit', 'Work complete']);
    const today = await page.evaluate(key => JSON.parse(localStorage[key]), MOCK_TODAY);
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
    const logs = () => page.evaluate(keys => keys.map(key => localStorage[key]), [MOCK_JOB, MOCK_TODAY]);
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
    const posts = capturePosts(page);
    const summary = 'Replaced cable\nVerified uplink';
    let pending;
    await page.route('https://api.test/Actions', route => { pending = route; }, { times: 1 });
    await page.goto('/');
    await page.click('#banner-btn');
    await page.fill('#finish-note', summary);
    await page.click('#btn-post-finish');
    await expect.poll(() => !!pending).toBe(true);
    await page.click('#btn-cancel-sheet');
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    await page.click('#banner-btn');
    await expect(page.locator('#btn-post-finish')).toBeHidden();
    await expect(page.locator('.toast-info')).toContainText(/posting.*#101/i);
    await page.click('.ticket-card[data-ticket-id="102"]');
    await page.fill('#field-note-text', 'Ticket 102 draft');
    await pending.fulfill({ status: 400, body: 'Rejected' });
    await expect(page.locator('.toast-error')).toContainText(/failed/i);
    await expect(page.locator('#field-note-text')).toHaveValue('Ticket 102 draft');
    await page.click('#btn-back');
    await page.click('#banner-btn');
    await expect(page.locator('#finish-note')).toBeEditable();
    expect.soft(await page.inputValue('#finish-note')).toBe(summary);
    expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, note: summary })]]);
    await page.click('#btn-post-finish');
    await expect(page.locator('#job-banner')).toBeHidden();
    expect(posts).toEqual([posts[0], posts[0]]);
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
      return route.fallback();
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

  test('denied time without a usable action type opens diagnostics and keeps the form', async ({ page }) => {
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '09:30');
    await page.fill('#te-note', 'Keep for retry');
    let posts = 0;
    await page.route('https://api.test/**', route => {
      if (route.request().method() === 'POST') {
        posts++;
        return route.fulfill({ status: 403, body: 'You do not have access' });
      }
      if (route.request().url().endsWith('/Ticket/101/ActionTypes')) {
        return route.fulfill({ json: { count: 0 } });
      }
      return route.fulfill({ status: 404, body: 'Unavailable' });
    });
    await page.click('#btn-post-time');
    const sheet = page.locator('#bottom-sheet');
    await expect(sheet).toContainText('Action Type Discovery Diagnostics');
    await expect(sheet).toContainText('/Ticket/101/ActionTypes');
    await expect(sheet).toContainText('"count": 0');
    await expect(sheet).toContainText('Unavailable');
    await page.click('#btn-close-diagnostics');
    await expect(sheet).toBeHidden();
    await expect(page.locator('#btn-post-time')).toBeEnabled();
    await expect(page.locator('#te-note')).toHaveValue('Keep for retry');
    await expect(page.locator('#te-start')).toHaveValue('09:00');
    expect(posts).toBe(1);
    await page.click('#btn-back');
    await expect(page.locator('#tab-settings')).toBeVisible();
    await expect(page.locator('#set-action-type')).toHaveValue('2');
  });

  test('a manual posting failure allows an explicit retry without action type discovery', async ({ page }) => {
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '09:30');
    await page.fill('#te-note', 'Original entry');
    const requests = [];
    await page.route('https://api.test/**', route => {
      requests.push([route.request().method(), new URL(route.request().url()).pathname]);
      if (requests.length === 1) return route.fulfill({ status: 500, body: 'Rejected' });
      return route.fallback();
    });
    await page.click('#btn-post-time');
    await expect(page.locator('.toast-error')).toContainText('Rejected');
    await expect(page.locator('#te-note')).toHaveValue('Original entry');
    await expect(page.locator('#btn-post-time')).toBeEnabled();
    expect(requests).toEqual([['POST', '/Actions']]);
    await page.press('#btn-post-time', 'Enter');
    await expect(page.locator('.toast-success')).toContainText('#101');
    expect(requests).toEqual([['POST', '/Actions'], ['POST', '/Actions']]);
  });

  test('autofill populates times from a completed job', async ({ page }) => {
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

test.describe('Saved work and acknowledgments', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await mockHaloAPI(page);
  });

  async function openSession(context, identity) {
    const tab = await context.newPage();
    await seedAuth(tab, identity);
    await mockHaloAPI(tab);
    await tab.goto('/');
    await expect(tab.locator('.ticket-card').first()).toBeVisible();
    return tab;
  }

  async function checkOut(page, id = 101) {
    await page.click(`.ticket-card[data-ticket-id="${id}"]`);
    await page.click('#job-actions-container [data-action="checkIn"]');
    await page.click('#job-actions-container [data-action="checkOut"]');
    await page.click('#btn-back');
  }

  async function holdFinish(page) {
    let pending;
    await page.route('https://api.test/Actions', route => { pending = route; }, { times: 1 });
    await page.click('#banner-btn');
    await page.click('#btn-post-finish');
    await expect.poll(() => !!pending).toBe(true);
    return pending;
  }

  async function attachPhoto(page, name) {
    await page.setInputFiles('#photo-input', {
      name, mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    });
    await expect(page.getByAltText(name)).toBeVisible();
  }

  for (const [flow, failures] of [
    ['manual', ['setItem']], ['finish', ['setItem']], ['finish', ['removeItem']],
    ['finish', ['removeItem', 'setItem']],
  ]) {
    test(`${flow} stays posted despite storage failure in ${failures.join(' and ')}`, async ({ page }) => {
      const posts = capturePosts(page);
      await page.goto('/');
      const manual = flow === 'manual';
      if (manual) {
        await page.click('.ticket-card[data-ticket-id="101"]');
        await page.fill('#te-start', '09:00');
        await page.fill('#te-end', '10:00');
        await page.fill('#te-note', 'Rack 101');
      } else {
        await checkOut(page);
        await page.click('#banner-btn');
        await page.fill('#finish-note', 'Rack 101');
      }
      await page.evaluate(operations => {
        for (const operation of operations) {
          const original = Storage.prototype[operation];
          Storage.prototype[operation] = function (...args) {
            if (this === localStorage) throw new DOMException('Unavailable', 'SecurityError');
            return original.apply(this, args);
          };
        }
      }, failures);
      const submit = page.locator(manual ? '#btn-post-time' : '#btn-post-finish');
      await submit.click();
      await expect(page.locator('.toast').last()).toContainText(/posted|failed/i);
      if (await submit.isVisible() && await submit.isEnabled()) {
        await submit.evaluate(button => button.click());
        await expect(page.locator('.toast')).toHaveCount(2);
      }
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, note: 'Rack 101' })]]);
      await expect(page.locator('.toast-warning').first()).toContainText(/posted.*#101.*local/i);
      await expect(page.locator('.toast-error')).toHaveCount(0);
      if (manual) {
        await expect(page.locator('#te-start')).toHaveValue('');
        await expect(page.locator('#te-note')).toHaveValue('');
      } else {
        await expect(page.locator('#bottom-sheet')).toBeHidden();
        await expect(page.locator('#job-banner')).toBeHidden();
        await page.reload();
        await expect(page.locator('.ticket-card').first()).toBeVisible();
        await expect(page.locator('#job-banner')).toBeHidden();
      }
    });
  }

  test('an edited manual note cannot replay accepted time', async ({ page }) => {
    const posts = capturePosts(page);
    let pending;
    await page.route('https://api.test/Actions', route => { pending = route; }, { times: 1 });
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '09:15');
    await page.fill('#te-note', 'Submitted');
    await page.click('#btn-post-time');
    await expect.poll(() => !!pending).toBe(true);
    await page.fill('#te-note', 'Next draft');
    await pending.fulfill({ json: [{ id: 999 }] });
    await expect(page.locator('.toast-success')).toContainText('#101');
    await expect(page.locator('#te-note')).toHaveValue('Next draft');
    await page.press('#btn-post-time', 'Enter');
    await expect(page.locator('.toast-warning')).toContainText(/start and end/i);
    expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, timetaken: 15, note: 'Submitted' })]]);
    await expect(page.locator('#te-start')).toHaveValue('');
    await expect(page.locator('#te-end')).toHaveValue('');
    await expect(page.locator('#te-note')).toHaveValue('Next draft');
  });

  test('changing the interval during a manual post keeps the next entry', async ({ page }) => {
    let pending;
    await page.route('https://api.test/Actions', route => { pending = route; }, { times: 1 });
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '09:15');
    await page.click('#btn-post-time');
    await expect.poll(() => !!pending).toBe(true);
    await page.fill('#te-end', '09:30');
    await page.fill('#te-note', 'Updated interval');
    await pending.fulfill({ status: 204 });
    await expect(page.locator('.toast-success')).toContainText('#101');
    await expect(page.locator('#te-start')).toHaveValue('09:00');
    await expect(page.locator('#te-end')).toHaveValue('09:30');
    await expect(page.locator('#te-note')).toHaveValue('Updated interval');
  });

  for (const first of ['finish', 'autofill']) {
    test(first + ' acceptance blocks the other form for the same autofilled interval', async ({ page, context }) => {
      const posts = capturePosts(context);
      await page.clock.setFixedTime(new Date('2025-01-01T14:20:00Z'));
      await seedActiveJob(page);
      await page.goto('/');
      const manual = await openSession(context);
      await manual.click('.ticket-card[data-ticket-id="101"]');
      await manual.click('#btn-autofill');
      await page.click('#banner-btn');
      if (first === 'finish') {
        await page.click('#btn-post-finish');
        await expect(page.locator('#bottom-sheet')).toBeHidden();
        await manual.press('#btn-post-time', 'Enter');
        await expect(manual.locator('.toast-warning')).toContainText(/reload/i);
      } else {
        await manual.press('#btn-post-time', 'Enter');
        await expect(manual.locator('.toast-success')).toContainText('#101');
        await page.click('#btn-post-finish');
        await expect(page.locator('.toast-warning')).toContainText(/reload/i);
      }
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, timetaken: 15, billable: true })]]);
      if (first === 'finish') {
        await manual.fill('#te-start', '11:00');
        await manual.fill('#te-end', '11:30');
        await manual.press('#btn-post-time', 'Enter');
        await expect(manual.locator('.toast-success')).toContainText('#101');
        expect(posts).toHaveLength(2);
        expect(posts[1][0]).toMatchObject({ ticket_id: 101, timetaken: 30 });
      }
      const fresh = await openSession(context);
      await expect(fresh.locator('#job-banner')).toBeHidden();
    });
  }

  test('an unchanged autofill uses the original tracker interval after midnight', async ({ page, context }) => {
    const posts = capturePosts(page);
    await page.clock.setFixedTime(new Date('2025-01-01T14:00:55Z'));
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.click('#job-actions-container [data-action="checkIn"]');
    await page.clock.setFixedTime(new Date('2025-01-01T14:15:03Z'));
    await page.click('#job-actions-container [data-action="checkOut"]');
    // Earlier scoped jobs kept notes only in their log, without individual IDs.
    await page.evaluate(key => {
      const job = JSON.parse(localStorage[key]);
      job.log.push({ type: 'note', ts: new Date().toISOString(), text: 'Previously saved' });
      localStorage[key] = JSON.stringify(job);
    }, MOCK_JOB);
    await page.reload();
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#field-note-text', 'Keep in activity');
    await page.click('#btn-log-note');
    await page.clock.setFixedTime(new Date('2025-01-02T14:20:00Z'));
    await page.click('#btn-autofill');
    await page.press('#btn-post-time', 'Enter');
    await expect(page.locator('.toast-success').last()).toContainText('14 min');
    await expect(page.locator('#detail-activity-log')).toContainText('Keep in activity');
    expect(posts[0][0]).toMatchObject({ startdatetime: '2025-01-01T14:00:55.000Z', timetaken: 14 });
    await page.click('#btn-back');
    await checkOut(page, 102);
    const fresh = await openSession(context);
    await fresh.click('.ticket-card[data-ticket-id="101"]');
    await expect(fresh.locator('#detail-activity-log')).toContainText('Keep in activity');
    await expect(fresh.locator('#detail-activity-log .act-text')).toHaveText(['Previously saved', 'Keep in activity']);
  });

  for (const flow of ['finish', 'autofill']) {
    test(flow + ' keeps unsent ticket notes after midnight and a replacement job', async ({ page, context }) => {
      const posts = capturePosts(context);
      await page.clock.setFixedTime(new Date(2025, 0, 1, 23, 59, 52));
      await seedActiveJob(page);
      await page.goto('/');
      await page.click('.ticket-card[data-ticket-id="101"]');
      await page.fill('#field-note-text', 'Logged before posting');
      await page.click('#btn-log-note');
      let pending;
      if (flow === 'finish') {
        await page.click('#btn-back');
        pending = await holdFinish(page);
      } else {
        await page.click('#btn-autofill');
        await page.route('https://api.test/Actions', route => { pending = route; }, { times: 1 });
        await page.press('#btn-post-time', 'Enter');
        await expect.poll(() => !!pending).toBe(true);
      }

      await page.clock.setFixedTime(new Date(2025, 0, 1, 23, 59, 55));
      const other = await openSession(context);
      await other.click('.ticket-card[data-ticket-id="101"]');
      await other.fill('#field-note-text', 'Saved just before midnight');
      await other.click('#btn-log-note');
      await expect(other.locator('#detail-activity-log')).toContainText('Saved just before midnight');
      await page.clock.setFixedTime(new Date(2025, 0, 2, 0, 0, 2));
      await pending.fulfill({ json: [{ ticket_id: 101 }] });
      await expect(page.locator('#job-banner')).toBeHidden();
      if (flow === 'autofill') await page.click('#btn-back');
      await checkOut(page, 102);

      const fresh = await openSession(context);
      await expect(fresh.locator('#banner-id')).toHaveText('#102');
      await fresh.click('#banner-btn');
      await expect(fresh.locator('#finish-note')).toHaveValue('Job started for #102');
      await fresh.click('#btn-cancel-sheet');
      await fresh.click('.ticket-card[data-ticket-id="101"]');
      const log = fresh.locator('#detail-activity-log');
      await expect(log).toContainText('Saved just before midnight');
      if (flow === 'autofill') await expect(log).toContainText('Logged before posting');
      else await expect(log).not.toContainText('Logged before posting');
      await expect(fresh.locator('#job-actions-container [data-action="finishLog"]')).toHaveCount(0);
      const note = flow === 'finish' ? 'Logged before posting' : '';
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, timetaken: 15, note })]]);
      const unrelated = await openSession(context, { tenant: 'another' });
      await unrelated.click('.ticket-card[data-ticket-id="101"]');
      await expect(unrelated.locator('#detail-activity-log')).toContainText('No activity yet');
    });
  }

  test('autofill keeps photo drafts with their ticket when the next job starts', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2025, 0, 1, 10, 30));
    await seedActiveJob(page);
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await attachPhoto(page, 'rack.png');
    await expect(page.locator('#photo-grid img')).toHaveCount(1);
    await page.press('#btn-autofill', 'Enter');
    await page.press('#btn-post-time', 'Enter');
    await expect(page.locator('#job-banner')).toBeHidden();
    await page.click('#btn-back');
    await page.click('.ticket-card[data-ticket-id="102"]');
    await expect(page.locator('#btn-add-photo')).toBeVisible();
    await expect(page.locator('#photo-grid img')).toHaveCount(0);
    await page.click('#job-actions-container [data-action="checkIn"]');
    await page.click('#job-actions-container [data-action="checkOut"]');
    await page.click('#job-actions-container [data-action="finishLog"]');
    const photos = page.locator('.summary-row').filter({ hasText: 'Photos' });
    await expect(photos.locator('.summary-val')).toHaveText('0');
    await page.click('#btn-post-finish');
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    await page.click('#btn-back');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await expect(page.locator('#photo-grid img')).toHaveAttribute('alt', 'rack.png');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('data:image/');
  });

  for (const change of ['add', 'replace']) {
    test(`a delayed finish keeps a photo added while posting (${change})`, async ({ page }) => {
      const posts = capturePosts(page);
      await page.clock.setFixedTime(new Date(2025, 0, 1, 10, 30));
      await seedActiveJob(page);
      await page.goto('/');
      await page.click('.ticket-card[data-ticket-id="101"]');
      await attachPhoto(page, 'rack.png');
      await page.click('#btn-back');
      const pending = await holdFinish(page);
      await page.click('#btn-cancel-sheet');
      await page.click('.ticket-card[data-ticket-id="101"]');
      const photos = page.locator('#photo-grid img');
      if (change === 'replace') {
        await page.getByRole('button', { name: 'Remove photo' }).click();
        await expect(photos).toHaveCount(0);
      }
      // A replacement can have the same filename, bytes and timestamp.
      const name = change === 'replace' ? 'rack.png' : 'later.png';
      await attachPhoto(page, name);
      await pending.fulfill({ json: [{ ticket_id: 101 }] });
      await expect(page.locator('#job-banner')).toBeHidden();
      await expect(photos).toHaveCount(1);
      await expect(photos).toHaveAttribute('alt', name);
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, timetaken: 15 })]]);
      expect(JSON.stringify(posts)).not.toContain('data:image/');
    });
  }

  test('a delayed finish protects the submitted note until the reply', async ({ page }) => {
    const posts = capturePosts(page);
    await page.goto('/');
    await checkOut(page);
    const pending = await holdFinish(page);
    await expect(page.locator('#finish-note')).not.toBeEditable();
    await page.focus('#finish-note');
    await page.keyboard.type('Late edit');
    const attempted = await page.inputValue('#finish-note');
    await pending.fulfill({ json: [{ id: 999 }] });
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    expect(attempted).toBe(posts[0][0].note);
  });

  test('a rejected custom summary includes later notes without acknowledging omitted work', async ({ page }) => {
    const posts = capturePosts(page);
    await seedActiveJob(page);
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#field-note-text', 'Omitted field note');
    await page.click('#btn-log-note');
    await page.click('#job-actions-container [data-action="finishLog"]');
    await page.fill('#finish-note', 'Custom summary');
    await page.route('https://api.test/Actions', route => route.fulfill({ status: 400 }), { times: 1 });
    await page.click('#btn-post-finish');
    await expect(page.locator('.toast-error')).toContainText('Failed to post');
    await expect(page.locator('#finish-note')).toBeEditable();
    await page.click('#btn-cancel-sheet');
    await page.fill('#field-note-text', 'New work');
    await page.click('#btn-log-note');
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('Custom summary');
    await page.click('#job-actions-container [data-action="finishLog"]');
    await expect(page.locator('#finish-note')).toHaveValue('Custom summary\nNew work');
    await page.click('#btn-post-finish');
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    expect(posts.map(([entry]) => entry.note)).toEqual(['Custom summary', 'Custom summary\nNew work']);
    const log = page.locator('#detail-activity-log');
    await expect(log).toContainText('Omitted field note');
    await expect(log).not.toContainText('New work');
  });

  for (const [name, identity] of [
    ['another agent', { agentId: 99 }],
    ['an unresolved agent', { agentId: null }],
    ['another tenant', { tenant: 'other' }],
  ]) {
    test(`${name} cannot restore saved work`, async ({ page, context }) => {
      await page.goto('/');
      await checkOut(page);
      const other = await openSession(context, identity);
      await expect(other.locator('#job-banner')).toBeHidden();
      await other.click('.nav-btn[data-tab="activity"]');
      await expect(other.locator('#today-log')).not.toContainText('#101');
      await page.reload();
      await expect(page.locator('#banner-id')).toHaveText('#101');
      await expect(page.locator('#banner-btn')).toHaveText('Finish & Log');
    });
  }

  test('legacy work stays intact and unclaimed', async ({ page }) => {
    await seedActiveJob(page, 101, true);
    await page.goto('/');
    await expect(page.locator('.ticket-card').first()).toBeVisible();
    await expect(page.locator('#job-banner')).toBeHidden();
    await checkOut(page, 102);
    expect(await page.evaluate(() => JSON.parse(localStorage.fo_job).ticketId)).toBe(101);
  });

  test('unresolved agents keep their work in the current tab only', async ({ context }) => {
    const tab = await openSession(context, { agentId: null });
    await checkOut(tab);
    await expect(tab.locator('#job-banner')).toBeVisible();
    await tab.click('.nav-btn[data-tab="settings"]');
    await tab.fill('#set-tenant', 'other');
    await tab.press('#btn-save-settings', 'Enter');
    await expect(tab.locator('.toast-warning').last()).toContainText('Finish the job');
    const other = await openSession(context, { agentId: null });
    await expect(other.locator('#job-banner')).toBeHidden();
  });

  for (const change of ['HTTP 401', 'sign out', 'tenant change']) {
    test(`Finish clears the previous visit immediately on ${change}`, async ({ page }) => {
      const posts = capturePosts(page);
      await seedActiveJob(page);
      await page.goto('/');
      await page.click('.nav-btn[data-tab="settings"]');
      if (change === 'tenant change') await page.fill('#set-tenant', 'other');
      await page.click('#banner-btn');
      await page.fill('#finish-note', 'Draft for the original visit');

      if (change === 'HTTP 401') {
        await page.route('https://api.test/Actions', route => route.fulfill({ status: 401 }));
        await page.click('#btn-post-finish');
      } else if (change === 'sign out') {
        page.once('dialog', dialog => dialog.accept());
        await page.press('#btn-sign-out', 'Enter');
      } else {
        await page.press('#btn-save-settings', 'Enter');
      }
      if (change === 'tenant change') await expect(page.locator('#badge-label')).toHaveText('other');
      else await expect(page.locator('#screen-auth')).toBeVisible();

      expect(await page.locator('#bottom-sheet:visible, #sheet-backdrop:visible').count()).toBe(0);
      await expect(page.locator('#sheet-body')).toBeEmpty();
      expect(posts).toHaveLength(change === 'HTTP 401' ? 1 : 0);
    });
  }

  for (const [scenario, agentId, status, switchBack] of [
    ['known owner', 37, 200],
    ['return to the original owner', 37, 200, true],
    ['unresolved owner', null, 200],
    ['unresolved owner and rejection', null, 400],
  ]) {
    test(`late manual reply after switching tenants: ${scenario}`, async ({ context }) => {
      const page = await openSession(context, { agentId });
      const posts = capturePosts(page);
      let pending;
      await page.route('https://api.test/Actions', route => { pending = route; });
      await page.click('.ticket-card[data-ticket-id="101"]');
      await page.fill('#te-start', '09:00');
      await page.fill('#te-end', '09:15');
      await page.fill('#te-note', 'Submitted');
      const button = await page.locator('#btn-post-time').elementHandle();
      await button.click();
      await expect.poll(() => !!pending).toBe(true);
      await page.click('#btn-back');
      await page.click('.nav-btn[data-tab="settings"]');
      for (const tenant of switchBack ? ['other', 'testco'] : ['other']) {
        await page.fill('#set-tenant', tenant);
        await page.press('#btn-save-settings', 'Enter');
        await expect(page.locator('#badge-label')).toHaveText(tenant);
      }
      await page.click('.nav-btn[data-tab="activity"]');
      await pending.fulfill(status === 200 ? { json: [{ ticket_id: 101 }] } : { status, body: 'Rejected' });
      await expect.poll(() => button.evaluate(btn => btn.disabled)).toBe(false);
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, timetaken: 15, note: 'Submitted' })]]);
      expect.soft(await page.locator('#toast-zone').innerText()).not.toMatch(/#101|Rejected/);
      expect.soft(await page.locator('#today-log').innerText()).not.toContain('#101');
      const logs = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('fo_today')));
      expect(logs).toEqual(agentId ? [MOCK_TODAY] : []);
      if (agentId) {
        if (switchBack) await page.click('.nav-btn[data-tab="dashboard"]');
        else await page.reload();
        await page.click('.nav-btn[data-tab="activity"]');
        await expect(page.locator('#today-log .act-text')).toHaveText(['Time entry posted — #101 (15 min)']);
      }
    });
  }

  test('sign-out clears a visible rejection notice immediately', async ({ page }) => {
    await seedActiveJob(page);
    await page.goto('/');
    await page.click('.nav-btn[data-tab="settings"]');
    const pending = await holdFinish(page);
    await pending.fulfill({ status: 400, body: 'Rejected' });
    await expect(page.locator('.toast-error')).toContainText('#101');
    page.once('dialog', dialog => dialog.accept());
    await page.press('#btn-sign-out', 'Enter');
    await expect(page.locator('#screen-auth')).toBeVisible();
    expect(await page.locator('#toast-zone').innerText()).not.toContain('#101');
  });

  test('a late Finish success records the receipt without showing the ticket after sign-out', async ({ page, context }) => {
    const posts = capturePosts(context);
    await seedActiveJob(page);
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#field-note-text', 'Submitted note');
    await page.click('#btn-log-note');
    await page.click('#btn-back');
    await page.click('.nav-btn[data-tab="settings"]');
    const pending = await holdFinish(page);
    page.once('dialog', dialog => dialog.accept());
    await page.press('#btn-sign-out', 'Enter');
    await expect(page.locator('#screen-auth')).toBeVisible();
    const other = await openSession(context);
    await other.click('.ticket-card[data-ticket-id="101"]');
    await other.fill('#field-note-text', 'Newer work');
    await other.click('#btn-log-note');
    await pending.fulfill({ json: [{ ticket_id: 101 }] });
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)), MOCK_RECEIPTS)).toHaveLength(1);
    expect(await page.locator('#toast-zone').innerText()).not.toContain('#101');
    await expect(page.locator('#sheet-body')).toBeEmpty();
    expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, note: 'Submitted note' })]]);
    await other.reload();
    await other.click('.nav-btn[data-tab="activity"]');
    expect.soft(await other.locator('#today-log .act-text').allTextContents()).toEqual([
      'Job finished & logged — #101 (15 min)', 'Newer work', 'Submitted note',
    ]);
    await other.click('.nav-btn[data-tab="dashboard"]');
    await checkOut(other, 102);
    await other.click('.ticket-card[data-ticket-id="101"]');
    await expect(other.locator('#detail-activity-log .act-text')).toHaveText(['Newer work']);
  });

  test('a previous close timer cannot hide a reopened Finish sheet', async ({ page }) => {
    await page.clock.install();
    await seedActiveJob(page);
    await page.goto('/');
    await page.click('#banner-btn');
    await page.evaluate(() => {
      document.getElementById('btn-cancel-sheet').click();
      document.getElementById('banner-btn').click();
    });
    await page.clock.runFor(350);
    await expect(page.locator('#finish-note')).toBeVisible();
    await expect(page.locator('#sheet-backdrop')).toBeVisible();
  });

  test('late diagnostics cannot replace a newer Finish sheet', async ({ page }) => {
    await seedActiveJob(page);
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#te-start', '09:00');
    await page.fill('#te-end', '09:30');
    let pending;
    await page.route('https://api.test/**', route => {
      if (route.request().method() === 'POST') return route.fulfill({ status: 403, body: 'You do not have access' });
      if (route.request().url() === 'https://api.test/Ticket/101/ActionTypes') pending = route;
      else return route.fulfill({ status: 404 });
    });
    await page.click('#btn-post-time');
    await expect.poll(() => !!pending).toBe(true);
    await page.click('#job-actions-container [data-action="finishLog"]');
    await page.fill('#finish-note', 'New draft');
    await pending.fulfill({ status: 404 });
    await expect(page.locator('#btn-post-time')).toBeEnabled();
    await expect(page.locator('#finish-note')).toHaveValue('New draft');
  });

  test('a delayed finish cannot switch owners or remove another tenant’s job', async ({ page, context }) => {
    const other = await openSession(context, { tenant: 'other' });
    await checkOut(other, 102);
    await page.goto('/');
    await checkOut(page);
    await page.click('.nav-btn[data-tab="settings"]');
    await page.fill('#set-tenant', 'other');
    const posts = capturePosts(page);
    const pending = await holdFinish(page);
    // A keyboard user can still reach Settings behind the dismissible sheet.
    await page.press('#btn-save-settings', 'Enter');
    await expect(page.locator('#badge-label')).toHaveText('testco');
    await pending.fulfill({ json: [{ id: 999 }] });
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101 })]]);
    await page.reload();
    await expect(page.locator('.ticket-card').first()).toBeVisible();
    await expect(page.locator('#job-banner')).toBeHidden();
    await other.reload();
    await expect(other.locator('#job-banner')).toBeVisible();
    await expect(other.locator('#banner-id')).toHaveText('#102');
  });

  test('tenant changes isolate tickets, drafts, history and cached details', async ({ page }) => {
    await page.goto('/');
    await page.click('.ticket-card[data-ticket-id="101"]');
    await page.fill('#field-note-text', 'Rack work');
    await page.click('#btn-log-note');
    await page.fill('#field-note-text', 'Rack draft');
    await page.click('#btn-back');
    let pending;
    await page.route('https://api.test/Tickets?*', route => { pending = route; }, { times: 1 });
    await page.evaluate(() => { window.previousList = window.loadTickets(); });
    await expect.poll(() => !!pending).toBe(true);
    await page.click('.nav-btn[data-tab="settings"]');
    await page.fill('#set-tenant', 'other');
    await page.press('#btn-save-settings', 'Enter');
    await pending.fulfill({ json: MOCK_TICKETS });
    await page.evaluate(() => window.previousList);
    await page.click('.nav-btn[data-tab="activity"]');
    await expect(page.locator('#today-log')).not.toContainText('Rack work');
    await page.click('.nav-btn[data-tab="dashboard"]');
    await expect(page.locator('.ticket-card')).toHaveCount(0);
    await mockHaloAPI(page, { tickets: [{ ...MOCK_TICKETS[0], summary: 'Other printer' }] });
    await page.route('https://api.test/Client/10', route => route.fulfill({ json: { name: 'Other client' } }));
    await page.click('#btn-refresh');
    await page.locator('.ticket-card', { hasText: 'Other printer' }).click();
    await expect(page.locator('#detail-body')).toContainText('Other client');
    await expect(page.locator('#field-note-text')).toHaveValue('');
    await page.click('#btn-back');
    await page.click('.nav-btn[data-tab="settings"]');
    await page.fill('#set-tenant', 'testco');
    await page.press('#btn-save-settings', 'Enter');
    await page.click('.nav-btn[data-tab="activity"]');
    await expect(page.locator('#today-log')).toContainText('Rack work');
    await expect(page.locator('#banner-id')).toHaveText('#101');
  });

  test('a stale finish cannot post again or clear a newer job', async ({ page, context }) => {
    await page.goto('/');
    await checkOut(page);
    const stale = await openSession(context);
    const posts = capturePosts(stale);
    await stale.click('#banner-btn');
    await page.click('#banner-btn');
    await page.click('#btn-post-finish');
    await expect(page.locator('#bottom-sheet')).toBeHidden();
    await checkOut(page, 102);
    await stale.click('#btn-post-finish');
    await expect(stale.locator('.toast-warning')).toContainText(/reload/i);
    expect(posts).toEqual([]);
    await page.reload();
    await expect(page.locator('#banner-id')).toHaveText('#102');
  });

  for (const edit of ['field note', 'photo']) {
    test(`a later ${edit} cannot replay accepted time`, async ({ page, context }) => {
      const posts = capturePosts(context);
      await page.goto('/');
      await checkOut(page);
      const pending = await holdFinish(page);
      const other = await openSession(context);
      await other.click('.ticket-card[data-ticket-id="101"]');
      await expect(other.locator('#btn-log-note')).toBeVisible();
      if (edit === 'photo') {
        await attachPhoto(other, 'edit.png');
      } else {
        await other.fill('#field-note-text', 'New work');
        await other.click('#btn-log-note');
      }
      const added = edit === 'photo' ? 'Photo added: edit.png' : 'New work';
      await expect(other.locator('#detail-activity-log')).toContainText(added);
      const changed = await other.evaluate(key => localStorage[key], MOCK_JOB);
      await other.click('#btn-back');
      await other.click('#banner-btn');
      await pending.fulfill({ json: [{ id: 999, ticket_id: 101 }] });
      await expect(page.locator('#bottom-sheet')).toBeHidden();
      const fresh = await openSession(context);
      await fresh.click('.ticket-card[data-ticket-id="101"]');
      await expect(fresh.locator('#detail-activity-log')).toContainText(added);
      await expect(fresh.locator('[data-action="finishLog"]')).toHaveCount(0);
      await expect(fresh.locator('#job-banner')).toBeHidden();
      await fresh.click('#btn-back');
      await fresh.click('.nav-btn[data-tab="activity"]');
      await expect(fresh.locator('#today-log')).toContainText(edit === 'photo' ? 'Photo — #101' : added);
      await expect(fresh.locator('#today-log')).toContainText('Job finished & logged — #101');
      await other.click('#btn-post-finish');
      await expect(other.locator('.toast-warning').last()).toContainText(/reload/i);
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, timetaken: 1, note: 'Job started for #101' })]]);
      expect(await fresh.evaluate(key => localStorage[key], MOCK_JOB)).toBe(changed);
    });
  }

  for (const [name, storageKey] of [['job', MOCK_JOB], ['receipt', MOCK_RECEIPTS]]) {
    test(`accepted time survives one failed ${name} read in stale and fresh tabs`, async ({ page, context }) => {
      await page.goto('/');
      await checkOut(page);
      const stale = await openSession(context);
      const posts = capturePosts(stale);
      await stale.click('#banner-btn');
      const pending = await holdFinish(page);
      await page.evaluate(key => {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function (k) {
          if (this === localStorage && k === key) {
            Storage.prototype.getItem = read;
            window.readFailed = true;
            throw new DOMException('One read failed', 'SecurityError');
          }
          return read.call(this, k);
        };
      }, storageKey);
      await pending.fulfill({ json: [{ id: 999 }] });
      await expect(page.locator('#bottom-sheet')).toBeHidden();
      expect(await page.evaluate(() => window.readFailed)).toBe(true);
      const fresh = await openSession(context);
      expect(await fresh.evaluate(key => JSON.parse(localStorage[key]), MOCK_RECEIPTS)).toHaveLength(1);
      await stale.click('#btn-post-finish');
      await expect(stale.locator('.toast-warning').last()).toContainText(/reload/i);
      expect(posts).toEqual([]);
      await expect(fresh.locator('#job-banner')).toBeHidden();
    });
  }

  for (const [name, reply] of [
    ['wrong ticket', { json: [{ id: 999, ticket_id: 102 }] }],
    ['mixed-case JSON', { contentType: 'Application/JSON; charset=utf-8', body: '[{"ticket_id":102}]' }],
    ['problem JSON', { contentType: 'application/problem+json; charset=UTF-8', body: '{"success":false}' }],
    ['error object', { json: { error: 'Action rejected' } }],
    ['validation errors', { json: { errors: { note: ['Invalid note'] } } }],
    ['failed result', { json: [{ success: false }] }],
    ['HTML page', { contentType: 'text/html', body: '<html>Sign in</html>' }],
    ['invalid JSON', { contentType: 'application/json', body: '[{' }],
    ['server failure', { status: 500, body: 'Rejected' }],
  ]) {
    test(name + ' keeps the job and final note available for retry', async ({ page }) => {
      await page.goto('/');
      await checkOut(page);
      const before = await page.evaluate(key => localStorage[key], MOCK_JOB);
      await page.route('https://api.test/Actions', route => route.fulfill(reply), { times: 1 });
      const posts = capturePosts(page);
      await page.click('#banner-btn');
      await page.fill('#finish-note', 'Keep until accepted');
      await page.click('#btn-post-finish');
      await expect(page.locator('.toast-error').last()).toContainText('Failed to post time for #101');
      expect(await page.evaluate(key => localStorage[key], MOCK_JOB)).toBe(before);
      expect(await page.evaluate(key => localStorage.getItem(key), MOCK_RECEIPTS)).toBeNull();
      await expect(page.locator('#finish-note')).toHaveValue('Keep until accepted');
      await expect(page.locator('#finish-note')).toBeEditable();
      await expect(page.locator('#btn-post-finish')).toBeEnabled();
      await page.locator('#btn-post-finish').press('Enter');
      await expect(page.locator('#bottom-sheet')).toBeHidden();
      expect(posts).toEqual([[expect.objectContaining({ ticket_id: 101, note: 'Keep until accepted' })], posts[0]]);
    });
  }

  for (const status of [200, 400]) {
    test(`a late HTTP ${status} cannot reopen a later visit to the same ticket`, async ({ page, context }) => {
      const posts = capturePosts(context);
      await page.goto('/');
      await checkOut(page);
      const first = await holdFinish(page);
      const other = await openSession(context);
      // Both requests began before either tab received an acknowledgment.
      const late = await holdFinish(other);
      await first.fulfill({ status: 204 });
      await expect(page.locator('#bottom-sheet')).toBeHidden();
      await checkOut(page);
      const next = await holdFinish(page);
      const editor = await openSession(context);
      await editor.click('.ticket-card[data-ticket-id="101"]');
      await editor.fill('#field-note-text', 'Newer visit');
      await editor.click('#btn-log-note');
      await expect(editor.locator('#detail-activity-log')).toContainText('Newer visit');
      await next.fulfill({ json: { id: 1000, ticket_id: '101', errors: [] } });
      await expect(page.locator('#bottom-sheet')).toBeHidden();
      await late.fulfill({ status, json: [{ id: 999 }] });
      if (status === 400) {
        await expect(other.locator('.toast-error')).toContainText('400');
        await other.click('#btn-post-finish');
        await expect(other.locator('.toast-warning')).toContainText(/reload/i);
      } else {
        await expect(other.locator('#bottom-sheet')).toBeHidden();
      }
      const fresh = await openSession(context);
      await expect(fresh.locator('#job-banner')).toBeHidden();
      await fresh.click('.ticket-card[data-ticket-id="101"]');
      await expect(fresh.locator('#detail-activity-log')).toContainText('Newer visit');
      expect(posts).toHaveLength(3);
      expect(posts[1]).toEqual(posts[0]);
      expect(posts[2][0]).toMatchObject({ ticket_id: 101, timetaken: 1 });
      expect(posts[2][0].startdatetime).not.toBe(posts[0][0].startdatetime);
    });
  }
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
