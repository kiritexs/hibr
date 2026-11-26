// Kol Novel (كول نوفل) — Arabic novel source (https://kolnovel.com).
//
// 2.0 — the site replaced its LightNovelWP theme (October 2026). The old
// `.eplister` / `#chapterlist` / `ts-post-image` markup is gone, so 1.x
// returned status badges as titles, a logo link as a search result, and
// no chapters at all. The new theme ships an anonymous JSON API the site's
// own reader uses, which is what this version reads:
//
//   - Listing:   /series/page/N/?order={popular|latest}
//                → article.kol-series-archive__item           (HTML)
//                NOT `?page=N`, which the site ignores: 1.x served
//                page 1 again for every page. (`?paged=N` 301s here.)
//   - Search:    /page/N/?s=<query> → article.kol-search__item (HTML)
//   - Novel:     /series/<slug>/  → its numeric id, data-kol-series-id
//                /wp-json/app/v2/titles/<id>                  (JSON)
//   - Chapters:  /wp-json/app/v2/titles/<id>/reading-list?cursor=N
//                100 per page, oldest first, `meta.next_cursor`
//   - Text:      /wp-json/app/v2/reader/<chapterId> → entry.content (HTML)
//
// Chapters are no longer behind a login: the reader endpoint answers
// `has_access: true` anonymously. A chapter that IS locked says so in
// `access`, and is reported as such rather than as an empty chapter.
//
// Novel URLs stay the canonical /series/<slug>/ pages, so novels already
// in a library keep their identity. Chapter URLs are the reader endpoint:
// the page URLs carry an obfuscated prefix that may change, the numeric
// id does not.

const API = 'https://kolnovel.com/wp-json/app/v2';

