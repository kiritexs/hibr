// Chikari (https://chikari.moe) — where LightNovelWorld went: that site now
// says it has "merged into chikari.moe". Read entirely through JSON.
//
// Ported from LNReader's `plugins/english/chikari.ts` to this app's host
// API. Verified live 2026-10-25. Since 2026-12 Cloudflare challenges every
// request; the app hands that to its own browser for the user to pass.
//
//   - Listing:  /api/series?type=novel&sort=<popular|updated|…>&limit=60&offset=N
//               (was /api/novels?… until 2026-11, upstream #2810)
//               → { items[{ slug, title, cover_url, is_nsfw }], total }
//   - Search:   /api/series?type=novel&sort=popular&q=<q>&limit=60&offset=N
//   - Novel:    /api/novels/<slug>
//   - Chapters: /api/novels/<slug>/chapters?order=asc&limit=500&offset=N
//               (the server clamps `limit` to 500)
//   - Text:     /api/novels/<slug>/chapters/<n>/read
//               → { body: plain text, locked, lock_reason }
//
// Some chapters are early-access: `locked` with an empty body. Those are
// reported as locked rather than read as an empty chapter.
//
// The catalogue mixes in adult titles (`is_nsfw`). They are left out of
// browse and search, because the app's NSFW switch works per source and
// this source is not an adult one.

const BASE = 'https://chikari.moe';
const PAGE = 60;

const Source = {
    id: 'chikari',
    name: 'Chikari',
    lang: 'en',
    version: '1.0.1',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'sort',
            label: 'Sort by',
            type: 'select',
            default: 'popular',
            options: [
                { value: 'popular', label: 'Popular' },
                { value: 'trending', label: 'Trending' },
                { value: 'top_rated', label: 'Top rated' },
                { value: 'most_bookmarked', label: 'Most bookmarked' },
                { value: 'updated', label: 'Recently updated' },
                { value: 'added', label: 'Recently added' },
            ],
        },
    ],

    async getPopular(page, filters) {
        const sort = (filters && filters.sort) || 'popular';
        return this._list(`sort=${encodeURIComponent(sort)}`, page);
    },

    async getLatest(page) {
        return this._list('sort=updated', page);
    },

    async search(query, page) {
        const q = String(query || '').trim();
        if (!q) return [];
        return this._list(`sort=popular&q=${encodeURIComponent(q)}`, page);
    },

    async getNovelDetails(novelUrl) {
        const slug = this._slug(novelUrl);
        const t = await this._json(`${BASE}/api/novels/${encodeURIComponent(slug)}`);

        const names = function (list) {
            return (list || [])
                .map(function (x) {
                    return app.utils.cleanText(typeof x === 'string' ? x : (x && x.name) || '');
                })
                .filter(Boolean);
        };

        const chapters = [];
        for (let offset = 0, guard = 0; guard < 100; guard++) {
            const res = await this._json(
                `${BASE}/api/novels/${encodeURIComponent(slug)}/chapters` +
                    `?order=asc&limit=500&offset=${offset}`,
            );
            const items = (res && res.items) || [];
            for (const c of items) {
                if (!c || c.number == null) continue;
                chapters.push({
                    url: `${BASE}/novel/${encodeURIComponent(slug)}/${c.number}`,
                    name: app.utils.cleanText(c.title || '') || `Chapter ${c.number}`,
                    chapterNumber: Number(c.number),
                    dateUpload: c.created_at ? app.utils.parseDate(c.created_at) : null,
                });
            }
            offset += items.length;
            if (items.length === 0 || (res.total != null && offset >= res.total)) break;
        }

        return {
            title: app.utils.cleanText(t.title || '') || 'Untitled',
            author: names(t.authors).join(', ') || null,
            artist: null,
            description: String(t.description || '').trim() || null,
            coverUrl: t.cover_url || null,
            status:
                t.status === 'releasing'
                    ? 'ongoing'
                    : t.status === 'completed'
                      ? 'completed'
                      : t.status === 'hiatus'
                        ? 'hiatus'
                        : 'unknown',
            genres: names(t.genres),
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const m = String(chapterUrl).match(/\/novel\/([^/?#]+)\/([^/?#]+)/);
        if (!m) throw new Error('Chikari: unrecognised chapter URL');
        const r = await this._json(`${BASE}/api/novels/${m[1]}/chapters/${m[2]}/read`);
        if (r.locked) {
            throw new Error(
                '🔒 This chapter is locked on Chikari' +
                    (r.lock_reason === 'early_access' ? ' (early access).' : '.'),
            );
        }
        const paragraphs = String(r.body || '')
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map(function (l) {
                return l.trim();
            })
            .filter(Boolean);
        if (paragraphs.length === 0) throw new Error('Chikari: empty chapter');
        return {
            html: paragraphs
                .map(function (p) {
                    return '<p>' + escapeHtml(p) + '</p>';
                })
                .join(''),
            paragraphs: paragraphs,
        };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _list(query, page) {
        const res = await this._json(
            `${BASE}/api/series?type=novel&${query}&limit=${PAGE}&offset=${(page - 1) * PAGE}`,
        );
        const out = [];
        for (const item of (res && res.items) || []) {
            if (!item || !item.slug || item.is_nsfw) continue;
            out.push({
                url: `${BASE}/novel/${encodeURIComponent(item.slug)}`,
                title: app.utils.cleanText(item.title || '') || item.slug,
                coverUrl: item.cover_url || null,
            });
        }
        return out;
    },

    _slug(url) {
        const m = String(url).match(/\/novels?\/([^/?#]+)/);
        if (!m) throw new Error('Chikari: unrecognised novel URL');
        try {
            return decodeURIComponent(m[1]);
        } catch (e) {
            return m[1];
        }
    },

    async _json(url) {
        const body = await app.request(url, { headers: { Accept: 'application/json' } });
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error('Chikari: expected JSON but got something else (site may be down).');
        }
    },
};

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

module.exports = Source;
