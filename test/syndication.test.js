// Tests for the syndication fallback parser (extractSyndicationMedia) against
// real cdn.syndication.twimg.com responses saved in test/fixtures (trimmed).
'use strict'
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const SRC = path.join(__dirname, '..', 'src')
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'))

let failures = 0
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`)
    if (!ok) failures++
}

// Load the downloader into a sandbox whose fetch serves a fixture.
function sandbox(response) {
    const ctx = vm.createContext({
        URL, URLSearchParams, console,
        fetch: async () => ({ ok: true, json: async () => response })
    })
    vm.runInContext(fs.readFileSync(path.join(SRC, 'twitter_video_downloader.js'), 'utf8'), ctx)
    return ctx
}

async function main() {
    // Plain tweet media (mediaDetails): GIF served as a single MP4.
    {
        const ctx = sandbox(fixture('syndication-gif-2130708735014354951.json'))
        const media = await ctx.extractSyndicationMedia('2130708735014354951')
        check('GIF tweet: one gif with its MP4',
            media.length === 1 && media[0].type === 'gif' &&
            media[0].url === 'https://video.twimg.com/tweet_video/HZHMTTmXwAA1kGK.mp4' &&
            media[0].readableFilename === 'KobiSorca-2130708735014354951', JSON.stringify(media))
    }

    // "video_website" card: no mediaDetails, the video lives in the card's JSON string.
    const cardTweet = fixture('syndication-card-2129647024416895486.json')
    {
        const ctx = sandbox(cardTweet)
        const media = await ctx.extractSyndicationMedia('2129647024416895486')
        check('card tweet: video found, highest-bitrate MP4 (720x1280)',
            media.length === 1 && media[0].type === 'video' && /\/720x1280\//.test(media[0].url) &&
            media[0].readableFilename === 'FramiaPro-2129647024416895486', JSON.stringify(media))
    }

    // Same card in the GraphQL shape (card.legacy.binding_values is a key/value list).
    {
        const ctx = sandbox({})
        const graphqlCard = { legacy: { binding_values: [{ key: 'unified_card', value: cardTweet.card.binding_values.unified_card }] } }
        const media = ctx.unifiedCardMedia(graphqlCard)
        check('card in GraphQL shape: media entity found', media.length === 1 && media[0].type === 'video')
    }

    // No card / malformed card: no media, no throw.
    {
        const ctx = sandbox({})
        const bad = { binding_values: { unified_card: { string_value: '{not json' } } }
        check('no card or malformed card: empty, no exception',
            ctx.unifiedCardMedia(undefined).length === 0 && ctx.unifiedCardMedia(bad).length === 0)
    }

    console.log(failures ? `\n${failures} failing` : '\nall passing')
    process.exit(failures ? 1 : 0)
}
main()
