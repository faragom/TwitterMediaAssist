let readableNameList = {}
const fileNameRegex = /([\w,\s-.]+\.[A-Za-z]{2,4}$)/

function chromeDownloadRenamer(item, suggest) {
    if (!item.byExtensionId || item.byExtensionId !== chrome.runtime.id) {
        return
    }

    if (!Object.keys(readableNameList).length) {
        return
    }

    let result = fileNameRegex.exec(item.filename)
    const filename = result[1]
    const suggestFilename = readableNameList[filename] || item.filename
    const replacedFilePath = item.filename.replace(fileNameRegex, suggestFilename)
    delete readableNameList[filename]

    suggest({ filename: replacedFilePath, conflictAction: "uniquify" })

    if (!Object.keys(readableNameList).length) {
        chrome.downloads.onDeterminingFilename.removeListener(chromeDownloadRenamer)
    }
}

function processBlobVideo(id, readableName, token) {
    browser.storage.sync.get({
        isVideoSaveAsTS: true,
        isVideoSaveAsMP4: true,
    }).then((items) => {
        if (items.isVideoSaveAsTS) {
            processComplexTsVideo(id, readableName, token)
        }

        if (items.isVideoSaveAsMP4) {
            processComplexMp4Video(id, readableName, token)
        }
    })
}

function processGifVideo({ url, readableFilename }) {
    browser.storage.sync.get({
        isConvertGIF: false,
        isSaveMP4: true,
    }).then((items) => {
        if (items.isConvertGIF) {
            convertGif(url, readableFilename)
        }

        if (items.isSaveMP4) {
            downloadMp4Video({ url, readableFilename })
        }
    })
}

async function processComplexTsVideo(id, readableName, token) {
    var jsonUrl = "https://api.twitter.com/1.1/videos/tweet/config/"
    jsonUrl += id + ".json"

    var playlistUrl = await getPlaylistUrl(jsonUrl, token)
    var filename = playlistUrl.substring(playlistUrl.lastIndexOf('/') + 1).split(".")[0]
    var palylist = await getMaximumBandwidthPlaylist(playlistUrl)
    var videoUrls = await getVideoFileUrls(palylist)
    var videoData = await accumTsFragment(videoUrls)

    downloadTsVideo(videoData, filename, readableName)
}

async function extractGraphQlMp4Video(id, token, index) {
    try {
        const jsonResponse = await archiveTweetDetailJson(id, token)
        const tweetResults = jsonResponse["data"]["threaded_conversation_with_injections_v2"]["instructions"][0]["entries"][0]["content"]["itemContent"]["tweet_results"]["result"]

        let videoSources = null
        if (tweetResults.hasOwnProperty('tweet')) {
            videoSources = tweetResults['tweet']["legacy"]["extended_entities"]["media"][index]["video_info"]["variants"]
        } else {
            videoSources = tweetResults["legacy"]["extended_entities"]["media"][index]["video_info"]["variants"]
        }
        videoSources.sort(sortByBitrate)

        return videoSources[0]['url']
    } catch (e) {
        if (e instanceof TypeError) {
            return null
        } else {
            throw e;
        }
    }
}

function getMaximumBitrate(videoSources) {
    //Copy: the variants array belongs to X's own data (it is the page's
    //response object when called from inject.js), so never sort it in place.
    //Prefer MP4 over the HLS playlist, which has no bitrate.
    const mp4 = videoSources.filter(v => v.content_type === 'video/mp4')
    const candidates = [...(mp4.length ? mp4 : videoSources)]
    candidates.sort(sortByBitrate)
    return candidates[0]['url']
}

function refineImageSourceParams(src) {
    const url = new URL(src);
    const searchParams = new URLSearchParams(url);
    searchParams.set('name', 'orig')
    url.search = searchParams

    return url.toString()
}

//Tweet id of a GraphQL tweet object: rest_id in X's Dec 2026 schema,
//legacy.id_str in the older one.
function tweetIdOf(tweet) {
    return tweet?.rest_id || tweet?.legacy?.id_str || null
}

