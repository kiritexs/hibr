// Dilar Tube — Arabic novel source (https://golden.rest, formerly dilar.tube).
//
// Ported to the Novel-reader plugin contract from LNReader's
// `plugins/arabic/dilartube.ts`, rewritten against THIS app's host API
// (app.request / app.parseHtml / app.utils) — no cheerio, no fetchApi.
//
// Data model (verified live 2026-06-21):
//   - Listing + novel detail + chapter list come from a clean JSON API at
//     https://golden.rest/api/* (GET). The release feed mixes manga and
//     novels; we keep only `is_novel` entries.
//   - Chapter CONTENT lives in the reader page's `react-on-rails` data
//     island (`<script class="js-react-on-rails-component">` → JSON →
//     readerDataAction.readerData.release.content), exactly as upstream.
//   - SEARCH posts to the legacy dilar.tube quick-search endpoint. That
//     host is currently Cloudflare-gated and golden.rest's API is in
//     read-only mode, so search is best-effort: on any failure it returns
//     an empty list rather than throwing (popular/latest still work).
//
// URL convention: our stored `url` is the browsable golden.rest URL; the
// api path / id / slug are derived from it on demand.

const SITE = 'https://golden.rest';
const SEARCH_HOST = 'https://dilar.tube';

const Source = {
    id: 'dilartube',
    name: 'Dilar Tube',
    lang: 'ar',
    version: '1.0.0',
    nsfw: false,
    baseUrl: SITE,

    async getPopular(page) {
        const data = await this._getJson(`${SITE}/api/releases?page=${page}`);
        return this._parseNovels(data);
    },

    async getLatest(page) {
        // Same release feed upstream uses for both.
        const data = await this._getJson(`${SITE}/api/releases?page=${page}`);
        return this._parseNovels(data);
    },

    async search(query, page) {
        // Best-effort (see header note). Multipart POST mirrors upstream.
        try {
            const boundary = '----NovelReaderDilarBoundary7MA4YW';
            const fields = { query: query, includes: '["Manga","Team","Member"]' };
            let body = '';
            for (const k in fields) {
                body +=
                    '--' +
                    boundary +
                    '\r\nContent-Disposition: form-data; name="' +
                    k +
                    '"\r\n\r\n' +
                    fields[k] +
                    '\r\n';
            }
            body += '--' + boundary + '--\r\n';
            const raw = await app.request(`${SEARCH_HOST}/api/quick_search`, {
                method: 'POST',
                headers: {
                    'Content-Type':
                        'multipart/form-data; boundary=' + boundary,
                },
                body: body,
            });
            const parsed = JSON.parse(raw);
            // Endpoint returns `[ { data: [...] }, ... ]`.
            const data = Array.isArray(parsed) ? parsed[0] : parsed;
            return this._parseNovels(data);
        } catch (e) {
            return [];
        }
    },

    async getNovelDetails(novelUrl) {
        const path = this._apiPath(novelUrl); // e.g. "mangas/6110"
        const detail = await this._getJson(`${SITE}/api/${path}`);
        const releasesResp = await this._getJson(
            `${SITE}/api/${path}/releases`,
        );
        const m = (detail && detail.mangaData) || {};
        const id = m.id;
        const slug = String(m.title || '').replace(/\s+/g, '_');

        const coverUrl =
            id != null && m.cover
                ? `${SITE}/uploads/manga/cover/${id}/${m.cover}`
                : null;

        // Genres = translation-status word + category names.
        const genres = [];
        const translationText = {
            '1': 'مستمرة الترجمة',
            '0': 'مكتملة الترجمة',
            '2': 'متوقفة الترجمة',
            '3': 'غير مترجمة',
        }[String(m.translation_status)];
        if (translationText) genres.push(translationText);
        const cats = (m.categories || []);
        for (let i = 0; i < cats.length; i++) {
            const n = app.utils.cleanText(cats[i] && cats[i].name);
            if (n && genres.indexOf(n) === -1) genres.push(n);
        }

        // Story status.
        const status =
            { '2': 'ongoing', '3': 'completed' }[String(m.story_status)] ||
            'unknown';

        let author = null;
        if (m.authors && m.authors.length > 0 && m.authors[0].name) {
            author = app.utils.cleanText(m.authors[0].name);
        }
        let artist = null;
        if (m.artists && m.artists.length > 0 && m.artists[0].name) {
            artist = app.utils.cleanText(m.artists[0].name);
        }

        // Chapters — releases are newest-first; reverse to reading order.
        const releases = (releasesResp && releasesResp.releases) || [];
        const chapters = [];
        for (let i = 0; i < releases.length; i++) {
            const r = releases[i];
            chapters.push({
                url: `${SITE}/mangas/${id}/${encodeURIComponent(slug)}/${r.chapter}`,
                name:
                    app.utils.cleanText(r.title) ||
                    `الفصل ${r.chapter}`,
                chapterNumber:
                    typeof r.chapter === 'number'
                        ? r.chapter
                        : parseFloat(r.chapter) || null,
                dateUpload: r.created_at
                    ? app.utils.parseDate(r.created_at)
                    : null,
            });
        }
        chapters.reverse();

        return {
            title:
                app.utils.cleanText(m.arabic_title || m.title) || 'بدون عنوان',
            author: author,
            artist: artist,
            description: app.utils.cleanText(m.summary) || null,
            coverUrl: coverUrl,
            status: status,
            genres: genres,
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const html = await this._safeFetch(chapterUrl);
        // The reader payload is a react-on-rails data island. Grab the
        // script whose JSON carries `readerData`.
        const re =
            /<script\b[^>]*\bclass\s*=\s*["'][^"']*\bjs-react-on-rails-component\b[^"']*["'][^>]*>([\s\S]*?)<\/script>/gi;
        let mm;
        let content = '';
        while ((mm = re.exec(html)) !== null) {
            const inner = mm[1];
            if (inner.indexOf('readerData') === -1) continue;
            let parsed;
            try {
                parsed = JSON.parse(inner);
            } catch (e) {
                try {
                    parsed = JSON.parse(decodeEntities(inner));
                } catch (e2) {
                    continue;
                }
            }
            const release =
                parsed &&
                parsed.readerDataAction &&
                parsed.readerDataAction.readerData &&
                parsed.readerDataAction.readerData.release;
            if (release && release.content != null) {
                content = String(release.content);
                break;
            }
        }
        if (!content) {
            throw new Error('dilartube: chapter content not found');
        }
        // Content is plain text with newlines (upstream wraps each line in
        // <p>); split straight into paragraphs.
        const paragraphs = htmlToParagraphs(content);
        return { paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _getJson(url) {
        const body = await app.request(url);
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error(
                'dilartube: expected JSON but got something else ' +
                    '(source may be behind Cloudflare or down).',
            );
        }
    },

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

    // Map a stored novel URL → the api path ("mangas/<id>").
    _apiPath(novelUrl) {
        const m = novelUrl.match(/\/(mangas\/\d+)/);
        if (m) return m[1];
        // Fallback: strip the origin.
        return novelUrl.replace(/^https?:\/\/[^/]+\//, '');
    },

    _parseNovels(data) {
        const out = [];
        const seen = {};
        const push = (manga) => {
            if (!manga || !manga.is_novel) return;
            const id = manga.id;
            if (id == null || seen[id]) return;
            seen[id] = true;
            out.push({
                url: `${SITE}/mangas/${id}`,
                title: app.utils.cleanText(manga.arabic_title || manga.title) ||
                    'رواية',
                coverUrl: manga.cover
                    ? `${SITE}/uploads/manga/cover/${id}/${manga.cover}`
                    : null,
            });
        };
        if (data && data.data && data.data.length) {
            for (let i = 0; i < data.data.length; i++) push(data.data[i]);
        }
        if (data && data.releases && data.releases.length) {
            for (let i = 0; i < data.releases.length; i++) {
                const rel = data.releases[i];
                push(rel && rel.manga);
            }
        }
        return out;
    },
};

// Convert a chapter HTML/text blob into clean reading paragraphs.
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
