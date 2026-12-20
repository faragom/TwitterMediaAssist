// DOM regression tests for the content script against X's Dec 2026 markup.
// Run from the repo root:  cd test && npm install && npm test
// Not part of the extension package (web-ext only builds src/).
'use strict'
const fs = require('fs')
const path = require('path')
const { JSDOM } = require('jsdom')

const SRC = path.join(__dirname, '..', 'src')

// ---- Fixture: X's action bar as captured from x.com (Dec 2026) ----
const btn = (aria, icon, extra = '', count = '') =>
    `<button id="base-ui-x" data-base-ui-tooltip-trigger="" aria-label="${aria}" ${extra} ` +
    `class="group x-engagement-button transition-colors hover:text-brand text-secondary" type="button">` +
    `<span class="x-engagement-pill h-9 px-2.5"><svg fill="currentColor" viewBox="0 0 24 24" role="img" ` +
    `width="1em" height="1em" aria-hidden="true"><use href="#icon-${icon}"></use></svg>` +
    (count ? `<span class="inline-flex"><span>${count}</span></span>` : '') + `</span></button>`

const group = () => `<div role="group" class="-mx-2 flex h-5 items-center justify-between">` +
    `<div class="min-w-0 flex-1" data-engagement-action="reply">${btn('Reply', 'reply', '', '115')}</div>` +
    `<div class="min-w-0 flex-1" data-engagement-action="retweet">${btn('Repost', 'retweet', '', '339')}</div>` +
    `<div class="min-w-0 flex-1" data-engagement-action="like">${btn('Like', 'heart', '', '1769')}</div>` +
    `<div class="min-w-0 flex-1" data-engagement-action="generic">${btn('View count', 'bar-chart', '', '619K')}</div>` +
    `<div class="flex shrink-0 items-center"><div><span class="contents" data-engagement-action="bookmark">` +
    `${btn('Bookmark', 'bookmark', 'aria-pressed="false"', '105')}</span></div>` +
    `${btn('Share', 'share-ios', 'data-engagement-action="share" aria-haspopup="menu" aria-expanded="false" data-slot="xds-menu-trigger"')}` +
    `</div></div>`

const articleInner = (id, quoted) => `<a href="/NASA">NASA</a><a class="x-link" href="/NASA/status/${id}">16h</a><p>text</p>` +
    (quoted ? `<div><a href="/Other/status/999">2h</a></div>` : '') +
    `<a href="/NASA/status/${id}/photo/1"><img src="https://pbs.twimg.com/media/HYepeBHWsAAgYHz?format=jpg&name=medium"></a>` +
    group()
const article = (id, quoted) => `<article class="flex flex-col gap-1">${articleInner(id, quoted)}</article>`

// Tweet page layout (captured from x.com/KobiSorca/status/2130708735014354951):
// the quoted tweet is a NESTED <article> that comes before the main tweet's own
// permalink (the timestamp sits at the bottom), and the media is a GIF <video>.
const detailWithQuote = (id, quotedId) => `<article class="flex flex-col gap-1">` +
    `<a href="/KobiSorca">Cobi</a><p>text</p>` +
    `<video src="https://video.twimg.com/tweet_video/HZHMTTmXwAA1kGK.mp4" ` +
    `poster="https://pbs.twimg.com/tweet_video_thumb/HZHMTTmXwAA1kGK?format=jpg&name=large"></video>` +
    `<article><a href="/senhorbrutal/status/${quotedId}"></a><a href="/senhorbrutal/status/${quotedId}">9 dic</a><p>quoted</p></article>` +
    `<a href="/KobiSorca/status/${id}">17:58 · 9 dic 2026</a><a href="/KobiSorca/status/${id}">171 Views</a>` +
    group() + `</article>`

// ---- Harness ----
function load(url = 'https://x.com/home') {
    const dom = new JSDOM('<!doctype html><body><div id="tl"></div></body>', { url, runScripts: 'outside-only' })
    const w = dom.window
    const calls = []
    w.browser = {
        runtime: { onMessage: { addListener() { } }, sendMessage: m => calls.push(['send', m.readableFilename]) },
        storage: { sync: { get: async () => ({ hideViewCount: true }) } }
    }
    w.extractPageMedia = async id => { calls.push(['page', id]); return [] }
    w.extractSyndicationMedia = async id => { calls.push(['synd', id]); return [{ type: 'video', url: 'u', readableFilename: 'NASA-' + id }] }
    w.extractGraphQlMedia = async () => []
    w.getCookie = () => ''
    w.eval(fs.readFileSync(path.join(SRC, 'jquery-3.3.1.min.js'), 'utf8'))
    w.eval(fs.readFileSync(path.join(SRC, 'twitter_video_assist_client.js'), 'utf8'))
    return { w, calls }
}

