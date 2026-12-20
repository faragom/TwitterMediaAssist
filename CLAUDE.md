# CLAUDE.md — project context for Twitter Media Assist (faragom fork)

This file is the single source of truth for continuing work on this project with
Claude. It captures the architecture, conventions, history and tooling so a fresh
session (e.g. after switching Claude organisation) loses no context. The user's
general preferences live in Claude's cross-session memory; the project-specific
parts are duplicated here on purpose so the repo is self-sufficient.

## What this is

Personal fork of the Firefox extension **Twitter Media Assist** (adds a download
button to videos/images/GIFs on twitter.com / x.com).

- Fork repo: **https://github.com/faragom/TwitterMediaAssist** (git remote `origin`).
  `faragom` owns it. `faragouji` is a **separate** GitHub account (not a rename) that
  only has collaborator push access; git on the user's PC is configured to push as
  `faragom`, and `gh` commands should be scoped with `GH_TOKEN=$(gh auth token -u faragom)`.
- Upstream (git remote `upstream`): https://github.com/Flkalas/TwitterMediaAssist (MIT).
- Extension source is in [`src/`](src/); `src/manifest.json` (MV2) is the manifest root.
- Current version: **3.3.8** (git tag `v3.3.8`, published as a GitHub release with
  the signed `.xpi` attached).

## Working conventions (for this repo)

- **Language: English everywhere** — code, comments, commit messages, PR text, and
  this doc. (This overrides the user's general Catalan/Spanish default, which does
  not apply to this third-party, English-based codebase. Chat with the user is in
  Spanish.)
- **Every change goes on a branch + PR** into this fork's `master` (base
  `faragom:master`, **never** a PR to the upstream Flkalas repo). Merge with
  **squash + delete branch** once the user confirms it works. Don't stack branches.
- **Explain before system actions** (installs, elevation, restarts) and narrate the
  diagnosis before fixing. Code changes are made directly in a branch/PR.
- **Credentials are the user's**: never type or handle AMO API keys / tokens. Give
  the user the command; they run the signing step themselves.
- Commits end with the Claude Code co-author line; PR descriptions end with the
  "Generated with Claude Code" line (per the active Claude Code attribution policy).

## Architecture (how a download happens)

MV2 extension. Two worlds cooperate:

1. `content.js` (content script, `document_start`) injects `twitter_video_downloader.js`
   and then `inject.js` **into the page** (parallel load, `async=false`, so the
   downloader's functions exist before the interceptor runs).
2. `inject.js` (page world) monkey-patches `fetch`/XHR and intercepts Twitter's
   **GraphQL** responses, extracts media, and stores them in `sessionStorage` under
   the key `rectifying@gmail.com`, **deduplicated by URL**.
   - `rectifying@gmail.com` here is just an internal namespace string (it happens to
     be the upstream author's id). It is **NOT** the extension id and must not be
     conflated with it.
3. `twitter_video_assist_client.js` (content script) injects the download button and,
   on click, runs `downloadMediaObject()`, which reads that `sessionStorage`, filters
   to the clicked tweet's media, de-dupes, and sends one message per media to the
   background. If nothing was captured for the tweet, it falls back to an on-demand
   fetch (see below).
4. `twitter_video_assist_server.js` (background) receives the messages and performs
   the actual `browser.downloads.download()` (and GIF→canvas conversion when enabled).

Key files: `src/content.js`, `src/inject.js`, `src/twitter_video_downloader.js`
(parsers + download helpers, loaded in **both** the content and background worlds),
`src/twitter_video_assist_client.js` (UI + click), `src/twitter_video_assist_server.js`
(background), `src/options.html` / `src/options.js` (settings).

## Changelog of fork fixes (all merged to master)

- **#1** Fix: video downloaded twice on a video post page. Cause: the same video
  appears across more than one GraphQL response with a differing URL query param
  (e.g. `?tag=12` vs `?tag=14`), so URL dedup kept two entries. Fix: dedupe by a
  stable identity (`type` + `readableFilename`) in `downloadMediaObject()` before
  dispatching.
- **#2** Fix: button did nothing until page reload (media not intercepted — cache/
  bfcache, or interceptor loaded after Twitter's request). Fix: on-demand fallback
  when `sessionStorage` is empty, plus the parallel `async=false` script injection in
  `content.js`.
- **#3** Signing prep: extension id set to `twitter-media-assist-fork@faragouji`
  (the upstream `rectifying@gmail.com` id belongs to the author's AMO-listed add-on
  and can't be signed under this account), `data_collection_permissions: ["none"]`.
- **#4** Docs + `sign.ps1`.
- **#5** Downloads named `handle-tweetId.ext` (account handle first) **by default**
  across video/TS/GIF/image paths (the "readable file name" option now defaults ON);
  robust `@handle` resolution from either `core.screen_name` or `legacy.screen_name`
  (never `unknown`).
- **#6** Twitter GIFs download **only as MP4** by default (`isConvertGIF` defaults OFF).
- **#7** Fix: timeline download sometimes did nothing. Cause: media not intercepted
  **and** the #2 fallback used an internal GraphQL query id that Twitter rotated (now
  stale). Fix: primary fallback via the public `cdn.syndication.twimg.com/tweet-result`
  endpoint (`extractSyndicationMedia()`, token derived from the tweet id, no login or
  rotating query id); the GraphQL path (`extractGraphQlMedia()`) is the secondary
  fallback for login-gated tweets.
- **#8** `release.ps1` + release-flow docs.
- **#10** Fix for X's Dec 2026 web redesign (utility CSS classes, no `data-testid`,
  no `<time>` element, API moved to `api.x.com/graphql/`). Three breakages: (a) the
  button was built by cloning the action bar's last item, which now wraps bookmark
  **and** share, giving two broken download icons; now `buildEngagementDownloadButton()`
  clones a single button (share) and appends its own item. (b) `extractMainTweetId()`
  required a status link containing `<time>`, so the click found no tweet id and did
  nothing; now it falls back to the first plain `/user/status/id` permalink. (c)
  `inject.js` only matched `/i/api/graphql/`; now `/graphql/` on any host, plus XHR
  `responseType: 'json'`. View-count hiding now targets `use[href="#icon-bar-chart"]`
  and hides instead of removing. The old-layout code paths are kept as fallbacks.
- **#12** `release.ps1`: works on Windows PowerShell 5.1 (`gh` stderr no longer fatal
  under `Stop`) and defaults to `faragom/TwitterMediaAssist`.
