// أزورا مانجا — Azora Manga (https://azorafly.com), Korean/Chinese/Japanese novels
// translated into Arabic (the site also carries manhwa; only novels are
// listed here). The site is a Next.js front end over a JSON API at
// api.azorafly.com, which this plugin talks to directly.
//
// Ported from LNReader's `plugins/arabic/azorafly.ts` (v1.0.0) to this
// app's host API, and reworked. Verified live 2026-10-25, no Cloudflare.
// Upstream scraped the /novels page: it only ever saw page 1 (the site's
// later pages render their grid client-side), and only the ~20 chapters
// a novel's page shows. The API has every novel and every chapter.
//
//   - Listing:  /api/query?seriesType=NOVEL&orderBy=…&seriesStatus=…
//               &searchTerm=…&page=N&perPage=N → { posts, totalCount }
//   - Novel:    /api/post?postSlug=<slug> → { post: {...} }
//   - Chapters: /api/chapters?postId=<id> → { post: { chapters: [...] } }
//               (all of them, newest first, with their lock state)
//   - Text:     /api/chapter?mangaslug=<slug>&chapterslug=<chapter-N>
//               → { chapter: { content: '<p>…</p>', isLocked, … } }
//
// The API's search matches Latin text only (an Arabic term comes back as
// "everything"), while every novel's Arabic title sits in its
// `alternativeTitles`. An Arabic query is therefore matched here, against
// the one listing that carries those titles.

const BASE = 'https://azorafly.com';
const API = 'https://api.azorafly.com/api';
const PAGE = 24;
const ARABIC = /[؀-ۿ]/;

