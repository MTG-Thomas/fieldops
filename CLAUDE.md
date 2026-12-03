## Deploying / verifying changes

- No build step — the app is a single static file.
- **No automatic deployment.** The Cloudflare Pages deploy job was removed from CI on 2026-12-02 by owner decision (it had failed on every push since at least 2026-11-03). CI on `main` and PRs runs the Playwright suite only. Do not re-add a deploy job or deploy manually unless the owner asks.
- To verify locally: serve `index.html` from any static server (e.g. `npx serve .`) and open the page.
- There are no automated tests or lint scripts in this repo beyond the Playwright suite.
- Bump `APP_VERSION` in `index.html` manually when releasing a meaningful change.

- SPA routing for static hosts is handled by `_redirects` at the repo root.
