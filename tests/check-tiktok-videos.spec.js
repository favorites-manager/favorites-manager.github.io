import { test } from '@playwright/test';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

// process.cwd() is the project root when invoked via `playwright test`
const RESULTS_FILE = join(process.cwd(), 'tiktok-check-results.json');
const LIKED_VIDS_FILE = join(process.cwd(), 'liked_vids.json');

// env: LIMIT=100          — check only the first 100 unchecked videos this run
// env: FORCE_RECHECK=true — recheck all videos, even ones already in tiktok-check-results.json
// env: INCLUDE_DOWN=true  — include videos already marked "down" in liked_vids.json
// env: RECHECK_DOWN=true  — recheck down videos + untested videos; skip already-tested non-down videos
const LIMIT = process.env.LIMIT ? parseInt(process.env.LIMIT, 10) : Infinity;
const FORCE_RECHECK = process.env.FORCE_RECHECK === 'true';
const INCLUDE_DOWN = process.env.INCLUDE_DOWN === 'true';
const RECHECK_DOWN = process.env.RECHECK_DOWN === 'true';

function loadResults() {
  if (existsSync(RESULTS_FILE)) {
    return JSON.parse(readFileSync(RESULTS_FILE, 'utf-8'));
  }
  return {};
}

function saveResults(results) {
  writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2), 'utf-8');
}

const likedVids = JSON.parse(readFileSync(LIKED_VIDS_FILE, 'utf-8'));
const likedVidsById = Object.fromEntries(likedVids.map(v => [v.id, v]));

function markDown(id) {
  if (likedVidsById[id] && !likedVidsById[id].down) {
    likedVidsById[id].down = true;
    writeFileSync(LIKED_VIDS_FILE, JSON.stringify(likedVids, null, 2), 'utf-8');
  }
}

function clearDown(id) {
  if (likedVidsById[id] && likedVidsById[id].down) {
    delete likedVidsById[id].down;
    writeFileSync(LIKED_VIDS_FILE, JSON.stringify(likedVids, null, 2), 'utf-8');
  }
}

const allVideos = likedVids.filter(v => v.platform === 'tiktok' && (INCLUDE_DOWN || RECHECK_DOWN || !v.down));

test('check all TikTok videos for liveness and sound', async ({ page }) => {
  test.setTimeout(24 * 60 * 60 * 1000); // 24h ceiling — this test loops a long time

  const results = loadResults();
  const toCheck = allVideos
    .filter(v => FORCE_RECHECK || !results[v.id] || (RECHECK_DOWN && v.down))
    .slice(0, LIMIT);

  console.log(
    `TikTok videos: ${allVideos.length} total, ` +
    `${Object.keys(results).length} already checked, ` +
    `${toCheck.length} to check this run`
  );

  for (let i = 0; i < toCheck.length; i++) {
    const video = toCheck[i];
    const result = await checkVideo(page, video);
    results[video.id] = result;
    saveResults(results);

    if (result.available === false || result.soundAvailable === false) {
      markDown(video.id);
    } else if (result.reason === 'login_required') {
      clearDown(video.id);
    }

    const liveness = result.available === true ? '✓' : result.available === false ? '✗' : '?';
    const sound = result.soundAvailable === false ? ' [no sound]'
      : result.soundAvailable === true ? '' : ' [sound?]';
    const detail = result.reason ? ` (${result.reason})` : '';
    console.log(`[${i + 1}/${toCheck.length}] ${liveness}${sound} ${video.url}${detail}`);

    if (i < toCheck.length - 1) {
      // Navigate to blank first so a closed/crashed page doesn't poison the next goto
      await page.goto('about:blank').catch(() => {});
      await page.waitForTimeout(1500).catch(() => {});
    }
  }

  // Summary across all saved results (including previous runs)
  const allChecked = Object.values(results);
  const unavailable = allChecked.filter(r => r.available === false);
  const loginWalled = allChecked.filter(r => r.reason === 'login_required');
  const noSound = allChecked.filter(r => r.soundAvailable === false);

  console.log('\n=== SUMMARY ===');
  console.log(`Checked: ${allChecked.length} / ${allVideos.length}`);
  console.log(`Available:     ${allChecked.filter(r => r.available === true).length}`);
  console.log(`Unavailable:   ${unavailable.length}`);
  console.log(`Login-walled:  ${loginWalled.length}`);
  console.log(`No sound:      ${noSound.length}`);
  console.log(`Results file: ${RESULTS_FILE}`);

  if (unavailable.length) {
    console.log('\nUnavailable videos:');
    unavailable.forEach(r => console.log(`  ${r.url}  (${r.reason})`));
  }
  if (noSound.length) {
    console.log('\nVideos with no sound:');
    noSound.forEach(r => console.log(`  ${r.url}  (${r.soundReason})`));
  }
});

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ id: string, url: string }} video
 */
