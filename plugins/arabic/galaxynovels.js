// Galaxy Novels (https://galaxynovels.com) — a large Arabic catalogue on
// a custom WordPress reader ("wor-").
//
// Ported from LNReader's `plugins/arabic/galaxynovels.ts` (v1.1.1, with
// the fix for the 30-chapter page) to this app's host API. Verified live
// 2026-10-25: plain WordPress, no Cloudflare.
//
//   - Listing:  /novels/?sort=popular&period=<month|week|all>&page=N,
//               /novels/?sort=new&page=N, /recent/?page=N
//               → article.wor-novel-card
//   - Search:   the site's own JSON index — search/manifest.json → .index
//               → { items[{ t: title, u: url, c: cover, s: alt title }] },
//               filtered here (the site searches client-side too)
//   - Novel:    the page renders only 30 chapters; the FULL list is the
//               `pack_url` JSON named by [data-wor-chapters-container]'s
//               data-manifest-url (1797 chapters for the largest novel)
//   - Text:     .wor-reader-text-surface, minus [data-wor-decoy] and
//               [hidden] nodes planted to poison scrapers

const BASE = 'https://galaxynovels.com';
const SEARCH_MANIFEST = `${BASE}/wp-content/uploads/wor-reader-cache/search/manifest.json`;
const SEARCH_PAGE = 20;

