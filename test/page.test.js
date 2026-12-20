// Tests for the server-rendered page fallback (extractEmbeddedMedia): logged in,
// X ships the tweet inside the HTML as GraphQL-shaped JSON held in JavaScript
// string literals of inline <script data-tsr-stream-part> tags.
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
const show = medias => JSON.stringify(medias.map(m => [m.type, m.tweetId, m.url]))

const ID = '2130708735014354951'
const GIF = 'https://video.twimg.com/tweet_video/HZHMTTmXwAA1kGK.mp4'
const data = fixture('graphql-tweetdetail-2130708735014354951.json')
// Tweet text with characters that need escaping in a script, as X escapes them.
data.data.threaded_conversation_with_injections_v2.instructions[1].entries[0]
    .content.itemContent.tweet_results.result.details.full_text = "it's </script> \u2028 \"quoted\""

// Like a JS serializer: JSON inside a double-quoted JS string, with < as \x3C
// and U+2028 escaped, so it is safe inside a <script>.
const jsString = text => '"' + JSON.stringify(text).slice(1, -1)
    .replace(/</g, '\\x3C').replace(/\u2028/g, '\\u2028') + '"'

const BOOT = '(self.$R=self.$R||{})["tsr"]=[];self.$_TSR={h(){this.hydrated=!0,this.c()},' +
    'c(){this.hydrated&&(delete self.$_TSR)},p(e){this.initialized?e():this.buffer.push(e)},buffer:[]};'
const page = body => '<!doctype html><html><head><script src="https://abs.twimg.com/x.js"></script>' +
    '<script nonce="n">window.__x={a:\'b\'}</script></head><body>' +
    `<script nonce="n" data-tsr-stream-part="">${body}</script></body></html>`

// 1. The literal holds the whole JSON document.
{
    const html = page(BOOT + `$_TSR.p(()=>{$R["tsr"][3]=JSON.parse(${jsString(JSON.stringify(data))})})`)
    const medias = ctx.extractEmbeddedMedia(html, ID)
    check('JSON in a JS string literal: the GIF is found',
        medias.length === 1 && medias[0].type === 'gif' && medias[0].url === GIF && medias[0].tweetId === ID, show(medias))
}

// 2. The literal holds a fragment: JSON objects inside other text.
{
    const tweet = data.data.threaded_conversation_with_injections_v2.instructions[1].entries[0].content.itemContent.tweet_results
    const fragment = `query:TweetDetail;result=${JSON.stringify(tweet)};done`
    const medias = ctx.extractEmbeddedMedia(page(BOOT + `$R[7]=${jsString(fragment)}`), ID)
    check('JSON fragment in a literal: the GIF is found',
        medias.length === 1 && medias[0].url === GIF, show(medias))
}

// 3. Doubly nested: a literal holding JavaScript that holds the JSON literal.
{
    const inner = `$R[9]=JSON.parse(${jsString(JSON.stringify(data))})`
    const medias = ctx.extractEmbeddedMedia(page(BOOT + `eval(${jsString(inner)})`), ID)
    check('doubly nested literal: the GIF is found', medias.length === 1 && medias[0].url === GIF, show(medias))
}

// 4. Only the requested tweet (or what it quotes) is returned.
{
    const html = page(BOOT + `$R[3]=JSON.parse(${jsString(JSON.stringify(data))})`)
    check('another tweet id: nothing', ctx.extractEmbeddedMedia(html, '999').length === 0)
}

// 5. Logged-out shell (no embedded data) and garbage: nothing, no throw.
{
    const shell = page('window.boot=1')
    let ok = true
    try {
        ok = ctx.extractEmbeddedMedia(shell, ID).length === 0 &&
            ctx.extractEmbeddedMedia('<script>"media_entities2 {not json"</script>', ID).length === 0
    } catch (e) { ok = false }
    check('no embedded data / broken data: nothing, no throw', ok)
}

console.log(failures ? `\n${failures} failing` : '\nall passing')
process.exit(failures ? 1 : 0)