async function checkVideo(page, video) {
  const result = {
    id: video.id,
    url: video.url,
    checkedAt: new Date().toISOString(),
    available: null,
    soundAvailable: null,
    reason: null,
    soundReason: null,
    httpStatus: null,
    finalUrl: null,
    error: null,
  };

  try {
    let response;
    try {
      response = await page.goto(video.url, {
        timeout: 30000,
        waitUntil: 'domcontentloaded',
      });
    } catch (err) {
      result.available = false;
      result.reason = 'navigation_failed';
      result.error = err.message;
      return result;
    }

    result.httpStatus = response?.status() ?? null;

    if (result.httpStatus === 404) {
      result.available = false;
      result.reason = 'http_404';
      return result;
    }

    // Let TikTok's JS fully render
    await page.waitForTimeout(5000);

    const currentUrl = page.url();
    result.finalUrl = currentUrl;

    // TikTok redirects removed/missing videos away from /video/<id>
    if (!/\/video\//.test(currentUrl)) {
      result.available = false;
      result.reason = 'redirected_away_from_video_url';
      return result;
    }

    // Grab all visible text once to avoid multiple DOM queries
    const bodyText = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');

    // Detect login wall — the video may be fine, we just can't verify without an account
    if (/Log in to TikTok/i.test(bodyText) || /\/login/.test(currentUrl)) {
      result.available = null;
      result.reason = 'login_required';
      return result;
    }

    const unavailablePatterns = [
      /video.*?(?:unavailable|not available|removed|deleted)/i,
      /this content isn't available/i,
      /couldn't find this (?:video|account|page)/i,
      /video has been removed/i,
      /video is no longer available/i,
    ];

    if (unavailablePatterns.some(p => p.test(bodyText))) {
      result.available = false;
      result.reason = 'unavailable_message_in_page';
      return result;
    }

    // A live TikTok page always renders at least one <video> element
    const videoCount = await page.locator('video').count();
    if (videoCount === 0) {
      result.available = false;
      result.reason = 'no_video_element';
      return result;
    }

    result.available = true;

    // ---- Sound check ----
    // TikTok embeds video metadata in #__UNIVERSAL_DATA_FOR_REHYDRATION__ as JSON.
    // When sound has been removed, music.playUrl is an empty string.
    // When sound is present, music.playUrl is an https:// CDN URL.
    const musicPlayUrl = await page.evaluate(() => {
      const script = document.querySelector('#__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if (!script) return undefined;
      try {
        const json = JSON.parse(script.textContent);
        // Walk the nested structure looking for the first music.playUrl
        const find = (obj) => {
          if (!obj || typeof obj !== 'object') return undefined;
          if ('music' in obj && typeof obj.music?.playUrl === 'string') {
            return obj.music.playUrl;
          }
          for (const v of Object.values(obj)) {
            const r = find(v);
            if (r !== undefined) return r;
          }
          return undefined;
        };
        return find(json);
      } catch { return undefined; }
    });

    if (musicPlayUrl === undefined) {
      // Metadata not found — can't determine
      result.soundAvailable = null;
      result.soundReason = 'metadata_not_found';
    } else {
      result.soundAvailable = musicPlayUrl !== '';
      if (!result.soundAvailable) {
        result.soundReason = 'music_play_url_empty';
      }
    }
  } catch (err) {
    result.available = false;
    result.reason = 'unexpected_error';
    result.error = err.message;
  }

  return result;
}