const Source = {
    id: 'galaxynovels',
    name: 'Galaxy Novels',
    lang: 'ar',
    version: '1.0.0',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'sort',
            label: 'الترتيب',
            type: 'select',
            default: 'popular',
            options: [
                { value: 'popular', label: 'الأكثر شعبية' },
                { value: 'new', label: 'الأحدث' },
                { value: 'recent', label: 'آخر التحديثات' },
            ],
        },
        {
            key: 'period',
            label: 'الفترة (للأكثر شعبية)',
            type: 'select',
            default: 'month',
            options: [
                { value: 'month', label: 'هذا الشهر' },
                { value: 'week', label: 'هذا الأسبوع' },
                { value: 'all', label: 'كل الأوقات' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        const sort = filters.sort || 'popular';
        let url;
        if (sort === 'new') url = `${BASE}/novels/?sort=new&page=${page}`;
        else if (sort === 'recent') url = `${BASE}/recent/?page=${page}`;
        else {
            url =
                `${BASE}/novels/?sort=popular&period=` +
                encodeURIComponent(filters.period || 'month') +
                `&page=${page}`;
        }
        return this._parseList(await this._fetch(url));
    },

    async getLatest(page) {
        return this._parseList(await this._fetch(`${BASE}/recent/?page=${page}`));
    },

    async search(query, page) {
        const term = String(query || '').trim().toLowerCase();
        if (!term) return [];
        const manifest = await this._json(SEARCH_MANIFEST);
        if (!manifest.index) return [];
        const index = await this._json(app.utils.absoluteUrl(BASE, manifest.index));
        const hits = (index.items || []).filter(function (n) {
            return (
                String(n.t || '').toLowerCase().indexOf(term) !== -1 ||
                String(n.s || '').toLowerCase().indexOf(term) !== -1
            );
        });
        return hits.slice((page - 1) * SEARCH_PAGE, page * SEARCH_PAGE).map(function (n) {
            return {
                url: app.utils.absoluteUrl(BASE, n.u),
                title: app.utils.cleanText(n.t || ''),
                coverUrl: n.c ? app.utils.absoluteUrl(BASE, n.c) : null,
            };
        });
    },

    async getNovelDetails(novelUrl) {
        const html = await this._fetch(novelUrl);
        const doc = await app.parseHtml(html);

        const h1 = await doc.querySelector('h1');
        const img = await doc.querySelector('img.wor-cover-img');
        const src = img ? (await img.attr('data-src')) || (await img.attr('src')) || '' : '';
        const authorEl = await doc.querySelector('p.wor-single-hero__meta-text span');
        const summaryEl = await doc.querySelector('.wor-single-summary__text');

        const genres = [];
        for (const a of await doc.querySelectorAll('a.wor-tag-pill')) {
            const t = app.utils.cleanText(await a.text());
            if (t && genres.indexOf(t) === -1) genres.push(t);
        }

        const statusEl = await doc.querySelector('span.wor-cover-status');
        const st = statusEl ? app.utils.cleanText(await statusEl.text()) : '';
        const status =
            st === 'مستمرة' ? 'ongoing' : st === 'مكتملة' ? 'completed' : st === 'متوقفة' ? 'hiatus' : 'unknown';

        return {
            title: h1 ? app.utils.cleanText(await h1.text()) : 'بدون عنوان',
            author: authorEl ? app.utils.cleanText(await authorEl.text()) || null : null,
            artist: null,
            description: summaryEl
                ? htmlToParagraphs(await summaryEl.html()).join('\n\n') || null
                : null,
            coverUrl: src ? app.utils.absoluteUrl(BASE, src) : null,
            status: status,
            genres: genres,
            chapters: await this._chapters(doc),
        };
    },

    async getChapter(chapterUrl) {
        const doc = await app.parseHtml(await this._fetch(chapterUrl));
        for (const decoy of await doc.querySelectorAll('[data-wor-decoy], [hidden]')) {
            await decoy.remove();
        }
        const content =
            (await doc.querySelector('.wor-reader-text-surface')) ||
            (await doc.querySelector('article.wor-chapter-content')) ||
            (await doc.querySelector('.wor-chapter-text')) ||
            (await doc.querySelector('.entry-content'));
        if (!content) throw new Error('galaxynovels: chapter content not found');
        const html = cleanContent(await content.html());
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) throw new Error('galaxynovels: empty chapter');
        return { html: html, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    // The full list from the chapter pack; the 30 rendered rows only when
    // there is no pack to be had.
    async _chapters(doc) {
        const box = await doc.querySelector('[data-wor-chapters-container]');
        let packUrl = box ? (await box.attr('data-index-url')) || '' : '';
        const manifestUrl = box ? (await box.attr('data-manifest-url')) || '' : '';
        if (!packUrl && manifestUrl) {
            try {
                packUrl = (await this._json(app.utils.absoluteUrl(BASE, manifestUrl))).pack_url || '';
            } catch (e) {
                packUrl = '';
            }
        }
        if (packUrl) {
            try {
                const pack = await this._json(app.utils.absoluteUrl(BASE, packUrl));
                const out = [];
                for (const c of pack.chapters || []) {
                    if (!c || !c.url) continue;
                    const label = app.utils.cleanText(c.label || '');
                    const title = app.utils.cleanText(c.title || '');
                    out.push({
                        url: app.utils.absoluteUrl(BASE, c.url),
                        name: (label + (title ? ': ' + title : '')) || `الفصل ${out.length + 1}`,
                        chapterNumber: typeof c.position === 'number' ? c.position : out.length + 1,
                        dateUpload: c.date_iso ? app.utils.parseDate(c.date_iso) : null,
                    });
                }
                if (out.length) return out;
            } catch (e) {
                // fall through to the rendered rows
            }
        }
        const out = [];
        for (const row of await doc.querySelectorAll('article.wor-novel-chapter-item')) {
            const a =
                (await row.querySelector('h3 a')) ||
                (await row.querySelector('a.wor-novel-chapter-item__num'));
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            if (!href) continue;
            const num = href.match(/chapter-(\d+)/);
            out.push({
                url: app.utils.absoluteUrl(BASE, href),
                name: app.utils.cleanText(await a.text()) || `الفصل ${out.length + 1}`,
                chapterNumber: num ? parseInt(num[1], 10) : out.length + 1,
                dateUpload: null,
            });
        }
        return out;
    },

    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const out = [];
        const seen = {};
        for (const card of await doc.querySelectorAll('article.wor-novel-card')) {
            const link = await card.querySelector('a.wor-novel-card__cover');
            const titleA = await card.querySelector('h3 a');
            const href = link ? (await link.attr('href')) || '' : '';
            const title = titleA ? app.utils.cleanText(await titleA.text()) : '';
            if (!href || !title) continue;
            const url = app.utils.absoluteUrl(BASE, href);
            if (seen[url]) continue;
            seen[url] = true;
            const img = await card.querySelector('img.wor-cover-img');
            const src = img ? (await img.attr('data-src')) || (await img.attr('src')) || '' : '';
            out.push({ url: url, title: title, coverUrl: src ? app.utils.absoluteUrl(BASE, src) : null });
        }
        return out;
    },

    async _json(url) {
        const body = await app.request(url, { headers: { Accept: 'application/json' } });
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error('galaxynovels: expected JSON but got something else (site may be down).');
        }
    },

    async _fetch(url) {
        const html = await app.request(url);
        const t = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = t ? app.utils.cleanText(t[1]) : '';
        if (pageTitle === 'Just a moment...') throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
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
