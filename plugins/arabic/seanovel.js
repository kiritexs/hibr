// بحر الروايات — Seanovel (https://seanovel.org), Korean/Chinese/Japanese
// novels translated into Arabic. A Next.js site with a small JSON API.
//
// Ported from LNReader's `plugins/arabic/seanovel.ts` (v1.0.0) to this
// app's host API, and corrected. Verified live 2026-10-25, no Cloudflare.
//
//   - Listing:  /api/novels → EVERY novel (223), newest update first,
//               every time. The API ignores `sort`, `page`, `limit` and
//               `offset` outright — upstream's "most viewed" was really
//               "last updated", and its page 2 repeated page 1 — so
//               sorting, the origin filter, search and paging all happen
//               here, over that one list. It carries no view counts, so
//               "popular" is the best-rated.
//   - Novel:    /api/novel/<slug> → details + the whole chapter list
//   - Text:     /novels/<slug>/chapters/<id> — a Next.js page; the
//               paragraphs are the `initialParagraphs` array inside the
//               `self.__next_f.push(...)` RSC chunks

const BASE = 'https://seanovel.org';
const PAGE = 30;

const Source = {
    id: 'seanovel',
    name: 'بحر الروايات',
    lang: 'ar',
    version: '1.0.1',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'sort',
            label: 'الترتيب',
            type: 'select',
            default: 'rating',
            options: [
                { value: 'rating', label: 'الأعلى تقييمًا' },
                { value: 'latest', label: 'آخر تحديث' },
                { value: 'chapters', label: 'عدد الفصول' },
            ],
        },
        {
            key: 'origin',
            label: 'الأصل',
            type: 'select',
            default: '',
            options: [
                { value: '', label: 'الكل' },
                { value: 'korean', label: 'كورية' },
                { value: 'chinese', label: 'صينية' },
                { value: 'japanese', label: 'يابانية' },
                { value: 'english', label: 'إنجليزية' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        let list = await this._all();
        if (filters.origin) {
            list = list.filter(function (n) {
                return String(n.origin || '').toLowerCase() === filters.origin;
            });
        }
        return this._page(this._sorted(list, filters.sort || 'rating'), page);
    },

    async getLatest(page) {
        return this._page(this._sorted(await this._all(), 'latest'), page);
    },

    async search(query, page) {
        const term = String(query || '').trim().toLowerCase();
        if (!term) return [];
        const hits = (await this._all()).filter(function (n) {
            return (
                String(n.title_ar || '').toLowerCase().indexOf(term) !== -1 ||
                String(n.title_original || '').toLowerCase().indexOf(term) !== -1 ||
                String(n.author || '').toLowerCase().indexOf(term) !== -1
            );
        });
        return this._page(hits, page);
    },

    async getNovelDetails(novelUrl) {
        const slug = this._slug(novelUrl);
        const n = await this._json(`${BASE}/api/novel/${encodeURIComponent(slug)}`);
        const st = String(n.status || '').toLowerCase();
        const status =
            st === 'ongoing'
                ? 'ongoing'
                : st === 'completed'
                  ? 'completed'
                  : st === 'hiatus'
                    ? 'hiatus'
                    : st === 'dropped' || st === 'cancelled'
                      ? 'cancelled'
                      : 'unknown';
        const chapters = (n.chapters || [])
            .filter(function (c) {
                return c && c.id != null;
            })
            .sort(function (a, b) {
                return a.id - b.id;
            })
            .map(function (c, i) {
                return {
                    url: `${BASE}/novels/${encodeURIComponent(slug)}/chapters/${c.id}`,
                    name: app.utils.cleanText(c.title || '') || `الفصل ${c.id}`,
                    chapterNumber: i + 1,
                    dateUpload: c.date ? app.utils.parseDate(isoDate(c.date)) : null,
                };
            });
        return {
            title: app.utils.cleanText(n.title_ar || n.title_original || '') || 'بدون عنوان',
            author: app.utils.cleanText(n.author || '') || null,
            artist: null,
            description: String(n.description || '').trim() || null,
            coverUrl: coverUrl(slug),
            status: status,
            genres: (n.genres || [])
                .map(function (g) {
                    return app.utils.cleanText(String(g));
                })
                .filter(Boolean),
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const html = await app.request(chapterUrl);
        const chunks = [];
        const re = /self\.__next_f\.push\(\s*\[\s*\d+\s*,\s*("(?:[^"\\]|\\.)*")\s*\]/g;
        let m;
        while ((m = re.exec(html))) {
            try {
                chunks.push(JSON.parse(m[1]));
            } catch (e) {
                // an unparseable chunk carries nothing we need
            }
        }
        const paragraphs = initialParagraphs(chunks.join(''));
        if (paragraphs.length === 0) {
            throw new Error('seanovel: chapter text not found (open it in the browser).');
        }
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

    async _all() {
        const list = await this._json(`${BASE}/api/novels`);
        // Every list here is filtered from the whole catalogue, so an empty
        // catalogue is the site having no novels — not "no results". Since
        // 2026-12 the site shows only "قريباً" (coming soon) and the API
        // answers []; say so instead of showing an empty list.
        if (Array.isArray(list) && list.length === 0) {
            throw new Error('بحر الروايات لا يعرض أي رواية حالياً (الموقع يقول: قريباً). جرّب لاحقاً.');
        }
        return Array.isArray(list) ? list : [];
    },

    // Newest update / best rated / longest first. (The API's own order is
    // already newest-update-first; sorting again keeps that true if it
    // ever changes.)
    _sorted(list, sort) {
        const by = {
            latest: function (n) {
                return Date.parse(isoDate(n.last_updated)) || 0;
            },
            rating: function (n) {
                return Number(n.rating) || 0;
            },
            chapters: function (n) {
                return Number(n.chapters_count) || 0;
            },
        }[sort];
        if (!by) return list;
        return list.slice().sort(function (a, b) {
            return by(b) - by(a);
        });
    },

    _page(list, page) {
        return list.slice((page - 1) * PAGE, page * PAGE).map(function (n) {
            return {
                url: `${BASE}/novels/${encodeURIComponent(n.slug)}`,
                title: app.utils.cleanText(n.title_ar || n.title_original || '') || n.slug,
                coverUrl: coverUrl(n.slug),
            };
        });
    },

    _slug(url) {
        const m = String(url).match(/\/novels\/([^/?#]+)/);
        if (!m) throw new Error('seanovel: unrecognised URL');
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
            throw new Error('seanovel: expected JSON but got something else (site may be down).');
        }
    },
};

// The API's timestamps carry microseconds ("…21:18:29.723510Z"), which
// QuickJS's Date cannot parse: every date read as NaN, so "latest" did not
// sort at all and no chapter had a date. Milliseconds are all it takes.
function isoDate(s) {
    return String(s || '').replace(/(\.\d{3})\d+/, '$1');
}

function coverUrl(slug) {
    return `${BASE}/api/novel/${encodeURIComponent(slug)}/cover?type=webp`;
}

// The `initialParagraphs` array out of the joined RSC payload: find the
// key, take the bracket-balanced array after it, and parse it.
//
// The scan skips string literals: translated chapters quote things like
// "انظر [ملاحظة]" often enough that a bare depth counter cut ~4% of
// chapters short at a bracket inside a paragraph, and the slice then failed
// to parse (LNReader found the same, upstream #2583). Should the array ever
// arrive with its quotes escaped one level deep, the string-aware scan finds
// no end; the bare counter and an unescape are the fallback.
function initialParagraphs(payload) {
    const at = payload.indexOf('initialParagraphs');
    if (at < 0) return [];
    const start = payload.indexOf('[', at);
    if (start < 0) return [];
    let list = parseSlice(payload, start, true, false);
    if (!list) list = parseSlice(payload, start, false, true);
    return (Array.isArray(list) ? list : [])
        .filter(function (p) {
            return typeof p === 'string' && p.trim();
        })
        .map(function (p) {
            return p.trim();
        });
}

// The JSON value that opens at `start`, parsed — or null. `skipStrings`
// ignores brackets inside string literals; `unescape` undoes one level of
// quote escaping before parsing.
function parseSlice(payload, start, skipStrings, unescape) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < payload.length; i++) {
        const ch = payload[i];
        if (inString) {
            if (ch === '\\') i++;
            else if (ch === '"') inString = false;
            continue;
        }
        const open = ch === '[' || (skipStrings && ch === '{');
        const close = ch === ']' || (skipStrings && ch === '}');
        if (skipStrings && ch === '"') inString = true;
        else if (open) depth++;
        else if (close && --depth === 0) {
            let raw = payload.substring(start, i + 1);
            if (unescape) raw = raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
            try {
                return JSON.parse(raw);
            } catch (e) {
                return null;
            }
        }
    }
    return null;
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

module.exports = Source;