//Media of a GraphQL tweet object, wherever X put it: media_entities2 (Dec 2026
//schema), legacy.extended_entities.media (older schema) or a unified card.
function tweetMediaOf(tweet) {
    if (tweet?.media_entities2?.length) {
        return tweet.media_entities2
    }
    if (tweet?.legacy?.extended_entities?.media?.length) {
        return tweet.legacy.extended_entities.media
    }
    return unifiedCardMedia(tweet?.card)
}

//Finds every tweet with media in a GraphQL response, with the id of the tweet
//quoting it when it is a quoted tweet. Tweets are recognised by what they
//contain, not by a fixed depth below the media keys: X moved media from
//legacy.extended_entities.media to media_entities2 (one level shallower), which
//silently broke the old depth-based lookup and every interception with it.
function collectMediaTweets(root) {
    const found = []
    const seen = new WeakSet()

    const walk = (node, quotedBy) => {
        if (!node || typeof node !== 'object' || seen.has(node)) {
            return
        }
        seen.add(node)

        if (Array.isArray(node)) {
            for (const item of node) walk(item, quotedBy)
            return
        }

        const id = tweetIdOf(node)
        const isTweet = !!id && (node.__typename === 'Tweet' ||
            Array.isArray(node.media_entities2) || !!node.legacy?.extended_entities)
        if (isTweet && tweetMediaOf(node).length) {
            found.push({ tweet: node, referencedBy: quotedBy })
        }

        for (const [key, value] of Object.entries(node)) {
            if (isTweet) {
                const quoted = key === 'quoted_tweet_results' || key === 'quoted_status_result'
                walk(value, quoted ? id : undefined)
            } else {
                walk(value, quotedBy)
            }
        }
    }

    walk(root, undefined)
    return found
}

//One tweet media entity -> the download message the background expects, or
//null when it can't be downloaded (unknown type, or a partial copy of a video
//without video_info, which X sends alongside the full one).
function mediaToDownload(media, readableFilename, tweetId, referencedBy) {
    let type, url
    if (media?.type === 'photo') {
        type = 'image'
        url = media.media_url_https && refineImageSourceParams(media.media_url_https)
    } else if (media?.type === 'video' || media?.type === 'animated_gif') {
        type = media.type === 'video' ? 'video' : 'gif'
        const variants = media.video_info?.variants
        url = variants?.length ? getMaximumBitrate(variants) : null
    }
    if (!type || !url) {
        return null
    }
    return { type, url, readableFilename, tweetId, referencedBy }
}

//Accepts collectMediaTweets() entries ({ tweet, referencedBy }) or bare tweet
//objects. When the same tweet appears more than once in a response (X sends a
//full and a partial copy), the copy yielding the most downloadable media wins.
function extractMedias(entries) {
    const byTweet = new Map()

    for (const entry of entries) {
        const tweet = entry?.tweet || entry
        const tweetId = tweetIdOf(tweet)
        if (!tweetId) continue

        const mediaArr = tweetMediaOf(tweet)
        const userResult = tweet.core?.user_results?.result
        const screenName = userResult?.core?.screen_name || userResult?.legacy?.screen_name || 'unknown'
        const referencedBy = entry?.referencedBy ?? tweet.referencedBy

        const medias = mediaArr.map((media, index) => mediaToDownload(media,
            mediaArr.length === 1 ? `${screenName}-${tweetId}` : `${screenName}-${tweetId}-${index + 1}`,
            tweetId, referencedBy)).filter(Boolean)

        const previous = byTweet.get(tweetId)
        if (!previous || medias.length > previous.length) {
            byTweet.set(tweetId, medias)
        }
    }

    return [...byTweet.values()].flat()
}

//Token expected by cdn.syndication.twimg.com, derived purely from the tweet
//id (same scheme Twitter's own embed/oEmbed widgets use). Lets us read a
//public tweet's media without an internal, rotating GraphQL query id or login.
function syndicationToken(id) {
    return ((Number(id) / 1e15) * Math.PI)
        .toString(6 ** 2)
        .replace(/(0+|\.)/g, '')
}

