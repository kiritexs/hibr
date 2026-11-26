// AUTO-GENERATED from tool/readnovelfull.template.js — edit the template, not this file.
// ReadNovelFull-engine plugin TEMPLATE for the Novel reader (English).
//
// NOT used directly — `tool/gen-readnovelfull.mjs` injects each site's
// config (replacing the placeholder on the CFG line below) and emits a
// standalone `plugins/english/<id>.js`. Logic ported from LNReader's
// `plugins/multisrc/readnovelfull/template.ts` to this app's host API.
//
// The engine:
//   - Listing:  <popularPath>?page=N, <latestPath>?page=N, <searchPath>?keyword=…
//               → rows holding `h3.novel-title a` / `h3.truyen-title a`
//               (an out-of-range page may repeat the last; the app stops
//               paging on a page with nothing new)
//   - Novel:    title h3.title, cover .book img, labelled info rows,
//               .desc-text, the numeric id on #rating[data-novel-id]
//   - Chapters: ONE request — <chapterList>?novelId=<id> answers either a
//               list of <a> or a <select> of <option>s
//   - Text:     <contentSelector>, prose in <p>; ad <div>s and iframes are
//               dropped

const CFG = {
    "version": "1.0.0",
    "id": "readnovelfull",
    "name": "ReadNovelFull",
    "baseUrl": "https://readnovelfull.com",
    "popularPath": "/novel-list/most-popular-novel",
    "latestPath": "/novel-list/latest-release-novel",
    "searchPath": "/novel-list/search",
    "chapterList": "/ajax/chapter-archive",
    "contentSelector": "#chr-content",
    "userAgent": null
};

const Source = {
    id: CFG.id,
    name: CFG.name,
    lang: 'en',
    version: CFG.version,
    nsfw: false,
    baseUrl: CFG.baseUrl,

    async getPopular(page) {
        return this._parseList(await this._fetch(`${CFG.baseUrl}${CFG.popularPath}?page=${page}`));
    },

    async getLatest(page) {
        return this._parseList(await this._fetch(`${CFG.baseUrl}${CFG.latestPath}?page=${page}`));
    },

    async search(query, page) {
        const q = String(query || '').trim();
        if (!q) return [];
        return this._parseList(
            await this._fetch(
                `${CFG.baseUrl}${CFG.searchPath}?keyword=${encodeURIComponent(q)}&page=${page}`,
            ),
        );
    },

    async getNovelDetails(novelUrl) {
        const html = await this._fetch(novelUrl);
        const doc = await app.parseHtml(html);

        const h3 = await doc.querySelector('h3.title');
        const img = await doc.querySelector('.book img, .books img');
        let title = h3 ? app.utils.cleanText(await h3.text()) : '';
        if (!title && img) title = app.utils.cleanText((await img.attr('alt')) || '');
        const src = img ? (await img.attr('data-src')) || (await img.attr('src')) || '' : '';

        // Info rows read "<h3>Author:</h3> <a>…</a>", in a <ul> on one site
        // and plain <div>s on the other.
        let author = null;
        let status = 'unknown';
        const genres = [];
        for (const row of await doc.querySelectorAll('ul.info-meta li, .info > div, .info-holder .info div')) {
            const h = await row.querySelector('h3');
            if (!h) continue;
            const label = app.utils.cleanText(await h.text()).toLowerCase();
            const links = await row.querySelectorAll('a');
            const values = [];
            for (const a of links) {
                const t = app.utils.cleanText(await a.text());
                if (t) values.push(t);
            }
            if (label.indexOf('author') === 0) {
                author = values.join(', ') || null;
            } else if (label.indexOf('genre') === 0) {
                for (const v of values) if (genres.indexOf(v) === -1) genres.push(v);
            } else if (label.indexOf('status') === 0) {
                const t = (values.join(' ') || (await row.text())).toLowerCase();
                status = t.indexOf('completed') !== -1 ? 'completed' : t.indexOf('ongoing') !== -1 ? 'ongoing' : 'unknown';
            }
        }

        const desc = await doc.querySelector('.desc-text');
        const description = desc ? htmlToParagraphs(await desc.html()).join('\n\n') || null : null;

        const id = html.match(/id="rating"[^>]*data-novel-id="(\d+)"/) || html.match(/data-novel-id="(\d+)"/);

        return {
            title: title || 'Untitled',
            author: author,
            artist: null,
            description: description,
            coverUrl: src ? app.utils.absoluteUrl(CFG.baseUrl, src) : null,
            status: status,
            genres: genres,
            chapters: id ? await this._chapters(id[1]) : [],
        };
    },

    async getChapter(chapterUrl) {
        const doc = await app.parseHtml(await this._fetch(chapterUrl));
        const content = await doc.querySelector(CFG.contentSelector);
        if (!content) throw new Error(CFG.name + ': chapter content not found');
        for (const junk of await content.querySelectorAll('div, iframe, script, style, ins')) {
            await junk.remove();
        }
        const html = cleanContent(await content.html());
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) throw new Error(CFG.name + ': empty chapter');
        return { html: html, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _chapters(novelId) {
        const body = await this._fetch(
            `${CFG.baseUrl}${CFG.chapterList}?novelId=${encodeURIComponent(novelId)}`,
        );
        const out = [];
        // <option value="/slug/chapter-1.html">Chapter 1 - …</option>, or
        // <a href="/slug/chapter-1.html" title="Chapter 1 - …">.
        const re = /<option[^>]*value="([^"]+)"[^>]*>([\s\S]*?)<\/option>|<a[^>]*href="([^"]+)"[^>]*?(?:title="([^"]*)")?[^>]*>([\s\S]*?)<\/a>/gi;
        const seen = {};
        let m;
        while ((m = re.exec(body))) {
            const href = m[1] || m[3];
            if (!href || href === '#') continue;
            const url = app.utils.absoluteUrl(CFG.baseUrl, decodeEntities(href));
            if (seen[url]) continue;
            seen[url] = true;
            const name = stripTags(m[2] || m[4] || m[5] || '').trim();
            out.push({
                url: url,
                name: name || `Chapter ${out.length + 1}`,
                chapterNumber: out.length + 1,
                dateUpload: null,
            });
        }
        return out;
    },

    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const out = [];
        const seen = {};
        for (const row of await doc.querySelectorAll('.row')) {
            const a = await row.querySelector('h3.novel-title a, h3.truyen-title a');
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            const title = app.utils.cleanText((await a.attr('title')) || (await a.text()));
            if (!href || !title) continue;
            const url = app.utils.absoluteUrl(CFG.baseUrl, href);
            if (seen[url]) continue;
            seen[url] = true;
            const img = await row.querySelector('img.cover, img');
            const src = img ? (await img.attr('data-src')) || (await img.attr('src')) || '' : '';
            out.push({ url: url, title: title, coverUrl: src ? app.utils.absoluteUrl(CFG.baseUrl, src) : null });
        }
        return out;
    },

    async _fetch(url) {
        const opts = CFG.userAgent ? { headers: { 'User-Agent': CFG.userAgent } } : undefined;
        const html = await app.request(url, opts);
        const t = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = t ? app.utils.cleanText(t[1]) : '';
        if (pageTitle === 'Just a moment...' || pageTitle.indexOf('Attention Required') === 0) {
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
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
