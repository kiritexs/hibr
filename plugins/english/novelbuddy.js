// NovelBuddy (https://novelbuddy.me) — a large free catalogue, read
// entirely through its JSON API.
//
// Ported from LNReader's `plugins/english/novelbuddy.ts` to this app's host
// API. Verified live 2026-10-25 (no Cloudflare challenge for any UA).
//
//   - Listing:  api.novelbuddy.me/titles/search?sort=<views|latest|…>&page=N&limit=24
//               → data.items[{ id, url, name, cover }]
//   - Search:   …/titles/search?q=<q>&sort=views&page=N  (q ≤ 50 chars)
//   - Novel:    novelbuddy.me/<slug> → __NEXT_DATA__ initialManga (the
//               API wants the opaque id, which only the page carries)
//   - Chapters: api…/titles/<id>/chapters → the WHOLE list, newest first
//   - Text:     api…/titles/<id>/chapters/<chapterId> → data.chapter.content
//
// Novel URLs are the site pages; chapter URLs are the API endpoint, keyed
// by the two stable ids.

const SITE = 'https://novelbuddy.me';
const API = 'https://api.novelbuddy.me';

const Source = {
    id: 'novelbuddy',
    name: 'NovelBuddy',
    lang: 'en',
    version: '1.0.0',
    nsfw: false,
    baseUrl: SITE,

    filters: [
        {
            key: 'sort',
            label: 'Sort by',
            type: 'select',
            default: 'views',
            options: [
                { value: 'views', label: 'Most viewed' },
                { value: 'popular', label: 'Popular' },
                { value: 'rating', label: 'Rating' },
                { value: 'latest', label: 'Latest update' },
                { value: 'chapters', label: 'Most chapters' },
                { value: 'alphabetical', label: 'A–Z' },
            ],
        },
    ],

    async getPopular(page, filters) {
        const sort = (filters && filters.sort) || 'views';
        return this._list(`sort=${encodeURIComponent(sort)}`, page);
    },

    async getLatest(page) {
        return this._list('sort=latest', page);
    },

    async search(query, page) {
        // The API rejects a query over 50 characters with a 400.
        const q = String(query || '').trim().slice(0, 50);
        if (!q) return [];
        return this._list(`q=${encodeURIComponent(q)}&sort=views`, page);
    },

    async getNovelDetails(novelUrl) {
        const html = await app.request(novelUrl);
        const m = html.match(
            /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
        );
        if (!m) throw new Error('NovelBuddy: novel data not found on the page');
        const props = (JSON.parse(m[1]).props || {}).pageProps || {};
        const t = props.initialManga;
        if (!t || !t.id) throw new Error('NovelBuddy: novel not found');

        // The site lists some genres and authors twice.
        const names = function (list) {
            const out = [];
            for (const x of list || []) {
                const n = app.utils.cleanText((x && x.name) || '');
                if (n && out.indexOf(n) === -1) out.push(n);
            }
            return out;
        };
        const st = String(t.status || '').toLowerCase();

        const res = await this._json(`${API}/titles/${encodeURIComponent(t.id)}/chapters`);
        const rows = ((res && res.data && res.data.chapters) || []).slice().reverse();
        const chapters = [];
        for (let i = 0; i < rows.length; i++) {
            const c = rows[i];
            if (!c || !c.id) continue;
            chapters.push({
                url: `${API}/titles/${encodeURIComponent(t.id)}/chapters/${encodeURIComponent(c.id)}`,
                name: app.utils.cleanText(c.name || '') || `Chapter ${c.number || i + 1}`,
                chapterNumber: typeof c.number === 'number' ? c.number : i + 1,
                dateUpload: c.updated_at ? app.utils.parseDate(c.updated_at) : null,
            });
        }

        return {
            title: app.utils.cleanText(t.name || '') || 'Untitled',
            author: names(t.authors).join(', ') || null,
            artist: names(t.artists).join(', ') || null,
            description: htmlToParagraphs(t.summary || '').join('\n\n') || null,
            coverUrl: t.cover || null,
            status:
                st === 'ongoing'
                    ? 'ongoing'
                    : st === 'completed'
                      ? 'completed'
                      : st === 'hiatus'
                        ? 'hiatus'
                        : 'unknown',
            genres: names(t.genres),
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const res = await this._json(chapterUrl);
        const chapter = (res && res.data && res.data.chapter) || {};
        // The body carries empty <div>s where the site places ads.
        const html = cleanContent(chapter.content || '').replace(
            /<div\b[^>]*>\s*<\/div>/gi,
            '',
        );
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) throw new Error('NovelBuddy: empty chapter');
        return { html: html, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _list(query, page) {
        const res = await this._json(`${API}/titles/search?${query}&page=${page}&limit=24`);
        const data = (res && res.data) || {};
        const pg = data.pagination;
        if (pg && pg.total_pages && page > pg.total_pages) return [];
        const out = [];
        for (const item of data.items || []) {
            if (!item || !item.url) continue;
            out.push({
                url: app.utils.absoluteUrl(SITE, item.url),
                title: app.utils.cleanText(item.name || '') || item.slug,
                coverUrl: item.cover || null,
            });
        }
        return out;
    },

    async _json(url) {
        const body = await app.request(url, { headers: { Accept: 'application/json' } });
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error('NovelBuddy: expected JSON but got something else (site may be down).');
        }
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