//On-demand media fetch via the public syndication endpoint. Used as a fallback
//when a tweet's media was never intercepted (common in the timeline for tweets
//present before the interceptor was active). Unlike the internal GraphQL path,
//this does not depend on a hardcoded query id that Twitter periodically rotates.
//Media of a "unified card" (video/image + website or app). X ships the card as
//a JSON *string* in binding_values.unified_card.string_value whose
//media_entities have the same shape as normal tweet media (type, media_url_https,
//video_info.variants). Accepts the syndication shape (binding_values is an
//object) and the GraphQL one (card.legacy.binding_values is a key/value list).
//Returns the media in the card's display order, or [] if there are none.
function unifiedCardMedia(card) {
    let bindings = card?.binding_values || card?.legacy?.binding_values
    if (Array.isArray(bindings)) {
        bindings = Object.fromEntries(bindings.map(b => [b.key, b.value]))
    }
    const raw = bindings?.unified_card?.string_value
    if (!raw) {
        return []
    }

    let unified
    try {
        unified = JSON.parse(raw)
    } catch (e) {
        return []
    }
    const entities = unified.media_entities || {}

    const ids = []
    for (const name of unified.components || []) {
        const data = unified.component_objects?.[name]?.data || {}
        if (data.id) ids.push(data.id)
        for (const item of data.media_list || []) {
            if (item?.id) ids.push(item.id)
        }
    }
    const ordered = [...new Set(ids)].filter(id => entities[id])
    return (ordered.length ? ordered : Object.keys(entities)).map(id => entities[id])
}

//Logged in, X's web app (Dec 2026, TanStack Start) server-renders the tweet
//page: the tweet arrives inside the HTML, as GraphQL-shaped JSON held in
//JavaScript string literals of inline <script data-tsr-stream-part> tags, and
//no TweetDetail request is ever made, so there is nothing to intercept. The
//scripts are removed after hydration, so the page has to be fetched again.

const EMBEDDED_MEDIA_KEYS = ['media_entities2', 'extended_entities']

//Undoes JavaScript string-literal escapes (\", \\, \n, \uXXXX, \u{X}, \xXX).
function decodeJsString(body) {
    return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/g, (match, esc) => {
        if (esc[0] === 'u' && esc.length > 1) {
            return esc[1] === '{'
                ? String.fromCodePoint(parseInt(esc.slice(2, -1), 16))
                : String.fromCharCode(parseInt(esc.slice(1), 16))
        }
        if (esc[0] === 'x' && esc.length === 3) {
            return String.fromCharCode(parseInt(esc.slice(1), 16))
        }
        const simple = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '', '\r': '', '\r\n': '' }
        return esc in simple ? simple[esc] : esc
    })
}

//Bodies (still escaped) of the quoted string literals in a piece of JavaScript.
function jsStringLiterals(code) {
    const literals = []
    for (let i = 0; i < code.length; i++) {
        const quote = code[i]
        if (quote !== '"' && quote !== "'" && quote !== '`') continue
        let j = i + 1
        while (j < code.length && code[j] !== quote) {
            j += code[j] === '\\' ? 2 : 1
        }
        literals.push(code.slice(i + 1, j))
        i = j
    }
    return literals
}

//Top-level balanced {...} blocks of a text that parse as JSON.
function balancedJsonObjects(text) {
    const found = []
    let depth = 0, start = -1, inString = false
    for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (inString) {
            if (c === '\\') i++
            else if (c === '"') inString = false
        } else if (c === '"') {
            inString = depth > 0
        } else if (c === '{') {
            if (depth++ === 0) start = i
        } else if (c === '}' && depth > 0 && --depth === 0) {
            try {
                found.push(JSON.parse(text.slice(start, i + 1)))
            } catch (e) {
                //not JSON (e.g. a JavaScript block): ignore
            }
        }
    }
    return found
}

//Every JSON value carrying tweet media found in a page's inline scripts.
function extractEmbeddedJson(html, depth = 0) {
    const results = []
    const mentionsMedia = text => EMBEDDED_MEDIA_KEYS.some(key => text.includes(key))
    const scripts = depth === 0
        ? [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1])
        : [html]

    for (const script of scripts) {
        if (!mentionsMedia(script)) continue
        for (const literal of jsStringLiterals(script)) {
            if (!mentionsMedia(literal)) continue
            const text = decodeJsString(literal)
            try {
                results.push(JSON.parse(text))
                continue
            } catch (e) {
                //a fragment, or JavaScript wrapping more literals
            }
            const objects = balancedJsonObjects(text).filter(o => mentionsMedia(JSON.stringify(o)))
            if (objects.length) {
                results.push(...objects)
            } else if (depth < 3) {
                results.push(...extractEmbeddedJson(text, depth + 1))
            }
        }
    }
    return results
}

