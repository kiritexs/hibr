// AUTO-GENERATED from tool/fans.template.js — edit the template, not this file.
// "Fans" WordPress plugin TEMPLATE for the Novel reader — the sister sites
// روايات فانز (rewayatfans.com) and روايه فانز (rewayahfans.net).
//
// NOT used directly — `tool/gen-fans.mjs` injects each site's config
// (replacing the placeholder on the CFG line below) and emits a
// standalone `plugins/arabic/<id>.js`. Ported from LNReader's
// `plugins/arabic/rewayahfans.ts`, which reads the sites' real structure;
// its `rewayatfans.ts` instead guessed a novel from chapter slugs, which
// breaks on this site's own slugs (one novel's chapters are slugged both
// `a-pof-tv-as-a-yl304` and `a-pof-tvas-a-yl305`).
//
// Every page is a flat WordPress "page"; the structure is in the markup:
//   - The novel list (/قائمة-الروايات/) and the completed list
//     (/الروايات-المكتملة/) are grids of figure.wp-block-image — a cover
//     linking to the novel's landing page, the title in figcaption a.
//   - A landing page: metadata in ul.wp-block-list ("المؤلف : …"), the
//     synopsis after a "القصة" heading, and EVERY chapter after a "الفصول"
//     heading, one link per paragraph, in reading order.
//   - A chapter page: the prose in .entry-content, between a breadcrumb
//     and prev/next buttons.

const CFG = {
    "version": "1.0.0",
    "id": "rewayatfans",
    "name": "روايات فانز",
    "baseUrl": "https://rewayatfans.com"
};

const LIST_PATH = '/%d9%82%d8%a7%d8%a6%d9%85%d8%a9-%d8%a7%d9%84%d8%b1%d9%88%d8%a7%d9%8a%d8%a7%d8%aa/';
const COMPLETED_PATH =
    '/%d8%a7%d9%84%d8%b1%d9%88%d8%a7%d9%8a%d8%a7%d8%aa-%d8%a7%d9%84%d9%85%d9%83%d8%aa%d9%85%d9%84%d8%a9/';
const SEARCH_PAGE = 20;