- **#13** Fix: button flashed and disappeared on page load. X's React redraws the
  action bar after we inject (hydration/re-render) and drops our node. Only nodes
  *inside* the bar get added, never a new `<article>`, so nothing re-injected. Now the
  MutationObserver also schedules a throttled sweep (`scheduleRescan()`, 150 ms) that
  restores missing buttons on tweets with media. Added `test/` (jsdom DOM regression
  tests: `cd test && npm install && npm test`).
- **#15** Fix: download did nothing on a tweet that **quotes** another tweet (seen with
  a GIF). The quoted tweet is a **nested `<article>`**, and on a tweet's own page its
  links come before the main tweet's timestamp link, so `extractMainTweetId()` took
  the quoted tweet's id. It now ignores links inside nested articles. `outerArticle()`
  maps any node to the outermost tweet, and `addBack('article')` makes the inserted
  tweet itself get analysed. Before, only its nested quote was, and the main button
  waited for the sweep.
  Logged in, X doesn't always nest the quote in an `<article>`, so the main fix is
  that **on a tweet's own page the URL's id wins** if the tweet links to it. A
  `console.warn` now names the tweet id whenever no media is found.
- **#16** Fix: download did nothing for media inside a **card** (e.g. "video + website"
  promoted posts). That media isn't in `mediaDetails` / `extended_entities`: X ships it
  as a JSON **string** in `card…binding_values.unified_card.string_value`
  (`media_entities`, same shape as tweet media). `unifiedCardMedia()` parses it, in both
  the syndication and GraphQL shapes, and `extractSyndicationMedia()` falls back to it.
  Interception can't see inside the string, so these tweets use the syndication
  fallback. Also: the MutationObserver skips text nodes, which made `hasMedia()` throw.
  Added `test/syndication.test.js` with real responses in `test/fixtures/`.
