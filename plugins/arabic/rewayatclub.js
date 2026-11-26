// Rewayat Club — Arabic novel source (https://rewayat.club).
//
// Ported to the Novel-reader plugin contract (module.exports = { id, name,
// lang, version, baseUrl, getPopular, getLatest, search, getNovelDetails,
// getChapter }) from LNReader's `plugins/arabic/rewayatclub.ts`, rewritten
// against THIS app's host API (app.request / app.parseHtml / app.utils) —
// no cheerio, no fetchApi. Same shape as the bundled kolnovel plugin.
//
// Data model (verified live 2026-06-21):
//   - Listing / search / chapters / chapter-content all come from a clean
//     JSON API at https://api.rewayat.club. The chapters endpoint accepts
//     `page_size=5000`, so a whole novel's chapter list arrives in ONE
//     request (4000+ chapters) — no 60 s-timeout risk from per-page loops.
//   - Novel METADATA (title / summary / genres / status / cover) is scraped
//     from the Nuxt-rendered novel page HTML at https://rewayat.club, which
//     server-renders those fields. Cover is pulled from the `__NUXT__`
//     hydration blob (api-relative path).
//
// URL convention: our stored `url` is the browsable novel/chapter URL on
// rewayat.club; the API slug/number are derived from it on demand.

const SITE = 'https://rewayat.club';
const API = 'https://api.rewayat.club';

