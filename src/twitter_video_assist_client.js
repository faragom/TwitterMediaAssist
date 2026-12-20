const downloadButton = '<div class="ProfileTweet-action tva_download_action"><button class="ProfileTweet-actionButton u-textUserColorHover js-actionButton tva_js_download" type="button"><div class="IconContainer js-tooltip" data-original-title="Video Download"><span class="Icon Icon--medium tva_download_icon"></span><span class="u-hiddenVisually"></span></div></button></div>'
const progressPopup = '<div class="stream-item tva_ext_container tva_hide" aria-live="polite"><div class="tva_ext_spinner"><div class="tva_spinner"></div></div><div class="tva_ext_text_box"><p class="tva_ext_text">GIF Converting...</p></div></div>'
const downloadIcon = '<g xmlns="http://www.w3.org/2000/svg"><path d="M 21 15 L 20.98 18.51 C 20.98 19.89 19.86 21 18.48 21 L 5.5 21 C 4.11 21 3 19.88 3 18.5 L 3 15 L 5 15 L 5 18.5 C 5 18.78 5.22 19 5.5 19 L 18.48 19 C 18.76 19 18.98 18.78 18.98 18.5 L 19 15 L 21 15 Z M 12 16 L 17.7 10.3 L 16.29 8.88 L 13 12.18 L 13 2.59 L 11 2.59 L 11 12.18 L 7.7 8.88 L 6.29 10.3 L 12 16 Z" style=""/></g>'
const reactProgressPopup = '<div class="tva-react-spinner-wrapper"><div class="tva_spinner tva_spinner_old"></div><span class="css-901oao css-16my406 r-1qd0xha r-ad9z0x r-bcqeeo r-qvutc0">GIFing...</span></div>'

const modalCalss = 'div[aria-modal="true"]'

const targetNode = document.body
const config = { childList: true, subtree: true }

const callback = function (mutationsList, observer) {
    let changed = false
    for (const mutation of mutationsList) {
        if (mutation.type === 'childList') {
            changed = true
            mutation.addedNodes.forEach(node => {
                injectAdditionalDownloadButtons(node)
            })
        }
    }
    if (changed) {
        scheduleRescan()
    }
}

//X's React often redraws a tweet's action bar after we injected (hydration on
//page load, re-renders), dropping our foreign node. Only nodes *inside* the
//bar are added then, never a new <article>, so the per-node path above did not
//re-inject and the button flashed and disappeared. After the DOM settles, sweep
//all tweets and restore any missing button. Once every button is present the
//sweep changes nothing, so it does not feed itself. Throttled, not debounced:
//X's DOM can keep changing (players, counters), which would starve a debounce.
const MEDIA_HINT = 'img[src*="pbs.twimg.com/media"], img[src*="video_thumb"], video'
let rescanTimer = null
function scheduleRescan() {
    if (rescanTimer) {
        return
    }
    rescanTimer = setTimeout(() => {
        rescanTimer = null
        for (const article of document.querySelectorAll('article')) {
            if (article.parentElement && article.parentElement.closest('article')) {
                continue //quoted tweet: handled through its outer article
            }
            if (!article.querySelector('div[role="group"] .tva-download-icon') && article.querySelector(MEDIA_HINT)) {
                analysisDom(article)
            }
        }
    }, 150)
}

const observer = new MutationObserver(callback)
observer.observe(targetNode, config)

$(document).on({
    mouseenter: function (e) {
        $(e.currentTarget).find('svg').prev().addClass('r-zv2cs0')
        $(e.currentTarget).find('svg').prev().parent().parent().removeClass('r-111h2gw')
        $(e.currentTarget).find('svg').prev().parent().parent().addClass('r-13gxpu9')
    },
    mouseleave: function (e) {
        $(e.currentTarget).find('svg').prev().removeClass('r-zv2cs0')
        $(e.currentTarget).find('svg').prev().parent().parent().addClass('r-111h2gw')
        $(e.currentTarget).find('svg').prev().parent().parent().removeClass('r-13gxpu9')
    }
}, ".tva-download-icon")

let hideViewCount = false
browser.runtime.onMessage.addListener(processRequest)
browser.storage.sync.get({ hideViewCount: true }).then((items) => {
    hideViewCount = items.hideViewCount
})