//Media of tweet `id` (or of the tweet it quotes) in a server-rendered page.
function extractEmbeddedMedia(html, id) {
    const entries = extractEmbeddedJson(html).flatMap(json => collectMediaTweets(json))
    return extractMedias(entries).filter(media => media.tweetId === id || media.referencedBy === id)
}

//Fetches the tweet's own page with the user's session and reads the media from
//the server-rendered data. Uses the page's fetch (content.fetch in a Firefox
//content script) so the request carries the user's x.com cookies.
async function extractPageMedia(id) {
    const pageFetch = (typeof content !== 'undefined' && content && typeof content.fetch === 'function')
        ? content.fetch.bind(content)
        : fetch
    const response = await pageFetch(`${location.origin}/i/status/${id}`, { credentials: 'include' })
    if (!response.ok) {
        throw { status: response.status, statusText: response.statusText }
    }
    return extractEmbeddedMedia(await response.text(), id)
}

async function extractSyndicationMedia(id) {
    const token = syndicationToken(id)
    const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`

    const response = await fetch(url, { credentials: 'omit' })
    if (!response.ok) {
        throw { status: response.status, statusText: response.statusText }
    }

    const data = await response.json()
    const screenName = data?.user?.screen_name || 'unknown'
    //Media attached through a card (e.g. "video + website" posts) is not in
    //mediaDetails, so the click found nothing: read it from the card instead.
    const mediaArr = data?.mediaDetails?.length ? data.mediaDetails : unifiedCardMedia(data?.card)

    return mediaArr.map((media, index) => mediaToDownload(media,
        mediaArr.length === 1 ? `${screenName}-${id}` : `${screenName}-${id}-${index + 1}`,
        id, undefined)).filter(Boolean)
}

async function extractGraphQlMedia(id, token) {
    try {
        const jsonResponse = await archiveTweetDetailJson(id, token)
        const tweetResults = jsonResponse["data"]["threaded_conversation_with_injections_v2"]["instructions"][0]["entries"]
        const targetTweet = tweetResults.find((tweet) => tweet.entryId.includes(id))["content"]["itemContent"]["tweet_results"]["result"];

        let tweets = [targetTweet]

        if (targetTweet.hasOwnProperty('quoted_status_result')) {
            tweets.push(targetTweet['quoted_status_result']['result'])
        }

        tweets = tweets.map(tweet => {
            return !!tweet.tweet ? tweet.tweet : tweet
        })

        const medias = tweets.filter(tweet => !!tweet?.legacy?.extended_entities?.media).map(tweet => {
            const userResult = tweet.core.user_results.result
            const screenName = userResult.core?.screen_name || userResult.legacy?.screen_name
            const tweetId = tweet.legacy.id_str
            const medias = tweet.legacy.extended_entities.media

            return medias.map((media, index) => {
                const filename = medias.length === 1
                    ? `${screenName}-${tweetId}`
                    : `${screenName}-${tweetId}-${index + 1}`


                return {
                    ...media,
                    readableFilename: filename
                }
            })

        }).flat()

        return medias.map((media) => {
            let url = null
            if (media.type == 'photo') {
                return { type: 'image', url: refineImageSourceParams(media.media_url_https), readableFilename: media.readableFilename }
            } else if (media.type == 'video') {
                return { type: 'video', url: getMaximumBitrate(media.video_info.variants), readableFilename: media.readableFilename }
            } else if (media.type == 'animated_gif') {
                return { type: 'gif', url: getMaximumBitrate(media.video_info.variants), readableFilename: media.readableFilename }
            }
        })
    } catch (e) {
        throw e
    }
}

async function archiveTweetDetailJson(id, token) {
    let tweetDetailUrl = `https://${window.location.hostname}/i/api/graphql/-Ls3CrSQNo2fRKH6i6Na1A/TweetDetail?variables=%7B%22focalTweetId%22%3A%22${id}%22%2C%22with_rux_injections%22%3Afalse%2C%22includePromotedContent%22%3Atrue%2C%22withCommunity%22%3Atrue%2C%22withQuickPromoteEligibilityTweetFields%22%3Atrue%2C%22withBirdwatchNotes%22%3Atrue%2C%22withVoice%22%3Atrue%2C%22withV2Timeline%22%3Atrue%7D&features=%7B%22rweb_lists_timeline_redesign_enabled%22%3Atrue%2C%22responsive_web_graphql_exclude_directive_enabled%22%3Atrue%2C%22verified_phone_label_enabled%22%3Afalse%2C%22creator_subscriptions_tweet_preview_api_enabled%22%3Atrue%2C%22responsive_web_graphql_timeline_navigation_enabled%22%3Atrue%2C%22responsive_web_graphql_skip_user_profile_image_extensions_enabled%22%3Afalse%2C%22tweetypie_unmention_optimization_enabled%22%3Atrue%2C%22responsive_web_edit_tweet_api_enabled%22%3Atrue%2C%22graphql_is_translatable_rweb_tweet_is_translatable_enabled%22%3Atrue%2C%22view_counts_everywhere_api_enabled%22%3Atrue%2C%22longform_notetweets_consumption_enabled%22%3Atrue%2C%22responsive_web_twitter_article_tweet_consumption_enabled%22%3Afalse%2C%22tweet_awards_web_tipping_enabled%22%3Afalse%2C%22freedom_of_speech_not_reach_fetch_enabled%22%3Atrue%2C%22standardized_nudges_misinfo%22%3Atrue%2C%22tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled%22%3Atrue%2C%22longform_notetweets_rich_text_read_enabled%22%3Atrue%2C%22longform_notetweets_inline_media_enabled%22%3Atrue%2C%22responsive_web_media_download_video_enabled%22%3Afalse%2C%22responsive_web_enhance_cards_enabled%22%3Afalse%7D&fieldToggles=%7B%22withAuxiliaryUserLabels%22%3Afalse%2C%22withArticleRichContentState%22%3Afalse%7D`

    const response = await fetch(tweetDetailUrl, {
        "credentials": "include",
        "headers": {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/115.0",
            "Accept": "*/*",
            "Accept-Language": "ko-KR,ko;q=0.8,en-US;q=0.5,en;q=0.3",
            "content-type": "application/json",
            "x-twitter-auth-type": "OAuth2Session",
            "x-csrf-token": token,
            "x-twitter-client-language": "ko",
            "x-twitter-active-user": "yes",
            "X-Client-Transaction-Id": "NzRMqdd3tuyaOaNVwIUt8B2lkDXpa9LFoDd8b4qm19wGAPlc5MmznuiuWvZwPq1lzUQZYgAE+nthOir1ViJ1D9Sjz59h",
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "same-origin",
            "authorization": "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA"
        },
        "referrer": "https://twitter.com/Sanghai83780Kim/status/1679624508293140480",
        "method": "GET",
        "mode": "cors"
    });

    return await response.json()
}