const wait = ms => new Promise(r => setTimeout(r, ms))
let failures = 0
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`)
    if (!ok) failures++
}
// Top-level tweets only: a quoted tweet is a nested <article> without its own action bar.
const topArticles = w => [...w.document.querySelectorAll('article')].filter(a => !a.parentElement.closest('article'))
const counts = w => topArticles(w).map(a => a.querySelectorAll('.tva-download-icon').length)
const allOne = w => counts(w).every(c => c === 1)

async function main() {
    const { w, calls } = load()
    const tl = w.document.getElementById('tl')
    tl.insertAdjacentHTML('beforeend', article('2127855687975747659', false) + article('111', true) +
        detailWithQuote('2130708735014354951', '2130671682516074767'))
    await wait(50)

    // Button shape
    for (const a of topArticles(w)) {
        const g = a.querySelector('div[role=group]')
        const dl = g.querySelectorAll('.tva-download-icon')
        const b = dl[0] && dl[0].querySelector('button')
        check('one download item, appended last', dl.length === 1 && g.lastElementChild === dl[0])
        check('button stripped of X hooks and counts', !!b && !b.id && !b.hasAttribute('data-engagement-action') &&
            !b.hasAttribute('aria-haspopup') && b.querySelectorAll('span span').length === 0 && b.querySelectorAll('use').length === 0)
        check('view count hidden, bookmark+share intact', g.children[3].style.display === 'none' && g.children[4].querySelectorAll('button').length === 2)
        b.click()
        await wait(20)
    }
    const ids = calls.filter(c => c[0] === 'synd').map(c => c[1])
    check('click resolves the main tweet id (timeline quote, tweet page with nested quoted article)',
        JSON.stringify(ids) === JSON.stringify(['2127855687975747659', '111', '2130708735014354951']), ids.join(','))

    w.analysisDom(w.document.querySelector('article'))
    check('no duplicate on re-injection', allOne(w), counts(w).join(','))

    // Re-render scenarios: React drops our foreign node; it must come back.
    for (const g of w.document.querySelectorAll('div[role=group]')) {
        const fresh = [...g.children].filter(c => !c.classList.contains('tva-download-icon')).map(c => c.cloneNode(true))
        g.replaceChildren(...fresh)
    }
    await wait(500)
    check('restored after action bar re-render', allOne(w), counts(w).join(','))

    for (const n of w.document.querySelectorAll('.tva-download-icon')) n.remove()
    await wait(500)
    check('restored after our node alone is removed', allOne(w), counts(w).join(','))

    const a = w.document.querySelector('article')
    a.innerHTML = articleInner('2127855687975747659', false)
    await wait(500)
    check('restored after article content is replaced (hydration)', allOne(w), counts(w).join(','))

    // Must settle: no endless mutation loop once restored.
    let mutations = 0
    new w.MutationObserver(m => { mutations += m.length }).observe(w.document.body, { childList: true, subtree: true })
    await wait(800)
    check('settles (no injection loop)', mutations === 0, `${mutations} mutations in 800ms`)

    // Logged-in tweet page: the quote is NOT a nested <article> (plain div) and
    // its links come before the main tweet's permalink. The page URL names the
    // focal tweet, so that id must win.
    {
        const page = load('https://x.com/KobiSorca/status/2130708735014354951?s=19')
        const flatQuote = detailWithQuote('2130708735014354951', '2130671682516074767')
            .replace('<article><a href="/senhorbrutal', '<div role="link"><a href="/senhorbrutal')
            .replace('<p>quoted</p></article>', '<p>quoted</p></div>')
        page.w.document.getElementById('tl').insertAdjacentHTML('beforeend', flatQuote)
        await wait(50)
        page.w.document.querySelector('.tva-download-icon button').click()
        await wait(20)
        const got = page.calls.filter(c => c[0] === 'synd').map(c => c[1])
        check('tweet page, quote not nested: resolves the focal tweet from the URL',
            JSON.stringify(got) === JSON.stringify(['2130708735014354951']), got.join(','))
    }

    console.log(failures ? `\n${failures} failing` : '\nall passing')
    process.exit(failures ? 1 : 0)
}
main()