const Source = {
    id: 'azorafly',
    name: 'أزورا مانجا',
    lang: 'ar',
    version: '1.0.0',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'sort',
            label: 'الترتيب',
            type: 'select',
            default: 'totalViews',
            options: [
                { value: 'totalViews', label: 'الأكثر مشاهدة' },
                { value: 'lastChapterAddedAt', label: 'آخر تحديث' },
                { value: 'createdAt', label: 'الأحدث إضافة' },
            ],
        },
        {
            key: 'status',
            label: 'الحالة',
            type: 'select',
            default: '',
            options: [
                { value: '', label: 'الكل' },
                { value: 'ONGOING', label: 'مستمرة' },
                { value: 'COMPLETED', label: 'مكتملة' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        return this._query(page, {
            orderBy: filters.sort || 'totalViews',
            seriesStatus: filters.status || '',
        });
    },

    async getLatest(page) {
        return this._query(page, { orderBy: 'lastChapterAddedAt' });
    },

    async search(query, page) {
        const q = String(query || '').trim();
        if (!q) return [];
        if (!ARABIC.test(q)) return this._query(page, { searchTerm: q });
        if (page > 1) return [];
        return this._searchArabic(q);
    },

    async getNovelDetails(novelUrl) {
        const slug = this._slug(novelUrl);
        const res = await this._json(`${API}/post?postSlug=${encodeURIComponent(slug)}`);
        const n = res && res.post;
        if (!n || n.id == null) throw new Error('azorafly: novel not found');
        const list = await this._json(`${API}/chapters?postId=${n.id}`);
        const raw = (list && list.post && list.post.chapters) || [];
        const chapters = raw
            .filter(function (c) {
                return c && c.slug;
            })
            .sort(function (a, b) {
                return Number(a.number) - Number(b.number);
            })
            .map(function (c) {
                const title = app.utils.cleanText(c.title || '');
                const locked = c.isLocked === true || c.isAccessible === false;
                return {
                    url: chapterUrl(slug, c.slug),
                    name: (locked ? '🔒 ' : '') + `الفصل ${c.number}` + (title ? ` - ${title}` : ''),
                    chapterNumber: Number(c.number),
                    dateUpload: c.createdAt ? app.utils.parseDate(c.createdAt) : null,
                };
            });
        const alt = app.utils.cleanText(n.alternativeTitles || '');
        const about = htmlToParagraphs(n.postContent || '').join('\n\n');
        const description = [alt ? `العناوين الأخرى: ${alt}` : '', about].filter(Boolean).join('\n\n');
        return {
            title: app.utils.cleanText(n.postTitle || '') || slug,
            author: app.utils.cleanText(n.author || '') || null,
            artist: app.utils.cleanText(n.artist || '') || null,
            description: description || null,
            coverUrl: n.featuredImage || null,
            status: statusOf(n.seriesStatus),
            genres: (n.genres || [])
                .map(function (g) {
                    return app.utils.cleanText((g && g.name) || '');
                })
                .filter(Boolean),
            chapters: chapters,
        };
    },

    async getChapter(url) {
        const m = String(url).match(/\/series\/([^/?#]+)\/([^/?#]+)/);
        if (!m) throw new Error('azorafly: unrecognised chapter URL');
        const res = await this._json(
            `${API}/chapter?mangaslug=${encodeURIComponent(decode(m[1]))}` +
                `&chapterslug=${encodeURIComponent(decode(m[2]))}`,
        );
        const c = res && res.chapter;
        if (!c) throw new Error('azorafly: chapter not found');
        if (c.isLocked === true || c.isAccessible === false) {
            throw new Error('azorafly: هذا الفصل مقفل — افتحه على الموقع.');
        }
        const paragraphs = htmlToParagraphs(c.content || '');
        if (paragraphs.length === 0) throw new Error('azorafly: empty chapter');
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

    async _query(page, params) {
        let url = `${API}/query?seriesType=NOVEL&page=${page}&perPage=${PAGE}`;
        for (const k of Object.keys(params)) {
            if (params[k]) url += `&${k}=${encodeURIComponent(params[k])}`;
        }
        const res = await this._json(url);
        return ((res && res.posts) || []).map(card);
    },

    // Every novel with its Arabic titles comes only from /api/posts, whose
    // `novelPosts` is sized by `perPage` — so ask how many novels there
    // are, then take them in one go.
    async _searchArabic(q) {
        const head = await this._json(`${API}/posts?page=1&perPage=1`);
        const total = Math.min(Number(head && head.novelTotalCount) || 600, 2000);
        const res = await this._json(`${API}/posts?page=1&perPage=${total}`);
        const novels = (res && res.novelPosts) || [];
        const term = q.replace(/\s+/g, ' ');
        return novels
            .filter(function (n) {
                return (
                    String(n.alternativeTitles || '').indexOf(term) !== -1 ||
                    String(n.postTitle || '').indexOf(term) !== -1
                );
            })
            .map(card);
    },

    _slug(url) {
        const m = String(url).match(/\/series\/([^/?#]+)/);
        if (!m) throw new Error('azorafly: unrecognised URL');
        return decode(m[1]);
    },

    async _json(url) {
        const body = await app.request(url, { headers: { Accept: 'application/json' } });
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error('azorafly: expected JSON but got something else (site may be down).');
        }
    },
};

function card(n) {
    return {
        url: `${BASE}/series/${encodeURIComponent(n.slug)}`,
        title: app.utils.cleanText(n.postTitle || '') || n.slug,
        coverUrl: n.featuredImage || null,
    };
}

function chapterUrl(slug, chapterSlug) {
    return `${BASE}/series/${encodeURIComponent(slug)}/${encodeURIComponent(chapterSlug)}`;
}

function statusOf(s) {
    switch (String(s || '').toUpperCase()) {
        case 'ONGOING':
            return 'ongoing';
        case 'COMPLETED':
            return 'completed';
        case 'HIATUS':
            return 'hiatus';
        case 'CANCELLED':
        case 'DROPPED':
            return 'cancelled';
        default:
            return 'unknown';
    }
}

function decode(s) {
    try {
        return decodeURIComponent(s);
    } catch (e) {
        return s;
    }
}

// Block-level tags become line breaks; every non-empty line is a
// paragraph. (The text arrives as WordPress-style <p> runs, with
// `&nbsp;` spacer paragraphs between them.)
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

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

module.exports = Source;