const Source = {
    id: 'rewayatclub',
    name: 'Rewayat Club',
    lang: 'ar',
    version: '1.2.0',
    nsfw: false,
    baseUrl: SITE,

    // Source search filters — rendered by the app's "Filter" tab. The
    // chosen values come back as a trailing `filters` arg to getPopular:
    // { categories: '<id>', sort: '<key>', genre: ['<id>', ...] }.
    filters: [
        {
            key: 'categories',
            label: 'الفئة',
            type: 'select',
            default: '0',
            options: [
                { value: '0', label: 'جميع الروايات' },
                { value: '1', label: 'مترجمة' },
                { value: '2', label: 'مؤلفة' },
                { value: '3', label: 'مكتملة' },
            ],
        },
        {
            key: 'sort',
            label: 'الترتيب',
            type: 'select',
            default: '-num_chapters',
            options: [
                { value: '-num_chapters', label: 'عدد الفصول (تنازلي)' },
                { value: 'num_chapters', label: 'عدد الفصول (تصاعدي)' },
                { value: 'english', label: 'الاسم (أ→ي)' },
                { value: '-english', label: 'الاسم (ي→أ)' },
            ],
        },
        {
            key: 'genre',
            label: 'التصنيفات',
            type: 'multiselect',
            default: [],
            options: [
                { value: '1', label: 'كوميديا' },
                { value: '2', label: 'أكشن' },
                { value: '3', label: 'دراما' },
                { value: '4', label: 'فانتازيا' },
                { value: '5', label: 'مهارات القتال' },
                { value: '6', label: 'مغامرة' },
                { value: '7', label: 'رومانسي' },
                { value: '8', label: 'خيال علمي' },
                { value: '9', label: 'الحياة المدرسية' },
                { value: '10', label: 'قوى خارقة' },
                { value: '11', label: 'سحر' },
                { value: '12', label: 'رياضة' },
                { value: '13', label: 'رعب' },
                { value: '14', label: 'حريم' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        const type = filters.categories || '0';
        const ordering = filters.sort || '-num_chapters';
        const genres = Array.isArray(filters.genre) ? filters.genre : [];
        let link = `${API}/api/novels/?type=${type}&ordering=${ordering}&page=${page}`;
        for (const g of genres) link += `&genre=${encodeURIComponent(g)}`;
        return this._parseNovels(await this._getJson(link));
    },

    async getLatest(page) {
        // Weekly-updated list lives on the SITE host (not the API host).
        // Its rows wrap the novel under `.novel`; `_parseNovels` handles
        // both that and the flat novels-list shape.
        const data = await this._getJson(
            `${SITE}/api/chapters/weekly/list/?page=${page}`,
        );
        return this._parseNovels(data);
    },

    async search(query, page) {
        const data = await this._getJson(
            `${API}/api/novels/?type=0&ordering=-num_chapters&page=${page}` +
                `&search=${encodeURIComponent(query)}`,
        );
        return this._parseNovels(data);
    },

    async getNovelDetails(novelUrl) {
        const slug = this._novelSlug(novelUrl);
        const html = await this._safeFetch(novelUrl);
        const doc = await app.parseHtml(html);

        // Title — Vuetify heading; fall back to og:title / <title>.
        let title = '';
        const titleEl = await doc.querySelector('h1.primary--text span');
        if (titleEl) title = app.utils.cleanText(await titleEl.text());
        if (!title) {
            const og = await doc.querySelector('meta[property="og:title"]');
            if (og) title = app.utils.cleanText((await og.attr('content')) || '');
        }

        // Summary.
        let description = null;
        const sumEl = await doc.querySelector('div.text-pre-line span');
        if (sumEl) description = app.utils.cleanText(await sumEl.text());

        // Genres — the slide-group anchors. Status — a chip whose text is a
        // known status word; everything else in that group is a genre.
        const statusMap = {
            'مكتملة': 'completed',
            'متوقفة': 'hiatus',
            'مستمرة': 'ongoing',
        };
        const genres = [];
        let status = 'unknown';
        const chipEls = await doc.querySelectorAll(
            '.v-slide-group__content a, div.v-slide-group__content span.v-chip__content',
        );
        for (const el of chipEls) {
            const text = app.utils.cleanText(await el.text());
            if (!text) continue;
            if (statusMap[text]) {
                status = statusMap[text];
            } else if (genres.indexOf(text) === -1) {
                genres.push(text);
            }
        }

        // Cover — pulled from the __NUXT__ hydration blob.
        let coverUrl = null;
        const coverMatch = html.match(/poster_url:"([^"]+)"/);
        if (coverMatch) {
            coverUrl = posterUrl(coverMatch[1].replace(/\\u002F/g, '/'));
        }
        if (!coverUrl) {
            const ogImg = await doc.querySelector('meta[property="og:image"]');
            if (ogImg) {
                const src = (await ogImg.attr('content')) || '';
                coverUrl = src || null;
            }
        }

        // Chapters — ONE request with a large page_size (API caps fine).
        const chapters = [];
        const chData = await this._getJson(
            `${API}/api/chapters/${slug}/?ordering=number&page_size=5000`,
        );
        const results = (chData && chData.results) || [];
        for (const item of results) {
            chapters.push({
                url: `${SITE}/novel/${slug}/${item.number}`,
                name: app.utils.cleanText(item.title) || `الفصل ${item.number}`,
                chapterNumber:
                    typeof item.number === 'number'
                        ? item.number
                        : parseFloat(item.number) || null,
                dateUpload: item.date ? app.utils.parseDate(item.date) : null,
            });
        }

        return {
            title: title,
            author: null, // rewayat.club doesn't expose a per-novel author
            description: description,
            coverUrl: coverUrl,
            status: status,
            genres: genres,
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        // chapterUrl = https://rewayat.club/novel/<slug>/<number>
        const m = chapterUrl.match(/\/novel\/([^/]+)\/([^/?#]+)/);
        if (!m) throw new Error('rewayatclub: unrecognised chapter URL');
        const slug = m[1];
        const number = m[2];
        const data = await this._getJson(
            `${API}/api/chapters/${slug}/${number}`,
        );
        // `content` is an array-of-arrays of HTML fragments, joined with
        // a <br> tag rather than a newline character.
        //
        // The host's HTML parser collapses runs of whitespace, newlines
        // included, so joining on a newline erased every boundary between
        // chunks and the whole chapter rendered as one unbroken wall —
        // which the downloader then wrote to disk that way. The parser
        // flushes a paragraph on <br>, and htmlToParagraphs below maps
        // <br> straight back to a newline, so the `paragraphs` field
        // returned alongside is byte-identical to before. Upstream
        // LNReader joins this same array the same way.
        let raw = '';
        if (data && data.content != null) {
            raw = flatten(data.content).join('<br>');
        }
        const paragraphs = htmlToParagraphs(raw);
        // `html` alongside `paragraphs`, never instead of it.
        //
        // The host prefers `html` when present and falls back to
        // `paragraphs`, so sending both means an older app build keeps
        // working unchanged while a newer one can render what the text
        // pass throws away — images especially, which `stripTags`
        // destroys here before the app ever sees them.
        return { html: raw, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    // GET + JSON.parse with a clear error on a non-JSON (e.g. Cloudflare)
    // body so the host surfaces a useful message instead of a parse crash.
    async _getJson(url) {
        const body = await app.request(url);
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error(
                'rewayatclub: expected JSON but got something else ' +
                    '(source may be behind Cloudflare or down).',
            );
        }
    },

    // HTML fetch + Cloudflare/captcha interstitial detection (mirrors the
    // kolnovel plugin) — throws a clear, actionable error the host turns
    // into the "Solve Cloudflare" flow instead of scraping garbage.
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

    _novelSlug(novelUrl) {
        const m = novelUrl.match(/\/novel\/([^/?#]+)/);
        return m ? m[1] : novelUrl.replace(/^.*\//, '');
    },

    _parseNovels(data) {
        const out = [];
        const results = (data && data.results) || [];
        const seen = {};
        for (const item of results) {
            const novel = item.novel || item;
            const slug = item.slug || (item.novel && item.novel.slug);
            if (!slug || seen[slug]) continue;
            seen[slug] = true;

            const name =
                item.arabic ||
                (item.novel && item.novel.arabic) ||
                novel.english ||
                'رواية';

            const coverUrl = posterUrl(novel.poster_url);

            out.push({
                url: `${SITE}/novel/${slug}`,
                title: app.utils.cleanText(name),
                coverUrl: coverUrl,
            });
        }
        return out;
    },
};

// A `poster_url` as the site hands it out. It used to be a path relative
// to the API host; it is now an absolute media URL, and prefixing THAT
// with the API host produced `https://api.rewayat.club/https://media…`,
// which 404s — every cover in browse and the library was broken.
function posterUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s)) return s;
    return `${API}/${s.replace(/^\/+/, '')}`;
}

// Flatten an arbitrarily-nested array (rewayat `content` is `[[...]]`).
// QuickJS has no Array.prototype.flat in every build, so do it by hand.
function flatten(value) {
    const out = [];
    (function walk(v) {
        if (Array.isArray(v)) {
            for (let i = 0; i < v.length; i++) walk(v[i]);
        } else if (v != null) {
            out.push(String(v));
        }
    })(value);
    return out;
}

// Convert a chapter HTML/text blob into clean reading paragraphs:
// normalise block boundaries (<br>, </p>, <p>, newlines) into line breaks,
// strip remaining tags, decode entities, trim, drop empties.
function htmlToParagraphs(raw) {
    if (!raw) return [];
    const withBreaks = String(raw)
        .replace(/<\s*br\s*\/?\s*>/gi, '\n')
        .replace(/<\s*\/\s*p\s*>/gi, '\n')
        .replace(/<\s*p[^>]*>/gi, '\n')
        .replace(/<\s*\/\s*div\s*>/gi, '\n');
    const text = stripTags(withBreaks);
    const lines = text.split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].replace(/\s+/g, ' ').trim();
        if (t) out.push(t);
    }
    return out;
}

// Decode HTML entities — hex + decimal numeric refs plus the common named
// ones. `&amp;` last so we don't double-decode. (Same helper as kolnovel.)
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