function initialize() {
    $(".tweet").each(function () {
        injectDownloadButton(this)
    })
    $("body").append(progressPopup)
    $(".tva_ext_container").css("z-index", getMaximumZindex() + 1)
}

//A quoted tweet is rendered as an <article> NESTED inside the quoting tweet's
//<article>. The action bar and the permalink belong to the outermost one.
function outerArticle(el) {
    let article = $(el).closest('article')
    while (article.length && article.parent().closest('article').length) {
        article = article.parent().closest('article')
    }
    return article
}

function injectAdditionalDownloadButtons(insertedElement) {
    //Text and comment nodes have no outerHTML (hasMedia() threw on them).
    if (insertedElement.nodeType !== Node.ELEMENT_NODE) {
        return
    }
    //addBack: the inserted node may itself be the tweet. Without it, a tweet
    //containing a quoted tweet only had the nested (quoted) article analysed,
    //so its own button waited for the delayed sweep.
    const tweets = $(insertedElement).find('article').addBack('article')

    if (tweets.length) {
        tweets.each((index, element) => {
            analysisDom(element)
        })
    } else {
        analysisDom(insertedElement)
    }

    $(insertedElement).find('.AdaptiveMedia-video').each(function () {
        injectDownloadButton(this)
    })
}

function hasMedia(element) {
    const isImage = element.outerHTML.includes('pbs.twimg.com/media')
    const isVideo = $(element).html().includes('video')

    return isImage || isVideo
}

function analysisDom(content) {
    if (hideViewCount) {
        removeStatIcon(content)
    }

    if (hasMedia(content)) {
        injectReactDownloadButton(content)
    }
}

function injectReactModalDownloadButton(modal) {
    if (modal.find('div[role="group"] div.tva-modal-download-icon').length) {
        return
    }

    const modalGroups = modal.find('div[role="group"]')
    if (isEngagementLayout(modalGroups)) {
        const group = $(modalGroups[modalGroups.length - 1])
        const download = buildEngagementDownloadButton(group, 'tva-modal-download-icon')
        if (download) {
            download.click(modalCalss, downloadMediaObject)
            group.append(download)
        }
        return
    }

    var icon = modal.find('div[role="group"] div:nth-child(4)')

    icon.after(icon.clone())

    var download = icon.next()
    download.addClass('tva-modal-download-icon')
    download.children('div:first-child').data('testid', 'download')
    download.children('div:first-child').attr('aria-label', 'Media Download')
    download.find('svg').html(downloadIcon)
    download.click(modalCalss, downloadMediaObject)

    icon.attr('class', icon.prev().attr('class'))
}

//True when the action bar uses X's Dec 2026 markup (utility classes and
//button[data-engagement-action] instead of css-*/r-* classes and data-testid).
function isEngagementLayout(iconsGroups) {
    return $(iconsGroups).find('button[data-engagement-action], [data-engagement-action] > button').length > 0
}

//Builds a standalone download item for the new action bar. It clones ONE of
//X's own buttons (share, the closest match visually) for its look, strips
//everything that ties it to X's behaviour (ids, menu/tooltip hooks, counts) and
//swaps the icon. The clone carries no React handlers, so only ours run.
function buildEngagementDownloadButton(group, markerClass) {
    let template = group.find('button[data-engagement-action="share"]').first()
    if (!template.length) {
        template = group.find('button.x-engagement-button').last()
    }
    if (!template.length) {
        return null
    }

    const button = template.clone()
    for (const attr of ['id', 'data-engagement-action', 'aria-haspopup', 'aria-expanded',
        'aria-pressed', 'data-slot', 'data-base-ui-tooltip-trigger', 'disabled', 'aria-disabled']) {
        button.removeAttr(attr)
    }
    button.attr({ type: 'button', 'aria-label': 'Media Download', title: 'Media Download' })

    const svg = button.find('svg').first()
    svg.siblings().remove() //drop any count label
    svg.html(downloadIcon)

    const wrapper = $('<div class="flex shrink-0 items-center"></div>')
    wrapper.addClass(markerClass)
    wrapper.append(button)
    return wrapper
}

