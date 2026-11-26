// Sunovels — Arabic novel source (https://sunovels.com).
//
// Ported from LNReader's `plugins/arabic/sunovels.ts` to this app's host
// API. sunovels.com is a Next.js app, and earlier versions of this plugin
// concluded that the chapter list and chapter body were client-rendered
// and therefore unreachable. That is no longer true (re-verified live
// 2026-09-03) — both are server-rendered, just not where you first look:
//
//   * the NOVEL page carries metadata and only two chapter links (first
//     and last), so it looks empty of chapters;
//   * the full list lives behind `?activeTab=chapters&page=<0-based>`,
//     50 rows per page (see `_fetchAllChapters`);
//   * covers are absent from listing markup and are recovered from the
//     hydration payload instead (see `_coverUrlsFromScripts`);
//   * chapter bodies are in `div.chapter-content`, interleaved with
//     `d-none` decoy paragraphs (see `getChapter`).

const SITE = 'https://sunovels.com';

// Chapter-list paging — see `_fetchAllChapters` for how these interact
// with the 60 s the worker allows a single plugin invocation.
const CHAPTER_PAGE_CONCURRENCY = 6;
const CHAPTER_PAGE_CAP = 400;
const CHAPTER_FETCH_BUDGET_MS = 40000;

const Source = {
    id: 'sunovels',
    name: 'Sunovels',
    lang: 'ar',
    version: '1.4.0',
    nsfw: false,
    baseUrl: SITE,

    async getPopular(page) {
        const html = await this._safeFetch(
            `${SITE}/library?page=${page - 1}`,
        );
        return this._parseList(html);
    },

    async getLatest(page) {
        // No distinct "latest" view server-side; library default order.
        const html = await this._safeFetch(
            `${SITE}/library?page=${page - 1}`,
        );
        return this._parseList(html);
    },

    async search(query, page) {
        const html = await this._safeFetch(
            `${SITE}/search?page=${page}&title=${encodeURIComponent(query)}`,
        );
        return this._parseList(html);
    },

    async getNovelDetails(novelUrl) {
        const html = await this._safeFetch(novelUrl);
        const doc = await app.parseHtml(html);

        let title = '';
        const titleEl = await doc.querySelector('div.main-head h3');
        if (titleEl) title = app.utils.cleanText(await titleEl.text());
        if (!title) {
            const og = await doc.querySelector('meta[property="og:title"]');
            if (og) title = app.utils.cleanText((await og.attr('content')) || '');
        }

        let description = null;
        const descEl =
            (await doc.querySelector('section.info-section div.description')) ||
            (await doc.querySelector('.description'));
        if (descEl) {
            description = app.utils.cleanText(
                await descEl.text({ exclude: 'script, style' }),
            );
        }

        const genres = [];
        const genreEls = await doc.querySelectorAll(
            'div.categories a, div.categories li.tag, div.categories li',
        );
        for (const el of genreEls) {
            const t = app.utils.cleanText(await el.text());
            if (t && genres.indexOf(t) === -1) genres.push(t);
        }

        let coverUrl = null;
        const coverEl = await doc.querySelector(
            'div.img-container figure.cover img, figure.cover img',
        );
        if (coverEl) {
            const src =
                (await coverEl.attr('src')) ||
                (await coverEl.attr('data-src')) ||
                '';
            coverUrl = this._imageUrl(src);
        }
        if (!coverUrl) {
            const ogImg = await doc.querySelector('meta[property="og:image"]');
            if (ogImg) coverUrl = this._imageUrl((await ogImg.attr('content')) || '');
        }

        const chapters = await this._fetchAllChapters(novelUrl);

        return {
            title: title || 'بدون عنوان',
            author: null,
            description: description,
            coverUrl: coverUrl,
            status: 'unknown',
            genres: genres,
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        // `div.chapter-content` IS server-rendered now — it was an empty
        // shell when this plugin was written and the site has since
        // changed. Verified against a live chapter: 189 <p> in the
        // container, 95 of them `d-none` decoys carrying a hex hash and
        // the site watermark, 94 real prose.
        //
        // The decoys are hidden with Bootstrap's `d-none`, so they are
        // dropped STRUCTURALLY rather than by matching their text. The
        // text filters below stay as a backstop, but they should not be
        // load-bearing: the watermark is a string the site can change on
        // a whim, and if it did, every one of those 95 paragraphs would
        // pour into the middle of the chapter.
        const html = await this._safeFetch(chapterUrl);
        const doc = await app.parseHtml(html);
        const content = await doc.querySelector('div.chapter-content');
        // A chapter the site keeps for its own app answers 200 with a notice
        // ("الفصل المطلوب مقفل ولكن جميع الفصول مفتوحة في التطبيق") and a
        // Google Play badge where the prose would be. Returned as the
        // chapter, the reader showed the notice as text and a download SAVED
        // it as the finished chapter, which then never re-downloaded. The
        // badge is the structural signal; the wording is the backstop.
        if (
            content &&
            ((await content.querySelector('a[href*="play.google.com"]')) ||
                (await content.text()).indexOf('الفصل المطلوب مقفل') !== -1)
        ) {
            throw new Error(
                '🔒 هذا الفصل مقفل على موقع شمس الروايات (متاح في تطبيقهم فقط).',
            );
        }
        const paragraphs = [];
        if (content) {
            const pEls = await content.querySelectorAll('p:not(.d-none)');
            for (const p of pEls) {
                const text = app.utils.cleanText(await p.text());
                if (!text) continue;
                // Drop anti-scrape junk: pure hex hashes + the site
                // watermark that gets interleaved into the prose.
                if (/^[0-9a-f]{12,}$/i.test(text)) continue;
                if (text.indexOf('شمس الروايات') !== -1) continue;
                paragraphs.push(text);
            }
        }
        if (paragraphs.length === 0) {
            throw new Error(
                'Sunovels returned no chapter text. The body is normally ' +
                    'server-rendered inside div.chapter-content; an empty ' +
                    'one usually means the page was blocked or the markup ' +
                    'changed again.',
            );
        }
        return { paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _safeFetch(url) {
        const html = await app.request(url);
        const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch
            ? app.utils.cleanText(titleMatch[1])
            : '';
        const blocked = [
            'Just a moment...',
            'Un instant...',
            'Bot Verification',
            'Redirecting...',
            'You are being redirected...',
        ];
        if (pageTitle && blocked.indexOf(pageTitle) !== -1) {
            throw new Error(
                'Source is behind Cloudflare or a captcha (' +
                    pageTitle +
                    '). Open in browser once, then retry.',
            );
        }
        return html;
    },

    // -- chapter list ---------------------------------------------------
    //
    // The novel page shows only the first and last chapter. The real list
    // is a separate server-rendered view:
    //
    //     <novelUrl>?activeTab=chapters&page=<0-based index>
    //
    // 50 rows per page, ascending, with a react-paginate widget that
    // always renders the LAST page number in `aria-label="Page N"`. N is
    // a 1-based COUNT, so valid indices are 0 .. N-1. Verified live
    // against shadow-slave (2026-09-03): N = 32, index 31 is the last
    // page (28 rows, ending at chapter 1607) and index 32 is empty.
    //
    // Pages are fetched a few at a time because the worker aborts the
    // whole invocation at 60 s and a long novel is ~32 round trips.
    async _fetchAllChapters(novelUrl) {
        const first = await this._chaptersPage(novelUrl, 0);
        const chapters = first.chapters;
        if (chapters.length === 0) return chapters;

        const seen = {};
        for (const c of chapters) seen[c.url] = true;

        // Trust the paginator when it is there; otherwise walk forward
        // until a page comes back empty.
        let lastIndex =
            first.pageCount > 0 ? first.pageCount - 1 : CHAPTER_PAGE_CAP;
        if (lastIndex > CHAPTER_PAGE_CAP) lastIndex = CHAPTER_PAGE_CAP;

        const startedAt = Date.now();
        let next = 1;
        let exhausted = false;
        while (!exhausted && next <= lastIndex) {
            // Out of time: return the chapters we did get. The app upserts
            // and preserves existing rows, so a later refresh fills the
            // gap -- which beats failing the whole novel.
            if (Date.now() - startedAt > CHAPTER_FETCH_BUDGET_MS) break;

            const batch = [];
            for (
                let i = 0;
                i < CHAPTER_PAGE_CONCURRENCY && next + i <= lastIndex;
                i++
            ) {
                batch.push(this._chaptersPageOrStop(novelUrl, next + i));
            }
            const pages = await Promise.all(batch);
            for (const page of pages) {
                if (page.chapters.length === 0) {
                    exhausted = true;
                    break;
                }
                for (const c of page.chapters) {
                    if (seen[c.url]) continue;
                    seen[c.url] = true;
                    chapters.push(c);
                }
            }
            next += batch.length;
        }
        return chapters;
    },

    // A blip on page 17 of 104 must not throw away the 800 chapters
    // already in hand -- `Promise.all` rejects on the first failure. Page
    // 0 failing IS a real error and propagates to the caller; a later
    // page retries once and then resolves to an empty page, which the
    // walk above reads as "stop here and keep what we have".
    async _chaptersPageOrStop(novelUrl, pageIndex) {
        try {
            return await this._chaptersPage(novelUrl, pageIndex);
        } catch (first) {
            try {
                return await this._chaptersPage(novelUrl, pageIndex);
            } catch (second) {
                return { chapters: [], pageCount: 0 };
            }
        }
    },

    async _chaptersPage(novelUrl, pageIndex) {
        const sep = novelUrl.indexOf('?') === -1 ? '?' : '&';
        const html = await this._safeFetch(
            `${novelUrl}${sep}activeTab=chapters&page=${pageIndex}`,
        );

        let doc = null;
        const fragment = this._chapterListFragment(html);
        if (fragment) doc = await app.parseHtml(fragment);
        let anchors = doc ? await doc.querySelectorAll('ul.chaptersList a') : [];
        if (anchors.length === 0 && html.indexOf('chaptersList') !== -1) {
            // The slice missed (nested <ul>, markup drift). Pay for the
            // full parse rather than silently reporting no chapters.
            doc = await app.parseHtml(html);
            anchors = await doc.querySelectorAll('ul.chaptersList a');
        }
        if (anchors.length === 0) return { chapters: [], pageCount: 0 };

        const chapters = [];
        for (const a of anchors) {
            const href = ((await a.attr('href')) || '').trim();
            if (!href) continue;

            let name = app.utils.cleanText((await a.attr('title')) || '');
            if (!name) {
                const strong = await a.querySelector('strong.chapter-title');
                if (strong) name = app.utils.cleanText(await strong.text());
            }

            let dateUpload = null;
            const timeEl = await a.querySelector('time.chapter-update');
            if (timeEl) {
                // The markup carries React's JSX spelling `dateTime`; an
                // HTML parser lowercases attribute names, but read both so
                // a change of renderer can't silently drop every date.
                const raw =
                    (await timeEl.attr('datetime')) ||
                    (await timeEl.attr('dateTime')) ||
                    '';
                if (raw) dateUpload = app.utils.parseDate(raw);
            }

            const number = this._chapterNumber(href, name);
            // Some novels title every chapter with a bare number ("1",
            // "2", ...). Render those as `الفصل N` so the list reads like
            // the rest of the app instead of a column of digits.
            if (!name || /^\d+(?:\.\d+)?$/.test(this._latinDigits(name))) {
                name = number !== null ? `الفصل ${number}` : name || href;
            }
            // The site marks app-only chapters with a lock icon; say so in
            // the list, the way the Madara plugins mark premium chapters,
            // instead of letting the reader find out on open. The icon
            // itself is an SVG the fragment slice strips, so the slice
            // leaves `data-sun-lock` in its place (see below); the full
            // parse fallback still has the icon.
            if (
                (await a.querySelector('[data-sun-lock]')) ||
                (await a.querySelector('[data-icon="lock"]'))
            ) {
                name = '🔒 ' + name;
            }
            chapters.push({
                url: app.utils.absoluteUrl(this.baseUrl, href),
                name: name,
                chapterNumber: number,
                dateUpload: dateUpload,
            });
        }
        return { chapters: chapters, pageCount: await this._pageCount(doc) };
    },

    // Slice out the two lists we need before parsing. A chapters page is
    // ~300 KB and every parsed DOM is pinned in the worker's registry
    // until the invocation ends, so 32 of them is a real memory bill. The
    // slice is 82 KB, and 18 KB once the repeated inline icon SVGs are
    // dropped -- verified to yield identical anchors and page labels.
    _chapterListFragment(html) {
        const list = html.match(
            /<ul[^>]*class="[^"]*chaptersList[^"]*"[^>]*>[\s\S]*?<\/ul>/i,
        );
        if (!list) return null;
        const pager = html.match(
            /<ul[^>]*class="[^"]*pagination[^"]*"[^>]*>[\s\S]*?<\/ul>/i,
        );
        // A lock icon is the one SVG that carries meaning: it marks an
        // app-only chapter. Keep a marker for it, drop the rest.
        return (list[0] + (pager ? pager[0] : '')).replace(
            /<svg[\s\S]*?<\/svg>/gi,
            function (svg) {
                return /data-icon=["']lock["']/i.test(svg)
                    ? '<i data-sun-lock="1"></i>'
                    : '';
            },
        );
    },

    // 1-based page count from the paginator, or 0 when it isn't there.
    async _pageCount(doc) {
        const links = await doc.querySelectorAll('ul.pagination a');
        let max = 0;
        for (const a of links) {
            const label = (await a.attr('aria-label')) || '';
            const m = label.match(/Page (\d+)/);
            if (!m) continue;
            const n = parseInt(m[1], 10);
            if (n > max) max = n;
        }
        return max;
    },

    // `/novel/<slug>/1607` -- the tail is the site's own chapter number
    // and is far more dependable than digging digits out of an Arabic
    // title.
    _chapterNumber(href, name) {
        const tail = href.match(/\/(\d+(?:\.\d+)?)\/?$/);
        if (tail) {
            const n = parseFloat(tail[1]);
            if (!isNaN(n)) return n;
        }
        const m = this._latinDigits(name || '').match(/\d+(?:\.\d+)?/);
        if (m) {
            const n = parseFloat(m[0]);
            if (!isNaN(n)) return n;
        }
        return null;
    },

    _latinDigits(s) {
        let out = '';
        for (const ch of s) {
            const c = ch.charCodeAt(0);
            if (c >= 0x0660 && c <= 0x0669) {
                // Arabic-Indic
                out += String.fromCharCode(c - 0x0660 + 48);
            } else if (c >= 0x06f0 && c <= 0x06f9) {
                // Extended Arabic-Indic
                out += String.fromCharCode(c - 0x06f0 + 48);
            } else {
                out += ch;
            }
        }
        return out;
    },

    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const anchors = await doc.querySelectorAll('.list-item a');
        // Covers are NOT in the markup of a listing: every card ships
        // `<img src="/placeholder.gif">` and the real art is swapped in
        // client-side. The URLs are in the page though — in the hydration
        // script — in the same order as the cards. Verified on a live
        // library page: 24 cards, 24 `/uploads/` paths, and every pairing
        // that could be checked by name was correct.
        const covers = await this._coverUrlsFromScripts(doc);
        const out = [];
        const seen = {};
        // Position among NOVEL anchors in document order, which is what
        // the cover list is ordered by. Counted before the dedupe and the
        // title check below, so a skipped card cannot shift every
        // subsequent novel onto the wrong picture.
        let cardIndex = -1;
        for (const a of anchors) {
            const href = await a.attr('href');
            if (!href || href.indexOf('/novel/') === -1) continue;
            cardIndex++;
            const url = app.utils.absoluteUrl(this.baseUrl, href);
            if (seen[url]) continue;
            seen[url] = true;

            let title = '';
            const h4 = await a.querySelector('h4');
            if (h4) title = app.utils.cleanText(await h4.text());
            const img = await a.querySelector('img');
            if (!title && img) {
                title = app.utils.cleanText((await img.attr('alt')) || '');
            }
            if (!title) continue;

            let coverUrl =
                cardIndex < covers.length
                    ? this._imageUrl(covers[cardIndex])
                    : null;
            // Only if the script had nothing for this card. Lazy
            // attributes first — `src` is the placeholder here, and
            // `_imageUrl` rejects it anyway.
            if (!coverUrl && img) {
                const src =
                    (await img.attr('data-src')) ||
                    (await img.attr('data-lazy-src')) ||
                    (await img.attr('src')) ||
                    '';
                coverUrl = this._imageUrl(src);
            }

            out.push({ url: url, title: title, coverUrl: coverUrl });
        }
        return out;
    },

    // Every `/uploads/...` path mentioned by the page's scripts, in the
    // order they appear — which is the order of the cards.
    //
    // The same approach LNReader's plugin for this site uses, and the
    // only one available: the listing markup genuinely does not contain
    // the covers.
    async _coverUrlsFromScripts(doc) {
        const out = [];
        const scripts = await doc.querySelectorAll('script');
        for (const s of scripts) {
            let text = '';
            try {
                text = (await s.text()) || '';
            } catch (e) {
                continue;
            }
            if (text.indexOf('/uploads/') === -1) continue;
            // The backslash MUST be excluded. These paths sit inside
            // JSON in the script, where the closing quote is escaped as
            // \", so a class that stops only at the quote captures the
            // backslash too — verified against a live page, where all 24
            // covers came out with a trailing backslash and every one
            // would have been a broken URL.
            const re = /\/uploads\/[^\s"'\\\)]+/g;
            let m;
            while ((m = re.exec(text)) !== null) out.push(m[0]);
        }
        return out;
    },

    // Resolve an <img src> to a usable absolute URL, unwrapping Next.js'
    // image optimiser (`/_next/image?url=<encoded>&w=..&q=..`).
    _imageUrl(src) {
        if (!src) return null;
        // The site renders its listings with `<img src="/placeholder.gif">`
        // and swaps in the real cover client-side, so a scraper only ever
        // sees the placeholder there. Returning it produced a grid of
        // identical grey gifs; returning null lets the app draw its own
        // "no cover" state, and the real cover is still picked up on the
        // novel page, where it IS in the static HTML.
        if (/(^|\/)placeholder\.gif(\?|$)/i.test(src)) return null;
        const m = src.match(/[?&]url=([^&]+)/);
        if (src.indexOf('/_next/image') !== -1 && m) {
            try {
                src = decodeURIComponent(m[1]);
            } catch (e) {
                // keep src as-is
            }
        }
        return app.utils.absoluteUrl(this.baseUrl, src);
    },
};

module.exports = Source;
