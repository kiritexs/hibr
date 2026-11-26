// مكتبة الخيال (mtlarabic.com) — Arabic machine-translated novels.
//
// Ported from LNReader's `plugins/arabic/mtlarabic.ts` (v1.0.0) to this
// app's host API. Verified live 2026-10-25: plain LiteSpeed, no Cloudflare.
//
// The site renders every page from a `<script type="application/json">`
// island rather than markup, so this plugin reads JSON out of the HTML:
//
//   - Listing:  /novels?sort=<latest_update|-num_chapters>[&category=…]&page=N
//               → island __NOVELS__ { items[], pagination.totalPages }
//   - Search:   /novels?q=<term>&page=N  → same island
//   - Novel:    /<slug>    → island __NOVEL__ (name, description, type,
//               status, image) — but only the first 100 chapters
//   - Chapters: /<slug>/1  → island __NOVEL__.chapters, the WHOLE list in
//               one request (6104 for the largest novel)
//   - Text:     /<slug>/<number> → island __CHAPTER__.content, plain text
//               with paragraphs separated by blank lines (CRLF possible)
//
// The site rate-limits to 100 requests per 15 minutes per IP
// (`ratelimit-policy: 100;w=900`), which is why the chapter list comes off
// the reader page — the paginated API would spend 13 requests opening one
// long novel. Slugs are Arabic, so every URL is built with
// encodeURIComponent (QuickJS has no `URL`).

const BASE = 'https://mtlarabic.com';

const Source = {
    id: 'mtlarabic',
    name: 'مكتبة الخيال',
    lang: 'ar',
    version: '1.0.0',
    nsfw: false,
    baseUrl: BASE,

    // The site's own two sort options and five categories; anything else
    // is accepted by the endpoint and silently ignored.
    filters: [
        {
            key: 'sort',
            label: 'الترتيب حسب',
            type: 'select',
            default: '-num_chapters',
            options: [
                { value: '-num_chapters', label: 'عدد الفصول - من أعلى لأقل' },
                { value: 'latest_update', label: 'آخر تحديث' },
            ],
        },
        {
            key: 'category',
            label: 'التصنيفات',
            type: 'select',
            default: '',
            options: [
                { value: '', label: 'الكل' },
                { value: 'تاريخي', label: 'تاريخي' },
                { value: 'حضري', label: 'حضري' },
                { value: 'خيال', label: 'خيال' },
                { value: 'خيال علمي', label: 'خيال علمي' },
                { value: 'رياضي', label: 'رياضي' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        return this._listing(
            `sort=${encodeURIComponent(filters.sort || '-num_chapters')}` +
                (filters.category
                    ? `&category=${encodeURIComponent(filters.category)}`
                    : ''),
            page,
        );
    },

    async getLatest(page) {
        return this._listing('sort=latest_update', page);
    },

    async search(query, page) {
        const term = String(query || '').trim();
        if (!term) return [];
        return this._listing(`q=${encodeURIComponent(term)}`, page);
    },

    async getNovelDetails(novelUrl) {
        const slug = this._slug(novelUrl);
        const detail = this._island(
            await this._fetch(`${BASE}/${encodeURIComponent(slug)}`),
            '__NOVEL__',
        );
        const reader = this._island(
            await this._fetch(`${BASE}/${encodeURIComponent(slug)}/1`),
            '__NOVEL__',
        );

        const st = String(detail.status || '');
        const status = st.includes('مستمرة')
            ? 'ongoing'
            : st.includes('مكتمل')
              ? 'completed'
              : 'unknown';

        const chapters = [];
        for (const c of reader.chapters || []) {
            if (!c || c.number == null) continue;
            chapters.push({
                url: `${BASE}/${encodeURIComponent(slug)}/${c.number}`,
                name: app.utils.cleanText(c.title || '') || `الفصل ${c.number}`,
                chapterNumber: Number(c.number),
                dateUpload: c.approvalDate
                    ? app.utils.parseDate(c.approvalDate)
                    : null,
            });
        }

        return {
            title: app.utils.cleanText(detail.name || '') || 'بدون عنوان',
            // The site publishes the Chinese source title, never an author,
            // so this stays empty rather than invented.
            author: null,
            artist: null,
            description: String(detail.description || '').trim() || null,
            coverUrl: coverUrl(detail.image),
            status: status,
            genres: detail.type ? [app.utils.cleanText(detail.type)] : [],
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const chapter = this._island(await this._fetch(chapterUrl), '__CHAPTER__');
        const paragraphs = String(chapter.content || '')
            .replace(/\r\n/g, '\n')
            .split(/\n{2,}/)
            .map(function (p) {
                return p.trim();
            })
            .filter(Boolean);
        if (paragraphs.length === 0) {
            throw new Error('mtlarabic: empty chapter content');
        }
        // Plain text, so it is escaped before becoming markup: a chapter
        // that happens to contain `<` must not be parsed as HTML.
        const html = paragraphs
            .map(function (p) {
                return '<p>' + escapeHtml(p).replace(/\n/g, '<br>') + '</p>';
            })
            .join('');
        return {
            html: html,
            paragraphs: paragraphs.map(function (p) {
                return p.replace(/\s*\n\s*/g, ' ');
            }),
        };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _listing(query, page) {
        const listing = this._island(
            await this._fetch(`${BASE}/novels?${query}&page=${page}`),
            '__NOVELS__',
        );
        // The server clamps an out-of-range page to an empty listing; say
        // so explicitly rather than rely on it.
        const total = listing.pagination && listing.pagination.totalPages;
        if (total && page > total) return [];
        const out = [];
        for (const item of listing.items || []) {
            if (!item || !item.slug) continue;
            out.push({
                url: `${BASE}/${encodeURIComponent(item.slug)}`,
                title: app.utils.cleanText(item.name || '') || item.slug,
                coverUrl: coverUrl(item.image),
            });
        }
        return out;
    },

    // The slug is the first path segment of a novel or chapter URL, kept
    // decoded so it can be re-encoded exactly once.
    _slug(url) {
        const m = String(url).match(/^https?:\/\/[^/]+\/([^/?#]+)/);
        if (!m) throw new Error('mtlarabic: unrecognised URL ' + url);
        try {
            return decodeURIComponent(m[1]);
        } catch (e) {
            return m[1];
        }
    },

    _island(html, id) {
        const m = html.match(
            new RegExp(
                '<script id="' + id + '" type="application/json">([\\s\\S]*?)</script>',
            ),
        );
        if (!m) {
            throw new Error(
                'mtlarabic: page data "' + id + '" not found ' +
                    '(the site may be down or have changed).',
            );
        }
        return JSON.parse(m[1]);
    },

    async _fetch(url) {
        const html = await app.request(url);
        const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch ? app.utils.cleanText(titleMatch[1]) : '';
        if (['Just a moment...', 'Attention Required! | Cloudflare'].indexOf(pageTitle) !== -1) {
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
        return html;
    },
};

// `image` is a bare filename under /images/novels/ — unless the site ever
// hands out a full URL, which is passed through untouched.
function coverUrl(image) {
    const s = String(image || '').trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s)) return s;
    return `${BASE}/images/novels/${encodeURIComponent(s)}`;
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

module.exports = Source;
