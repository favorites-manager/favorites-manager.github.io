# favorites-manager.github.io
## Update TikTok list from your Favorites
1. Navigate to your TikTok profile and click "Favorites."
2. Scroll down until all your recent favorited media are loaded in the browser.
3. Save the page to your hard drive, e.g. to "~/Downloads/liked.html" with media in the "~/Downloads/liked/" directory.
4. Run `python scrape_html.py ~/Downloads/liked.html ~/Downloads/liked_files/ liked_vids.json` in the Terminal.
5. Tag each video as prompted, pressing Enter after each completed list of tags.
6. Once you're done, manually merge `new_liked.json` into `liked.json`.
7. Move the contents of the "new_liked" directory into the "liked" directory.
8. Commit and push.

## Check for dead TikTok videos
`liked_vids.json` is checked for dead or removed TikToks using a Playwright test that visits each video URL in real Chrome and looks for unavailability signals (HTTP 404, redirect away from the video URL, or a "video unavailable" message on the page). Videos confirmed dead are marked `"down": true` in `liked_vids.json` in place.

Results are saved incrementally to `tiktok-check-results.json` so the run can be stopped and resumed at any time. Videos already marked `"down"` are skipped by default.

**Run the full check:**
```sh
npx playwright test --config=playwright.tiktok.config.js
```

**Check only the first N unchecked videos:**
```sh
LIMIT=100 npx playwright test --config=playwright.tiktok.config.js
```

**Re-run only down videos and untested videos** (skips already-tested non-down videos):
```sh
RECHECK_DOWN=true npx playwright test --config=playwright.tiktok.config.js
```

**Re-run all videos already marked down** (includes ones already in results):
```sh
INCLUDE_DOWN=true npx playwright test --config=playwright.tiktok.config.js
```

**Force a recheck of videos already in `tiktok-check-results.json`:**
```sh
FORCE_RECHECK=true npx playwright test --config=playwright.tiktok.config.js
```