const sortByBitrate = (a, b) => {
    const bitrateA = a.bitrate || 0;
    const bitrateB = b.bitrate || 0;

    return bitrateB - bitrateA;
}

async function processComplexMp4Video(id, readableName, token) {
    var pageUrl = "https://api.twitter.com/1.1/statuses/show.json?include_profile_interstitial_type=1&include_blocking=1&include_blocked_by=1&include_followed_by=1&include_want_retweets=1&include_mute_edge=1&include_can_dm=1&skip_status=1&cards_platform=Web-12&include_cards=1&include_ext_alt_text=true&include_reply_count=1&tweet_mode=extended&trim_user=false&include_ext_media_color=true&id=" + id
    var mp4Url = await getMp4Url(pageUrl, token)

    downloadMp4Video(mp4Url, readableName)
}

function processImageDownload(src, readableName) {
    browser.runtime.sendMessage({
        type: 'image',
        readableName: readableName,
        url: src
    })
}

function getMp4Url(url, token) {
    return new Promise((resolve, reject) => {
        var init = {
            origin: 'https://mobile.twitter.com',
            headers: {
                "Accept": '*/*',
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:62.0) Gecko/20100101 Firefox/62.0",
                "authorization": "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA",
                "x-csrf-token": token,
            },
            credentials: 'include',
            referrer: 'https://mobile.twitter.com'
        }

        fetch(url, init)
            .then((response) => {
                if (response.status == 200) {
                    response.json().then((json) => {
                        let mp4Variants = (json.extended_entities || json.quoted_status.extended_entities).media[0].video_info.variants.filter(variant => variant.content_type === 'video/mp4')
                        mp4Variants = mp4Variants.sort((a, b) => (b.bitrate - a.bitrate))

                        let url = ''
                        if (mp4Variants.length) {
                            url = mp4Variants[0].url
                        }
                        resolve(url)
                    })
                } else {
                    reject({
                        status: response.status,
                        statusText: response.statusText
                    })
                }
            })
            .catch((err) => {
                reject({
                    error: err
                })
            })
    })
}

