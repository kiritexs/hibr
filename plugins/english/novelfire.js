// NovelFire (https://novelfire.net) — the successor of LightNovelPub /
// LightNovelWorld, and one of the most-read English sources.
//
// Ported from LNReader's `plugins/multisrc/novelfire/template.ts` to this
// app's host API. Verified live 2026-10-25 (no Cloudflare challenge).
//
//   - Listing:  /search-adv?…&sort=<rank-top|date|…>&page=N → li.novel-item
//   - Search:   /search?keyword=<q>&page=N → .novel-item
//   - Novel:    /book/<slug>; its numeric id is #novel-report[report-post_id]
//   - Chapters: /ajax/listChapterDataAjax — a DataTables endpoint that 500s
//               without its column/order params; `length=-1` returns the
//               WHOLE list in one request
//   - Text:     /book/<slug>/chapter-N redirects to a mirror that serves a
//               "Loading..." page and forwards with `window.location.href`
//               (today novelphoenix.com, which serves #content). That
//               forward is followed generically rather than hard-coded, so
//               a change of mirror does not break reading.

const BASE = 'https://novelfire.net';

const Source = {
    id: 'novelfire',
    name: 'NovelFire',
    lang: 'en',
    version: '1.0.1',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'sort',
            label: 'Sort by',
            type: 'select',
            default: 'rank-top',
            options: [
                { value: 'rank-top', label: 'Rank' },
                { value: 'rating-score-top', label: 'Rating' },
                { value: 'bookmark', label: 'Bookmarks' },
                { value: 'monthly-view', label: 'Monthly views' },
                { value: 'review', label: 'Reviews' },
                { value: 'date', label: 'Latest update' },
                { value: 'abc', label: 'Title A–Z' },
            ],
        },
        {
            key: 'status',
            label: 'Status',
            type: 'select',
            default: '-1',
            options: [
                { value: '-1', label: 'All' },
                { value: '1', label: 'Completed' },
                { value: '0', label: 'Ongoing' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        return this._advanced(filters.sort || 'rank-top', filters.status || '-1', page);
    },

    async getLatest(page) {
        return this._advanced('date', '-1', page);
    },

    async search(query, page) {
        const q = String(query || '').trim();
        if (!q) return [];
        return this._parseList(
            await this._fetch(`${BASE}/search?keyword=${encodeURIComponent(q)}&page=${page}`),
        );
    },

    async getNovelDetails(novelUrl) {
        const doc = await app.parseHtml(await this._fetch(novelUrl));
        const slug = this._slug(novelUrl);

        const titleEl = await doc.querySelector('.novel-title');
        const coverEl = await doc.querySelector('.cover > img');
        let title = titleEl ? app.utils.cleanText(await titleEl.text()) : '';
        if (!title && coverEl) title = app.utils.cleanText((await coverEl.attr('alt')) || '');
        const coverSrc = coverEl
            ? (await coverEl.attr('data-src')) || (await coverEl.attr('src')) || ''
            : '';

        const genres = [];
        for (const g of await doc.querySelectorAll('.categories .property-item')) {
            const t = app.utils.cleanText(await g.text());
            if (t && genres.indexOf(t) === -1) genres.push(t);
        }

        let description = null;
        const summary = await doc.querySelector('.summary .content');
        if (summary) {
            for (const x of await summary.querySelectorAll('.expand')) await x.remove();
            description = htmlToParagraphs(await summary.html()).join('\n\n') || null;
        }

        const authorEl = await doc.querySelector('.author .property-item > span');
        const author = authorEl ? app.utils.cleanText(await authorEl.text()) || null : null;

        const status = (await doc.querySelector('.header-stats .ongoing'))
            ? 'ongoing'
            : (await doc.querySelector('.header-stats .completed'))
              ? 'completed'
              : 'unknown';

        const report = await doc.querySelector('#novel-report');
        const postId = report ? (await report.attr('report-post_id')) || '' : '';

        return {
            title: title || 'Untitled',
            author: author,
            artist: null,
            description: description,
            coverUrl: coverSrc ? app.utils.absoluteUrl(BASE, coverSrc) : null,
            status: status,
            genres: genres,
            chapters: postId ? await this._chapters(slug, postId) : [],
        };
    },

    async getChapter(chapterUrl) {
        let html = await this._fetch(chapterUrl);
        let doc = await app.parseHtml(html);
        let content = await doc.querySelector('#content');
        if (!content) {
            // The mirror's "Loading..." page: follow its JavaScript forward.
            const fwd = html.match(/window\.location\.href\s*=\s*["']([^"']+)["']/);
            if (fwd) {
                html = await this._fetch(fwd[1].replace(/\\\//g, '/'));
                doc = await app.parseHtml(html);
                content = await doc.querySelector('#content');
            }
        }
        if (!content) throw new Error('NovelFire: chapter content not found — try again');

        // Ad and support blocks the site puts inside #content: their text
        // would read as part of the chapter (LNReader removes the same).
        for (const x of await content.querySelectorAll(
            'object, embed, form, button, .free-support-top, .nf-ads, [id^="pf-"]',
        )) {
            await x.remove();
        }

        const body = cleanContent(await content.html())
            // Custom `nf…` elements are injected decoys, never prose.
            .replace(/<(nf[a-z0-9-]{3,})\b[^>]*>[\s\S]*?<\/\1>/gi, '')
            .replace(/&nbsp;/g, ' ');
        const paragraphs = htmlToParagraphs(body);
        if (paragraphs.length === 0) throw new Error('NovelFire: empty chapter');
        return { html: body, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _advanced(sort, status, page) {
        return this._parseList(
            await this._fetch(
                `${BASE}/search-adv?ctgcon=and&totalchapter=0&ratcon=min&rating=0` +
                    `&status=${encodeURIComponent(status)}&sort=${encodeURIComponent(sort)}` +
                    `&tagcon=and&page=${page}`,
            ),
        );
    },

    // All chapters in one request. The DataTables endpoint answers 500
    // unless its column and order parameters are present.
    async _chapters(slug, postId) {
        const qs =
            'draw=1' +
            '&columns%5B0%5D%5Bdata%5D=n_sort' +
            '&columns%5B0%5D%5Bname%5D=cmm_posts_detail.n_sort' +
            '&columns%5B0%5D%5Bsearchable%5D=true' +
            '&columns%5B0%5D%5Borderable%5D=true' +
            '&columns%5B0%5D%5Bsearch%5D%5Bvalue%5D=' +
            '&columns%5B0%5D%5Bsearch%5D%5Bregex%5D=false' +
            '&order%5B0%5D%5Bcolumn%5D=0' +
            '&order%5B0%5D%5Bdir%5D=asc' +
            '&order%5B0%5D%5Bname%5D=cmm_posts_detail.n_sort' +
            '&start=0&length=-1' +
            '&search%5Bvalue%5D=&search%5Bregex%5D=false' +
            '&post_id=' + encodeURIComponent(postId);
        const body = await app.request(`${BASE}/ajax/listChapterDataAjax?${qs}`, {
            headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
        });
        let res;
        try {
            res = JSON.parse(body);
        } catch (e) {
            throw new Error('NovelFire: the chapter list did not load (rate limited?) — try again');
        }
        const out = [];
        for (const c of res.data || []) {
            if (!c || c.n_sort == null) continue;
            out.push({
                url: `${BASE}/book/${slug}/chapter-${c.n_sort}`,
                name: stripTags(c.title || '').trim() || `Chapter ${c.n_sort}`,
                chapterNumber: Number(c.n_sort),
                dateUpload: null,
            });
        }
        return out;
    },

    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const out = [];
        const seen = {};
        for (const item of await doc.querySelectorAll('.novel-item')) {
            const a = await item.querySelector('a[href*="/book/"]');
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            if (!href) continue;
            const url = app.utils.absoluteUrl(BASE, href);
            if (seen[url]) continue;
            let title = app.utils.cleanText((await a.attr('title')) || '');
            if (!title) {
                const t = await item.querySelector('.novel-title');
                title = t ? app.utils.cleanText(await t.text()) : '';
            }
            if (!title) continue;
            seen[url] = true;
            const img = await item.querySelector('.novel-cover > img, img');
            const src = img ? (await img.attr('data-src')) || (await img.attr('src')) || '' : '';
            out.push({
                url: url,
                title: title,
                // `src` is a 1×1 placeholder; the cover is in data-src.
                coverUrl: src && !/^data:/.test(src) ? app.utils.absoluteUrl(BASE, src) : null,
            });
        }
        return out;
    },

    _slug(url) {
        const m = String(url).match(/\/book\/([^/?#]+)/);
        if (!m) throw new Error('NovelFire: unrecognised URL');
        return m[1];
    },

    async _fetch(url) {
        const html = await app.request(url);
        const t = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = t ? app.utils.cleanText(t[1]) : '';
        if (pageTitle === 'Just a moment...') throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        // Cloudflare's own error page ("novelfire.net | 522: Connection timed
        // out") when the site behind it is down. It parses as an empty list,
        // which read as "no results" — say what happened instead.
        const down = pageTitle.match(/\|\s*(5\d\d):/);
        if (down) {
            throw new Error(`NovelFire is not responding (error ${down[1]}) — try again later`);
        }
        if (/You are being rate limited/i.test(html.slice(0, 2000))) {
            throw new Error('NovelFire is rate limiting requests — wait a moment and try again');
        }
        return html;
    },
};

function cleanContent(html) {
    return String(html || '')
        .replace(/<(script|style|noscript|iframe|ins)\b[\s\S]*?<\/\1>/gi, '')
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/(href|src)\s*=\s*(["'])\s*(javascript|vbscript):[^"']*\2/gi, '$1=$2#$2')
        .trim();
}

function htmlToParagraphs(raw) {
    if (!raw) return [];
    const withBreaks = String(raw)
        .replace(/<\s*br\s*\/?\s*>/gi, '\n')
        .replace(/<\s*\/\s*(p|div|h[1-6]|li|blockquote)\s*>/gi, '\n')
        .replace(/<\s*(p|div|h[1-6]|li|blockquote)\b[^>]*>/gi, '\n');
    const lines = stripTags(withBreaks).split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].replace(/\s+/g, ' ').trim();
        if (t) out.push(t);
    }
    return out;
}

function decodeEntities(s) {
    return String(s || '')
        .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) {
            return String.fromCharCode(parseInt(h, 16));
        })
        .replace(/&#(\d+);/g, function (_, d) {
            return String.fromCharCode(parseInt(d, 10));
        })
        .replace(/&nbsp;/gi, ' ')
        .replace(/&quot;/gi, '"')
        .replace(/&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&amp;/gi, '&');
}

function stripTags(s) {
    return decodeEntities(String(s || '').replace(/<[^>]+>/g, ''));
}

module.exports = Source;
