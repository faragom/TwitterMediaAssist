// Tests for the interception parser (collectMediaTweets + extractMedias), which
// turns X's GraphQL responses into download entries.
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

const ctx = vm.createContext({ URL, URLSearchParams, console })
vm.runInContext(fs.readFileSync(path.join(SRC, 'twitter_video_downloader.js'), 'utf8'), ctx)
const parse = json => ctx.extractMedias(ctx.collectMediaTweets(json))
const show = medias => JSON.stringify(medias.map(m => [m.type, m.tweetId, m.referencedBy, m.readableFilename, m.url]))

const user = name => ({ user_results: { result: { __typename: 'User', core: { screen_name: name } } } })
const mp4 = (url, bitrate) => ({ bitrate, content_type: 'video/mp4', url })
const hls = { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x/pl/a.m3u8' }

// 1. Real TweetDetail (Dec 2026 schema): media in media_entities2, id in rest_id,
//    plus a partial copy of the same tweet whose media has no video_info.
{
    const json = fixture('graphql-tweetdetail-2130708735014354951.json')
    const before = JSON.stringify(json)
    const medias = parse(json)
    check('Dec 2026 TweetDetail: the GIF is found once, with its MP4',
        medias.length === 1 && medias[0].type === 'gif' && medias[0].tweetId === '2130708735014354951' &&
        medias[0].url === 'https://video.twimg.com/tweet_video/HZHMTTmXwAA1kGK.mp4' &&
        medias[0].readableFilename === 'KobiSorca-2130708735014354951' && medias[0].referencedBy === undefined,
        show(medias))
    check('parsing does not modify X\'s response object', JSON.stringify(json) === before)
}

// 2. Older schema (legacy.extended_entities.media, legacy.id_str) still works.
{
    const json = { data: { tweet: { result: {
        __typename: 'Tweet', core: user('old'),
        legacy: { id_str: '100', extended_entities: { media: [
            { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/AAA.jpg' },
            { type: 'video', media_url_https: 'https://pbs.twimg.com/t.jpg', video_info: { variants: [hls, mp4('https://v/lo.mp4', 1), mp4('https://v/hi.mp4', 9)] } }
        ] } }
    } } } }
    const medias = parse(json)
    check('older schema: photo + highest-bitrate MP4, numbered filenames',
        medias.length === 2 && medias[0].type === 'image' && /name=orig/.test(medias[0].url) &&
        medias[1].url === 'https://v/hi.mp4' && medias[0].readableFilename === 'old-100-1' &&
        medias[1].readableFilename === 'old-100-2', show(medias))
}

// 3. A quoted tweet with media is tagged with the quoting tweet's id.
{
    const json = { data: { result: {
        __typename: 'Tweet', rest_id: '200', core: user('quoter'), media_entities2: [],
        quoted_tweet_results: { rest_id: '300', result: {
            __typename: 'Tweet', rest_id: '300', core: user('quoted'),
            media_entities2: [{ type: 'video', media_url_https: 't', video_info: { variants: [mp4('https://v/q.mp4', 5)] } }]
        } }
    } } }
    const medias = parse(json)
    check('quoted tweet media: referencedBy = quoting tweet',
        medias.length === 1 && medias[0].tweetId === '300' && medias[0].referencedBy === '200', show(medias))
}

// 4. Restricted tweets come wrapped (TweetWithVisibilityResults.tweet).
{
    const json = { data: { tweet_results: { result: {
        __typename: 'TweetWithVisibilityResults',
        tweet: { __typename: 'Tweet', rest_id: '400', core: user('limited'),
            media_entities2: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/BBB.jpg' }] }
    } } } }
    const medias = parse(json)
    check('TweetWithVisibilityResults wrapper: media found',
        medias.length === 1 && medias[0].tweetId === '400' && medias[0].type === 'image', show(medias))
}

// 5. Users (rest_id but no media) and media-less tweets yield nothing; no throw.
{
    const json = { data: { user: { result: { __typename: 'User', rest_id: '1' } },
        tweet: { __typename: 'Tweet', rest_id: '2', media_entities2: [] } } }
    check('users and media-less tweets: nothing', parse(json).length === 0)
}

console.log(failures ? `\n${failures} failing` : '\nall passing')
process.exit(failures ? 1 : 0)