function getPlaylistUrl(url, token) {
    return new Promise((resolve, reject) => {
        var init = {
            method: 'GET',
            mode: 'cors',
            origin: 'https://twitter.com',
            headers: {
                "Accept": '*/*',
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:62.0) Gecko/20100101 Firefox/62.0",
                "authorization": "Bearer AAAAAAAAAAAAAAAAAAAAAPYXBAAAAAAACLXUNDekMxqa8h%2F40K4moUkGsoc%3DTYfbDKbT3jJPCEVnMYqilB28NHfOPqkca3qaAxGfsyKCs0wRbw",
                "x-csrf-token": token,
            },
            credentials: 'include',
            referrer: 'https://twitter.com'
        }

        fetch(url, init)
            .then((response) => {
                if (response.status == 200) {
                    response.json().then((data) => {
                        var platlistUrl = data["track"]["playbackUrl"]
                        resolve(platlistUrl)
                    })
                } else {
                    reject({
                        status: response.status,
                        statusText: response.statusText
                    })
                }
            })
            .catch((err) => {
                reject({
                    error: err
                })
            })
    })
}

function getMaximumBandwidthPlaylist(url) {
    return new Promise((resolve, reject) => {
        fetch(url)
            .then(
                (response) => {
                    if (response.status == 200) {
                        response.text().then((text) => {
                            resolve(findMaxBandwidthSource(text))
                        })
                    } else {
                        reject({
                            status: response.status,
                            statusText: response.statusText
                        })
                    }
                }
            )
            .catch((err) => {
                reject({
                    error: err
                })
            })
    })
}

function getVideoFileUrls(url) {
    return new Promise((resolve, reject) => {
        fetch(url)
            .then(
                (response) => {
                    if (response.status == 200) {
                        response.text().then((text) => {
                            resolve(parseVideoUrls(text))
                        })
                    } else {
                        reject({
                            status: response.status,
                            statusText: response.statusText
                        })
                    }
                }
            )
            .catch((err) => {
                reject({
                    error: err
                })
            })
    })

}

async function accumTsFragment(videoUrls) {
    var videoBuffer = new Uint8Array(0)

    for (var i in videoUrls) {
        var fragment = await downloadTsFragment(videoUrls[i])
        videoBuffer = mergeFragment(videoBuffer, fragment)
    }

    return videoBuffer
}

function downloadTsFragment(urlTs) {
    return new Promise((resolve, reject) => {
        fetch(urlTs)
            .then((response) => response.arrayBuffer())
            .then((buffer) => {
                resolve(buffer)
            })
            .catch((err) => {
                reject({
                    error: err
                })
            })
    })
}

function mergeFragment(buffer, fragment) {
    var now = new Uint8Array(fragment)
    var prev = new Uint8Array(buffer)

    var merged = new Uint8Array(now.length + prev.length)
    merged.set(prev)
    merged.set(now, prev.length)

    return merged
}

function downloadTsVideo(data, tsFilename, readableName) {
    browser.storage.sync.get({
        spcificPathName: false,
        readableName: true
    }).then((items) => {
        var blob = new Blob([data], {
            type: 'video/mp2t'
        })
        var url = URL.createObjectURL(blob)

        let options = {
            url: url,
            saveAs: items.spcificPathName,
            filename: tsFilename + ".ts"
        }

        if (items.readableName) {
            options.filename = readableName + '.ts'
        }

        browser.downloads.download(options)
    })
}

function fileExtension(url) {
    const splited = url.split('.')
    return splited[splited.length - 1].split('?')[0]
}