const Source = {
    id: CFG.id,
    name: CFG.name,
    lang: 'ar',
    version: CFG.version,
    nsfw: false,
    baseUrl: CFG.baseUrl,

    // The whole catalogue is two pages; there is no page 2.
    async getPopular(page) {
        if (page > 1) return [];
        return this._catalogue();
    },

    // The home page lists novels in the order they were last updated.
    async getLatest(page) {
        if (page > 1) return [];
        const known = await this._catalogue();
        const byUrl = {};
        for (const n of known) byUrl[canonical(n.url)] = n;
        const html = await this._fetch(CFG.baseUrl + '/');
        const out = [];
        const seen = {};
        const re = /<a[^>]+href="([^"#?]+)"/g;
        let m;
        while ((m = re.exec(html))) {
            const key = canonical(app.utils.absoluteUrl(CFG.baseUrl, decodeEntities(m[1])));
            const novel = byUrl[key];
            if (novel && !seen[key]) {
                seen[key] = true;
                out.push(novel);
            }
        }
        return out.length ? out : known;
    },

    // The list's captions are English titles, so an Arabic query would
    // match nothing there. A landing page's WordPress TITLE is its Arabic
    // title, so WordPress's search — restricted to titles, or the
    // hundreds of chapters mentioning the word drown the novel out — finds
    // it. Those hits come first, under their Arabic titles, then the
    // caption matches.
    async search(query, page) {
        const q = String(query || '').trim();
        if (!q) return [];
        const known = await this._catalogue();
        const byUrl = {};
        for (const n of known) byUrl[canonical(n.url)] = n;
        const hits = [];
        const seen = {};
        try {
            const pages = JSON.parse(
                await app.request(
                    `${CFG.baseUrl}/wp-json/wp/v2/pages?search=${encodeURIComponent(q)}` +
                        '&search_columns%5B%5D=post_title&per_page=100&_fields=link,title',
                    { headers: { Accept: 'application/json' } },
                ),
            );
            for (const p of Array.isArray(pages) ? pages : []) {
                const key = canonical(p && p.link ? p.link : '');
                const novel = byUrl[key];
                if (!novel || seen[key]) continue;
                seen[key] = true;
                const arabic = p.title && p.title.rendered
                    ? app.utils.cleanText(decodeEntities(p.title.rendered))
                    : '';
                hits.push({ url: novel.url, title: arabic || novel.title, coverUrl: novel.coverUrl });
            }
        } catch (e) {
            // The caption matches below still stand.
        }
        const lower = q.toLowerCase();
        for (const n of known) {
            const key = canonical(n.url);
            if (!seen[key] && n.title.toLowerCase().indexOf(lower) !== -1) {
                seen[key] = true;
                hits.push(n);
            }
        }
        return hits.slice((page - 1) * SEARCH_PAGE, page * SEARCH_PAGE);
    },

    async getNovelDetails(novelUrl) {
        const html = await this._fetch(novelUrl);
        const doc = await app.parseHtml(html);

        // og:title is the page's own (Arabic) title, with the site name
        // after a dash on one of the two sites. Not <h1>: on rewayahfans
        // that is the site header, "الصفحة الرئيسية", and every novel was
        // called that.
        let title = '';
        const ogTitle = await doc.querySelector('meta[property="og:title"]');
        if (ogTitle) {
            title = app.utils.cleanText(decodeEntities((await ogTitle.attr('content')) || '')).split(/\s[-–]\s/)[0];
        }
        if (!title || title === 'الصفحة الرئيسية') {
            const cap = await doc.querySelector('.entry-content figcaption a');
            title = cap ? app.utils.cleanText(await cap.text()) : title;
        }

        const og = await doc.querySelector('meta[property="og:image"]');
        let coverUrl = og ? (await og.attr('content')) || '' : '';
        if (!coverUrl) {
            const img = await doc.querySelector('.entry-content figure img');
            coverUrl = img ? (await img.attr('data-src')) || (await img.attr('src')) || '' : '';
        }

        const meta = {};
        for (const li of await doc.querySelectorAll('ul.wp-block-list li')) {
            const t = app.utils.cleanText(await li.text());
            const i = t.indexOf(':');
            if (i > 0) meta[t.slice(0, i).trim()] = t.slice(i + 1).trim();
        }
        // The sites write "تحديث" ("to be updated") where a value is not
        // known yet.
        for (const k of Object.keys(meta)) if (meta[k] === 'تحديث') delete meta[k];
        const st = meta['الحالة'] || '';
        const status = st.indexOf('مكتمل') !== -1 ? 'completed' : st.indexOf('مستمر') !== -1 ? 'ongoing' : 'unknown';

        // Walk the content in order: synopsis after "القصة", chapters after
        // "الفصول".
        const description = [];
        const chapters = [];
        const seen = {};
        let section = '';
        const self = canonical(novelUrl);
        for (const el of await doc.querySelectorAll('.entry-content > *')) {
            const text = app.utils.cleanText(await el.text());
            if (/^القصة\s*:?$/.test(text)) {
                section = 'story';
                continue;
            }
            if (/^الفصول\s*:?$/.test(text)) {
                section = 'chapters';
                continue;
            }
            if (section === 'story' && text) {
                description.push(text);
            } else if (section === 'chapters') {
                for (const a of await el.querySelectorAll('a')) {
                    const href = (await a.attr('href')) || '';
                    const name = app.utils.cleanText(await a.text()).replace(/\bnew\b/i, '').trim();
                    if (!href || !name) continue;
                    const url = app.utils.absoluteUrl(CFG.baseUrl, href);
                    const key = canonical(url);
                    if (key === self || seen[key] || key.indexOf(canonical(CFG.baseUrl)) !== 0) continue;
                    const num = name.match(/\d+(?:\.\d+)?/);
                    // A bare number is a chapter; so is anything carrying
                    // one, except the site's own "the end" / "click here".
                    if (!num || /النهاية|اضغط هنا|Summary/i.test(name)) continue;
                    seen[key] = true;
                    chapters.push({
                        url: url,
                        name: /^\d+(?:\.\d+)?$/.test(name) ? `الفصل ${parseFloat(name)}` : name,
                        // 0 is a prologue, and a prologue is a chapter.
                        chapterNumber: parseFloat(num[0]),
                        dateUpload: null,
                    });
                }
            }
        }

        return {
            title: title || 'بدون عنوان',
            author: meta['المؤلف'] || null,
            artist: null,
            description: description.join('\n\n') || null,
            coverUrl: coverUrl ? app.utils.absoluteUrl(CFG.baseUrl, decodeEntities(coverUrl)) : null,
            status: status,
            genres: (meta['التصنيفات'] || meta['التصنيف'] || '')
                .split(/[،,؛;]/)
                .map(function (g) {
                    return g.trim();
                })
                .filter(Boolean),
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const doc = await app.parseHtml(await this._fetch(chapterUrl));
        const content = await doc.querySelector('.entry-content');
        if (!content) throw new Error(CFG.name + ': chapter content not found');
        for (const junk of await content.querySelectorAll(
            'script, style, ins, .sharedaddy, .jp-relatedposts, .wp-block-spacer, .wp-block-buttons, ' +
                '.simplefavorite-button, .wp-block-jetpack-rating-star, .code-block, .wordads-tag',
        )) {
            await junk.remove();
        }
        // The breadcrumb ("الرئيسية / <novel>", then "/ الفصل N" — split
        // over two paragraphs on one of the sites) is not prose.
        for (const p of await content.querySelectorAll('p')) {
            if (/^(الرئيسية|\/)/.test(app.utils.cleanText(await p.text()))) await p.remove();
        }
        const html = cleanContent(await content.html());
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) throw new Error(CFG.name + ': empty chapter');
        return { html: html, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    // The novel list plus the completed list, de-duplicated.
    async _catalogue() {
        const out = [];
        const seen = {};
        for (const path of [LIST_PATH, COMPLETED_PATH]) {
            let html;
            try {
                html = await this._fetch(CFG.baseUrl + path);
            } catch (e) {
                if (path === LIST_PATH) throw e;
                continue;
            }
            const doc = await app.parseHtml(html);
            for (const fig of await doc.querySelectorAll('figure.wp-block-image')) {
                const a = (await fig.querySelector('figcaption a')) || (await fig.querySelector('a'));
                if (!a) continue;
                const href = (await a.attr('href')) || '';
                const title = app.utils.cleanText(await a.text());
                if (!href || !title) continue;
                const url = app.utils.absoluteUrl(CFG.baseUrl, href);
                const key = canonical(url);
                if (seen[key]) continue;
                seen[key] = true;
                const img = await fig.querySelector('img');
                const src = img
                    ? (await img.attr('data-src')) || (await img.attr('data-lazy-src')) || (await img.attr('src')) || ''
                    : '';
                out.push({
                    url: url,
                    title: title,
                    coverUrl: src ? app.utils.absoluteUrl(CFG.baseUrl, decodeEntities(src)) : null,
                });
            }
        }
        return out;
    },

    async _fetch(url) {
        const html = await app.request(url);
        const t = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = t ? app.utils.cleanText(t[1]) : '';
        if (pageTitle === 'Just a moment...') throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        return html;
    },
};

// One spelling per page: lower-case percent escapes, no trailing slash.
// The site links the same page as both %D8 and %d8.
function canonical(url) {
    return String(url || '')
        .replace(/%[0-9A-F]{2}/g, function (h) {
            return h.toLowerCase();
        })
        .replace(/\/+$/, '');
}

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