function removeStatIcon(content) {
    const tweet = outerArticle(content)
    const iconsGroups = tweet.find('div[role="group"]')

    //New layout: hide (not remove) the view-count item, so React's own DOM
    //bookkeeping for the action bar stays intact.
    iconsGroups.find('use[href="#icon-bar-chart"]').each(function () {
        $(this).closest('div[role="group"] > div').css('display', 'none')
    })

    const dateStatLabel = tweet.find('div.css-1dbjc4n.r-1d09ksm.r-1471scf.r-18u37iz.r-1wbh5a2')

    for (const groupElement of iconsGroups) {
        const group = $(groupElement)
        const statIcon = group.find('path[d="M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z"]')
        statIcon.parents('div.css-1dbjc4n.r-18u37iz.r-1h0z5md').remove()
    }

    if (dateStatLabel.length > 0) {
        dateStatLabel.children('div.r-1q142lx.r-s1qlax').remove()
        dateStatLabel.children('div.r-1nao33i').remove()
    }
}

function injectReactDownloadButton(target) {
    var tweet = outerArticle(target)

    if (!tweet.length) {
        const modal = $(target).closest(modalCalss)
        injectReactModalDownloadButton(modal)
        return
    }

    if (tweet.find('div[role="group"] div.tva-download-icon').length) {
        return
    }

    const iconsGroups = tweet.find('div[role="group"]')

    //X redesign (Dec 2026): the action bar is built from
    //button[data-engagement-action] and its last item now wraps bookmark AND
    //share together, so cloning it produced two broken download icons.
    if (isEngagementLayout(iconsGroups)) {
        const group = $(iconsGroups[iconsGroups.length - 1])
        const download = buildEngagementDownloadButton(group, 'tva-download-icon')
        if (download) {
            download.click('article', downloadMediaObject)
            group.append(download)
        }
        return
    }

    const lastIcon = $(iconsGroups[iconsGroups.length - 1]).children('div:last-child')
    const download = lastIcon.clone()
    lastIcon.addClass('r-13awgt0 r-18u37iz r-1h0z5md')

    download.addClass('tva-download-icon')
    download.children('div:first-child').data('testid', 'download')
    download.children('div:first-child').attr('aria-label', 'Media Download')
    download.find('svg').html(downloadIcon)
    download.click('article', downloadMediaObject)

    const button = download.find('div > button');
    if (button) {
        button.removeAttr('aria-disabled');
        button.removeAttr('disabled');
        button.removeClass();
        button.addClass("css-175oi2r r-1777fci r-bt1l66 r-bztko3 r-lrvibr r-1loqt21 r-1ny4l3l")
    }
    
    lastIcon.after(download)
}

function injectDownloadButton(target) {
    var tweet = $(target).closest('.tweet')
    if (!isVideoExist(tweet)) {
        return
    }

    if (isVideoDownloadButton(tweet)) {
        return
    }

    var favIcon = $(tweet).find('div.ProfileTweet-action--favorite')[0]
    $(favIcon).after(downloadButton)
    $(favIcon).siblings(".tva_download_action").find('button.tva_js_download').click('.tweet', downloadMediaObject)
}

function indexOfMedia(selector, originalIndex, totalCount) {
    if (selector === modalCalss) {
        const splited = window.location.pathname.split('/')

        return Number(splited[splited.length - 1]);
    } else if (totalCount === 1) {
        return 0;
    }
    return originalIndex + 1;
}