function downloadMp4Video({ url, readableFilename }) {
    browser.storage.sync.get({
        spcificPathName: false,
        readableName: true
    }).then((items) => {
        let options = {
            url: url,
            saveAs: items.spcificPathName
        }

        if (items.readableName) {
            options.filename = readableFilename + '.' + fileExtension(url)
        }

        browser.downloads.download(options)
    })
}

function downloadImage({ url, readableFilename }) {
    browser.storage.sync.get({
        spcificPathName: false,
        readableName: true
    }).then((items) => {
        const uploadedImageQuery = /https:\/\/pbs.twimg.com\/media\/(.*)?\?.*/g
        const fileNameRegex = /([^/\\&\?]+)(\.\w{2,4})(?=([\?&].*$|$))/

        const nameMatches = uploadedImageQuery.exec(url)
        const filenameMatches = fileNameRegex.exec(url)

        let options = {
            url: url,
            saveAs: items.spcificPathName
        }

        let filename = 'no_title'
        const format = filenameMatches[2] || ".jpg"

        if (nameMatches.length) {
            filename = nameMatches[1]
        }

        if (!!items.readableName) {
            if (!!chrome.downloads.onDeterminingFilename) {
                readableNameList[`${filename}`] = `${readableFilename}${format} `

                if (!!chrome.downloads.onDeterminingFilename && !isRenamerActivated()) {
                    chrome.downloads.onDeterminingFilename.addListener(chromeDownloadRenamer)
                }
            }
            filename = readableFilename
        }

        if (filenameMatches.length) {
            options.filename = `${filename}${format}`
        }

        browser.downloads.download(options)
            .then((_downloadItem) => {
                if (!!chrome.downloads.onDeterminingFilename) {
                    if (!Object.keys(readableNameList).length) {
                        chrome.downloads.onDeterminingFilename.removeListener(chromeDownloadRenamer)
                    }
                }
            })
    })
}

function getCookie(cname) {
    var name = cname + "="
    var decodedCookie = decodeURIComponent(document.cookie)
    var ca = decodedCookie.split(';')
    for (var i = 0; i < ca.length; i++) {
        var c = ca[i]
        while (c.charAt(0) == ' ') {
            c = c.substring(1)
        }
        if (c.indexOf(name) == 0) {
            return c.substring(name.length, c.length)
        }
    }
    return ""
}

function findMaxBandwidthSource(string) {
    var stringsSplited = string.split("#")
    var arrBandwidth = []
    for (var i in stringsSplited) {
        var bandwidth = findBandwidth(stringsSplited[i])
        if (bandwidth > 0) {
            arrBandwidth.push(bandwidth)
        }
    }

    var bandwidthMax = Math.max.apply(null, arrBandwidth)
    for (var i in stringsSplited) {
        if (bandwidthMax == findBandwidth(stringsSplited[i])) {
            return findPlaylistSource(stringsSplited[i])
        }
    }
    return ""
}

function findBandwidth(sourcePlaylist) {
    var stringsSplited = sourcePlaylist.split(/:|,/)
    for (var i in stringsSplited) {
        if (stringsSplited[i].search("BANDWIDTH") == 0) {
            return Number(stringsSplited[i].split("=")[1])
        }
    }
    return -1
}

function findPlaylistSource(sourcePlaylist) {
    var stringsSplited = sourcePlaylist.split("\n")
    for (var i in stringsSplited) {
        if (((stringsSplited[i].search("ext_tw_video") > 0) || (stringsSplited[i].search("amplify_video") > 0)) && (stringsSplited[i].search("m3u8") > 0)) {
            return "https://video.twimg.com" + stringsSplited[i]
        }
    }
    return ""
}

function parseVideoUrls(string) {
    var stringsSplited = string.split("#")
    var arrPlaylist = []
    for (var i in stringsSplited) {
        if ((stringsSplited[i].search("ext_tw_video") > 0) || (stringsSplited[i].search("amplify_video") > 0)) {
            arrPlaylist.push("https://video.twimg.com" + stringsSplited[i].split("\n")[1])
        }
    }
    return arrPlaylist
}

function isRenamerActivated() {
    return chrome.downloads.onDeterminingFilename.hasListener(chromeDownloadRenamer)
}