const Source = {
    id: 'kolnovel',
    name: 'Kol Novel',
    lang: 'ar',
    version: '2.0.0',
    nsfw: false,
    baseUrl: 'https://kolnovel.com',

    async getPopular(page) {
        return this._parseList(
            await this._safeFetch(
                `${this.baseUrl}/series/page/${page}/?order=popular`,
            ),
        );
    },

    async getLatest(page) {
        return this._parseList(
            await this._safeFetch(
                `${this.baseUrl}/series/page/${page}/?order=latest`,
            ),
        );
    },

    async search(query, page) {
        return this._parseList(
            await this._safeFetch(
                `${this.baseUrl}/page/${page}/?s=${encodeURIComponent(query)}`,
            ),
        );
    },

    async getNovelDetails(novelUrl) {
        const id = await this._seriesId(novelUrl);
        const res = await this._getJson(`${API}/titles/${id}`);
        const t = (res && res.data) || res || {};

        const genres = [];
        for (const g of t.genres || []) {
            const name = app.utils.cleanText(
                typeof g === 'string' ? g : (g && g.name) || '',
            );
            if (name && genres.indexOf(name) === -1) genres.push(name);
        }

        let author = app.utils.cleanText(t.author || '') || null;
        if (!author && Array.isArray(t.authors) && t.authors.length) {
            author =
                t.authors
                    .map(function (a) {
                        return typeof a === 'string' ? a : (a && a.name) || '';
                    })
                    .filter(Boolean)
                    .join('، ') || null;
        }

        const st = String(t.status || '').toLowerCase();
        const status =
            st === 'ongoing'
                ? 'ongoing'
                : st === 'completed'
                  ? 'completed'
                  : st === 'hiatus'
                    ? 'hiatus'
                    : 'unknown';

        return {
            title: app.utils.cleanText(t.title || '') || 'بدون عنوان',
            author: author,
            artist: app.utils.cleanText(t.artist || '') || null,
            // Keep its line breaks: cleanText would fold the synopsis's
            // paragraphs into one.
            description: stripTags(String(t.description || '')).trim() || null,
            coverUrl: t.cover_url || null,
            status: status,
            genres: genres,
            chapters: await this._chapters(id),
        };
    },

    async getChapter(chapterUrl) {
        const m = chapterUrl.match(/\/reader\/(\d+)/);
        // A chapter saved by 1.x is an old theme page URL. Those pages
        // still serve their text in `.epcontent`, so read them as pages
        // rather than strand a library's existing chapters.
        if (!m) return this._legacyChapter(chapterUrl);

        const res = await this._getJson(`${API}/reader/${m[1]}`);
        const data = (res && res.data) || res || {};
        const access = data.access || {};
        if (access.is_locked || access.has_access === false) {
            throw new Error('🔒 هذا الفصل مقفل على كول نوفل.');
        }
        const html = cleanContent((data.entry && data.entry.content) || '');
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) {
            throw new Error('kolnovel: empty chapter content');
        }
        return { html: html, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    // The numeric id the API is keyed by. Present on the series page as
    // `data-kol-series-id`; the WordPress body class is the fallback.
    async _seriesId(novelUrl) {
        const html = await this._safeFetch(novelUrl);
        const m =
            html.match(/data-kol-series-id="(\d+)"/) ||
            html.match(/postid-(\d+)/);
        if (!m) throw new Error('kolnovel: could not find the series id');
        return m[1];
    },

    // The whole chapter list, 100 per request, following `next_cursor`.
    // Bounded, so a misbehaving cursor cannot loop for ever.
    async _chapters(id) {
        const out = [];
        let cursor = null;
        for (let page = 0; page < 200; page++) {
            const url =
                `${API}/titles/${id}/reading-list` +
                (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '');
            const res = await this._getJson(url);
            const rows = (res && res.data) || [];
            for (const c of rows) {
                if (!c || c.id == null) continue;
                const n = parseFloat(c.number);
                out.push({
                    url: `${API}/reader/${c.id}`,
                    name:
                        app.utils.cleanText(c.title || '') ||
                        `الفصل ${c.number || out.length + 1}`,
                    chapterNumber: isNaN(n) ? out.length + 1 : n,
                    dateUpload: c.published_at
                        ? app.utils.parseDate(c.published_at)
                        : null,
                });
            }
            const meta = (res && res.meta) || {};
            if (!meta.has_more || !meta.next_cursor) break;
            cursor = String(meta.next_cursor);
        }
        return out;
    },

    async _legacyChapter(chapterUrl) {
        const doc = await app.parseHtml(await this._safeFetch(chapterUrl));
        const content = await doc.querySelector('.epcontent');
        // No `.epcontent` means a login wall or an error page — never read
        // that as the chapter.
        if (!content) throw new Error('kolnovel: chapter content not found');
        const html = cleanContent(await content.html());
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) {
            throw new Error('kolnovel: empty chapter content');
        }
        return { html: html, paragraphs: paragraphs };
    },

    // Archive and search cards share a shape: a cover link to the series
    // page with the title in the image's alt. The cover link's
    // aria-label adds status and rating ("…، متوقفة، التقييم 7.0"), so it
    // is only the fallback — reading it first is how 1.x showed badges as
    // titles.
    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const cards = await doc.querySelectorAll(
            'article.kol-series-archive__item, article.kol-search__item',
        );
        const out = [];
        const seen = {};
        for (const card of cards) {
            const a = await card.querySelector('a[href*="/series/"]');
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            if (!href) continue;
            const url = app.utils.absoluteUrl(this.baseUrl, href);
            if (seen[url]) continue;

            const img = await card.querySelector('img');
            let title = img ? app.utils.cleanText((await img.attr('alt')) || '') : '';
            if (!title) {
                const label = app.utils.cleanText((await a.attr('aria-label')) || '');
                title = label.split('،')[0].trim();
            }
            if (!title) continue;
            seen[url] = true;

            let coverUrl = null;
            if (img) {
                const src =
                    (await img.attr('data-src')) ||
                    (await img.attr('data-lazy-src')) ||
                    (await img.attr('src')) ||
                    '';
                coverUrl = src ? app.utils.absoluteUrl(this.baseUrl, src) : null;
            }
            out.push({ url: url, title: title, coverUrl: coverUrl });
        }
        return out;
    },

    async _getJson(url) {
        const body = await app.request(url, {
            headers: { Accept: 'application/json' },
        });
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error(
                'kolnovel: expected JSON but got something else ' +
                    '(source may be behind Cloudflare or down).',
            );
        }
    },

    // Detects a Cloudflare / captcha interstitial, so the host can route
    // to the "Solve Cloudflare" flow instead of scraping garbage.
    // kolnovel is plain nginx today.
    async _safeFetch(url) {
        let html;
        try {
            html = await app.request(url);
        } catch (e) {
            const msg = (e && e.message) || String(e);
            if (/socket|connection|timed?\s*out|host lookup|network/i.test(msg)) {
                throw e;
            }
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
        const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch ? app.utils.cleanText(titleMatch[1]) : '';
        const blocked = [
            'Bot Verification',
            'You are being redirected...',
            'Un instant...',
            'Just a moment...',
            'Redirecting...',
        ];
        if (pageTitle && blocked.indexOf(pageTitle) !== -1) {
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
        return html;
    },
};

// Chapter markup minus anything that is not prose: scripts, styles, ad
// slots, inline event handlers and javascript: URLs.
function cleanContent(html) {
    return String(html || '')
        .replace(/<(script|style|noscript|iframe|ins)\b[\s\S]*?<\/\1>/gi, '')
        .replace(/<div[^>]*class="[^"]*code-block[^"]*"[\s\S]*?<\/div>/gi, '')
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/(href|src)\s*=\s*(["'])\s*(javascript|vbscript):[^"']*\2/gi, '$1=$2#$2')
        .trim();
}

// Convert a chapter HTML blob into clean reading paragraphs: block
// boundaries (<br>, </p>, <p>, </div>, newlines) become line breaks, the
// remaining tags go, entities are decoded, empties dropped.
function htmlToParagraphs(raw) {
    if (!raw) return [];
    const withBreaks = String(raw)
        .replace(/<\s*br\s*\/?\s*>/gi, '\n')
        .replace(/<\s*\/\s*p\s*>/gi, '\n')
        .replace(/<\s*p[^>]*>/gi, '\n')
        .replace(/<\s*\/\s*div\s*>/gi, '\n');
    const lines = stripTags(withBreaks).split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].replace(/\s+/g, ' ').trim();
        if (t) out.push(t);
    }
    return out;
}

// Decode HTML entities — hex + decimal numeric refs plus the common named
// ones. `&amp;` last so we don't double-decode.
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