async function downloadMediaObject(event) {

    event.stopPropagation()
    event.preventDefault()

    const tweetSelector = event.data

    const tweet = $(event.currentTarget).closest(tweetSelector)

    const sessionData = JSON.parse(sessionStorage.getItem('rectifying@gmail.com') || '[]');

    const mainTweetId = extractMainTweetId(tweet);

    const relatedMedia = sessionData.filter(media =>
        media.tweetId === mainTweetId ||
        media.referencedBy === mainTweetId
    );

    //the same media can be intercepted more than once (on a video post page the
    //video player requests its own config, producing a duplicate entry whose URL
    //only differs by a query param such as ?tag=, so the URL-based dedup in
    //inject.js misses it). Without this, the media was downloaded twice at once.
    //Deduplicate by a stable per-media identity before dispatching the download.
    const seen = new Set();
    const uniqueMedia = relatedMedia.filter(media => {
        const key = media.readableFilename
            ? `${media.type}:${media.readableFilename}`
            : (media.url || JSON.stringify(media));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    if (uniqueMedia.length) {
        uniqueMedia.forEach(media => {
            browser.runtime.sendMessage(media);
        });
        return;
    }

    //Fallback: nothing was captured for this tweet, so the click would otherwise
    //do nothing until the user reloaded the page (or, in the timeline, opened the
    //post in a new tab). This happens when Twitter served the tweet from cache or
    //rendered it before inject.js installed its interceptor, so no response was
    //seen. Fetch the tweet media on demand so the button works on the first click.
    if (!mainTweetId) {
        return;
    }

    let medias = [];

    //Primary fallback: the tweet's own page. Logged in, X server-renders the
    //tweet into the HTML and never requests it over GraphQL, so interception
    //sees nothing; the page carries the same GraphQL-shaped data.
    try {
        medias = await extractPageMedia(mainTweetId);
    } catch (e) {
        console.warn('[Twitter Media Assist] page fallback failed', e);
    }

    //Next: the public syndication endpoint (answering 403 for every tweet
    //since Dec 2026; kept in case it comes back). It needs no login and no
    //internal GraphQL query id (which Twitter rotates and would otherwise go
    //stale), so it is the reliable path for public tweets in the timeline.
    if (!medias.length) try {
        medias = await extractSyndicationMedia(mainTweetId);
    } catch (e) {
        console.warn('[Twitter Media Assist] syndication fallback failed', e);
    }

    //Secondary fallback: the internal GraphQL path, for tweets the syndication
    //endpoint won't serve (e.g. login-gated), reusing the page's own session.
    if (!medias.length) {
        try {
            medias = await extractGraphQlMedia(mainTweetId, getCookie('ct0')) || [];
        } catch (e) {
            console.warn('[Twitter Media Assist] graphql fallback failed', e);
        }
    }

    medias = medias.filter(Boolean);
    if (!medias.length) {
        //Makes a silent "nothing happened" diagnosable from the page console.
        console.warn('[Twitter Media Assist] no media found for tweet', mainTweetId);
    }
    medias.forEach(media => {
        browser.runtime.sendMessage(media);
    });
}

async function downloadVideoObject(tweet, tweetSelector, videoTags) {
    videoTags.map(async (element, index) => {
        var videoSource = element.src
        if (!videoSource) {
            videoSource = tweet.find('source')[0].src
        }

        let url = null
        if (videoSource.includes('blob')) {
            url = await extractGraphQlMp4Video(getTweetId(tweet, tweetSelector), getCookie("ct0"), index)
        }

        const videoIndex = indexOfMedia(tweetSelector, index, videoTags.length)
        browser.runtime.sendMessage({
            type: 'video',
            videoSource: url || videoSource,
            tweetId: getTweetId(tweet, tweetSelector),
            readableFilename: generateReadableFilename(tweet, tweetSelector, videoIndex),
            tweetSelector: tweetSelector,
            token: getCookie("ct0")
        })
    })
}

function downloadImageObject(tweet, tweetSelector, imageTags) {
    imageTags.map((element, index) => {
        const src = refineImageSourceParams(element.src)
        const imageIndex = indexOfMedia(tweetSelector, index, imageTags.length)
        const readableFilename = generateReadableFilename(tweet, tweetSelector, imageIndex)
        processImageDownload(src, readableFilename)
    })
}


function generateReadableFilename(tweet, selector, imageIndex) {
    if (!!imageIndex) {
        return `${getTweetOwner(tweet, selector)}-${getTweetId(tweet, selector)}-${imageIndex}`
    } else {
        return `${getTweetOwner(tweet, selector)}-${getTweetId(tweet, selector)}`
    }
}

function getTweetOwner(tweet, selector) {
    const re = /(?:https:\/\/[A-z.]*\/(\w*)\/status\/)(?:\d*)(?:\/?\w*)/g
    return getTweetData(tweet, selector, re)
}

function getTweetId(tweet, selector) {
    const re = /(?:https:\/\/[A-z.]*\/\w*\/status\/)(\d*)(?:\/?\w*)/g
    return getTweetData(tweet, selector, re)
}

function getTweetIndex(statusUrl) {
    const re = /(?:https:\/\/[A-z.]*\/\w*\/status\/)(?:\d*\/?\w*\/)(\d)/g
    const match = re.exec(statusUrl)
    if (match) {
        return match[1]
    }
    return 0
}

function getTweetData(tweet, selector, re) {
    if (selector === '.tweet') {
        return tweet.data("tweet-id")
    } else if (selector === 'article') {
        for (const element of tweet.find('a').toArray()) {
            const match = re.exec(element.href)
            if (match) {
                return match[1]
            }
        }
    } else if (selector === modalCalss) {
        const match = re.exec(window.location.href)
        if (match) {
            return match[1]
        }
    }
}

function extractMainTweetId(articleElem) {
    var domElem = articleElem instanceof jQuery ? articleElem.get(0) : articleElem;
    if (!domElem) return null;
  
    var allLinks = [...domElem.querySelectorAll('a[href*="/status/"]')];
    //Skip links that belong to a quoted tweet (a nested <article>). On a tweet's
    //own page the quoted tweet comes BEFORE the main tweet's timestamp link, so
    //without this the quoted tweet's id was used and e.g. a GIF in the main
    //tweet was never found.
    var ownLinks = allLinks.filter(link => link.closest('article') === domElem);
    var links = ownLinks.length ? ownLinks : allLinks;

    //On a tweet's own page (/user/status/<id>) the URL names the focal tweet.
    //If this tweet links to it, that is the answer whatever the markup: X does
    //not always render a quoted tweet as a nested <article> (it differs when
    //logged in), so the filter above alone did not stop the quoted tweet's id
    //(listed first there) from being picked.
    var pageMatch = location.pathname.match(/^\/[^/]+\/status\/(\d+)/);
    if (pageMatch && allLinks.some(link => statusIdOf(link) === pageMatch[1])) {
      return pageMatch[1];
    }
    for (const link of links) {
      if (link.querySelector('time')) {
        const match = link.href.match(/status\/(\d+)/);
        if (match) return match[1];
      }
    }

    //X redesign (Dec 2026): the timestamp is plain text, no <time> element, so
    //the loop above finds nothing and the click silently did nothing. Use the
    //first plain permalink (/user/status/id, not /photo/1, /analytics...).
    for (const link of links) {
      const id = statusIdOf(link);
      if (id) return id;
    }
    return null;
  }

//Tweet id of a plain permalink (/user/status/<id>), or null for anything else
//(/photo/1, /analytics, other paths).
function statusIdOf(link) {
    const match = new URL(link.href, location.origin).pathname.match(/^\/[^/]+\/status\/(\d+)\/?$/);
    return match ? match[1] : null;
}
  
function processRequest(request) {
    toggleReactProgressPopup(request)
}

function toggleReactProgressPopup(request) {
    if (!$(".tweet").length) {
        let spinner = $('.tva-react-spinner-wrapper')
        if (request.hideSpinner) {
            if (spinner.length) {
                spinner.remove()
            }
        } else {
            if (!spinner.length) {
                $('.css-1dbjc4n.r-16y2uox.r-1wbh5a2.r-1pi2tsx.r-1777fci h2:first-child ').append($(reactProgressPopup))
            }
        }
    } else {
        if (request.hideSpinner) {
            $(".tva_ext_container").addClass("tva_hide")
        } else {
            $(".tva_ext_container").removeClass("tva_hide")
        }
    }
}

function getMaximumZindex() {
    function intOrNaN(x) {
        return /^\d+$/.test(x) ? +x : NaN
    }

    let maxZ = 0
    $('div').each((element, index) => {
        try {
            var indexCurrent = intOrNaN($(element).css("z-index"))
            if (indexCurrent > maxZ) {
                maxZ = indexCurrent
            }
        } catch {

        }
    })
    return maxZ
}

function isVideoExist(target) {
    return $(target).find('.AdaptiveMedia-video')[0]
}

function isVideoDownloadButton(target) {
    return $(target).find('button.tva_js_download')[0]
}

browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'UPDATE_SESSION_DATA') {

        const currentData = JSON.parse(sessionStorage.getItem('rectifying@gmail.com') || '[]');
        const mergedArray = [...currentData, ...message.data];
        sessionStorage.setItem('rectifying@gmail.com', JSON.stringify(mergedArray))
    }
});

window.addEventListener('pageshow', function (event) {
    sessionStorage.removeItem('rectifying@gmail.com');
});