- **#17** Fix: **interception had captured nothing since X's Dec 2026 API change**.
  Downloads had silently relied on the syndication fallback, and they all broke when X
  started answering **403** on `cdn.syndication.twimg.com` for every tweet (~2026-12-18,
  even with the embeds' params/headers). X moved media from
  `legacy.extended_entities.media` to **`result.media_entities2`** (one level shallower)
  and the id from `legacy.id_str` to **`result.rest_id`**. The old
  `findAllParents(..., depth = 4)` climbed a fixed number of levels and landed on the
  wrong object. Replaced by `collectMediaTweets()` in `twitter_video_downloader.js`, which
  finds tweet objects by content (old and new schema, cards, visibility wrappers,
  quoted → `referencedBy`). `extractMedias()` keeps the copy with the most downloadable
  media when X sends a full and a partial copy (no `video_info`). `getMaximumBitrate()`
  no longer sorts X's arrays in place and prefers MP4. Added `test/graphql.test.js` and a
  real (trimmed) `TweetDetail` fixture.
  Second half of #17: **logged in, X server-renders the tweet page** (TanStack Start) and
  never requests `TweetDetail`. The tweet comes in the HTML as GraphQL-shaped JSON held in
  JS string literals of inline `<script data-tsr-stream-part>` tags, which X deletes after
  hydration. The interceptor also installs late (~3 s; external `<script src>` is async).
  New **primary fallback `extractPageMedia()`**: fetch `/i/status/<id>` with
  `content.fetch` (carries the user's cookies), decode the literals that mention media
  (`extractEmbeddedJson()`), and parse them with the same `collectMediaTweets()`. Added
  `test/page.test.js`. Released as 3.3.8.

## Fragile parts / gotchas

- **X markup selectors** (as of Dec 2026): action bar = `article div[role="group"]`,
  items carry `data-engagement-action` (reply/retweet/like/generic/bookmark/share),
  buttons have class `x-engagement-button`, icons are `<svg><use href="#icon-…">`.
  The tweet id comes from the header permalink, since there's no `<time>`. X rewrites
  this markup every so often, and when it does the button breaks first.
  **Logged in**, tweet pages are server-rendered: the data is only in the page HTML, and
  the page fallback (`extractPageMedia()`) is what makes downloads work. Logged out, X
  loads the tweet client-side via `TweetResultByRestId` + `TweetDetail` on
  `api.x.com/graphql/`, so interception works there. To see the logged-in HTML, ask the
  user to run `fetch(location.href)` in the page console. Logged out, you can't see it. You can capture
  real responses in the browser pane by patching `fetch` and doing an in-app navigation
  (`history.pushState` + `popstate`).
- **The syndication endpoint is dead** (403 for every tweet since ~2026-12-18). The code
  is still there in case it comes back. The working paths are interception and the page
  fallback. Click order: sessionStorage, then page, then syndication, then stale GraphQL.
  Don't route around the block via third-party mirrors (fxtwitter/vxtwitter): they'd
  send every downloaded tweet id to an outside server, and the add-on declares no data
  collection.
- **Quoted tweets**: logged out they're nested `<article>`s inside the quoting tweet;
  logged in, not necessarily. Always work on the outermost article (`outerArticle()`).
  On a tweet page, prefer the URL's id. Logged-out markup is NOT proof of the logged-in
  markup: ask the user for page-console output when a fix doesn't work for them.
- **Do not change the extension id** `twitter-media-assist-fork@faragouji`. Changing
  it breaks AMO signing continuity and makes installed copies a different add-on.
- **Other extensions may also patch `fetch`**: the user's own x-thread-pdf does
  (`patchedFetch`). It wraps ours, and the chain works. If `window.fetch.toString()` in
  the page console doesn't show ours, that's why.
- `extractGraphQlMedia()` / `archiveTweetDetailJson()` use a **hardcoded GraphQL query
  id and bearer**. Twitter rotates the query id, so this path can silently fail; it is
  only the *secondary* fallback. Interception + the syndication fallback are the
  reliable paths.
- **Where media can live** in a tweet: `mediaDetails` (syndication) /
  `media_entities2` (GraphQL, Dec 2026) / `legacy.extended_entities.media` (older
  GraphQL), **or** a unified card's JSON string (`unifiedCardMedia()`). See
  `tweetMediaOf()`. When a tweet with visible media downloads nothing, fetch its
  syndication JSON (`curl` with the `syndicationToken()`) and look at where the media
  actually is before guessing.
- `syndicationToken()` derives the syndication token from the tweet id with the same
  scheme Twitter's embeds use. If Twitter changes it, the primary fallback for
  not-intercepted tweets breaks (interception still works).
- `web-ext lint`: expect **0 errors**, ~11 warnings (pre-existing `innerHTML` usage and
  the Chrome-only `downloads.onDeterminingFilename`). Warnings don't block signing.

## Build / sign / release

All from the repo root. Node + `npx web-ext` required; `gh` CLI authenticated for releases.

```powershell
# DOM regression tests (jsdom; X's markup fixture). Run after any client change.
cd test; npm install; npm test; cd ..

# Build + lint (unsigned; loadable as a temporary add-on via about:debugging)
npx --yes web-ext@latest lint  --source-dir src
npx --yes web-ext@latest build --source-dir src --artifacts-dir dist --overwrite-dest

# Sign for permanent install (AMO self-distribution, unlisted). Credentials via env;
# the USER runs this with their own AMO key/secret from
# https://addons.mozilla.org/developers/addon/api/key/
$env:WEB_EXT_API_KEY = "user:XXXXX:XX"
$env:WEB_EXT_API_SECRET = "your-secret"
./sign.ps1            # -> signed .xpi in dist/

# Publish a GitHub release tagged v<version> with the signed .xpi attached
./release.ps1         # reads version from manifest; refuses to overwrite an existing release
```

Install the signed `.xpi`: Firefox → `about:addons` → gear ⚙ → **Install Add-on From File…**.

Update flow: branch+PR → merge to `master` → bump `version` in `src/manifest.json`
(AMO rejects re-uploading the same version) → `./sign.ps1` → reinstall → `./release.ps1`.
See `README.md` for the fuller write-up.

## Local state NOT in git (kept in the backup zip)

`.gitignore` excludes build/signing artifacts. These are **not** in the repo:

- `dist/` — built packages and the AMO-signed `.xpi` files. Each signed `.xpi` from
  3.3.5 on is also attached to its GitHub release; older ones are local only.
  `dist/graphql-test/` is an unpacked debug build (with `[TMA debug]` logs) used for the
  #17 diagnosis. It's disposable.
- `src/.amo-upload-uuid` — local state created by `web-ext sign`; remembers the AMO
  upload UUID for this add-on. Keep it for signing continuity. (Regenerated on next
  sign if lost, but keeping it avoids surprises.)

A `TwitterMediaAssist-backup.zip` with these was created for safekeeping during the
Claude org migration. The AMO API key/secret are the user's and live only in their
environment (never in the repo or the zip).
