// Royal Road (https://www.royalroad.com) — the largest English original
// web-fiction site. Everything on it is free to read.
//
// Ported from LNReader's `plugins/english/royalroad.ts` to this app's host
// API. Verified live 2026-10-25.
//
//   - Listing:  /fictions/search?page=N&orderBy=<popularity|last_update|…>
//               → div.fiction-list-item (20 per page)
//   - Search:   /fictions/search?page=N&title=<q>&globalFilters=true
//   - Novel:    /fiction/<id>/<slug> — the WHOLE chapter list is inline as
//               JSON in `window.chapters = [...]`, with `isUnlocked`
//   - Chapter:  div.chapter-content, plus author notes before and after
//
// USER-AGENT. Royal Road sits behind Cloudflare, which challenges a Chrome
// User-Agent arriving over Dart's TLS stack (the mismatch is the bot
// signal) and serves the same request to a plainly non-browser UA. So
// every request names its own. Needs an app build that lets a plugin set
// it — older builds overwrite it and get a 403.
//
// ANTI-THEFT TEXT. Each chapter hides a "this story has been stolen…"
// sentence in a span whose class is random per chapter and hidden by an
// inline <style>. The class is read from that style and its spans removed.

const BASE = 'https://www.royalroad.com';
const UA = 'Mozilla/5.0 (compatible; NovelReader/1.0)';

const Source = {
    id: 'royalroad',
    name: 'Royal Road',
    lang: 'en',
    version: '1.0.0',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'orderBy',
            label: 'Order by',
            type: 'select',
            default: 'popularity',
            options: [
                { value: 'popularity', label: 'Popularity' },
                { value: 'rating', label: 'Average rating' },
                { value: 'followers', label: 'Followers' },
                { value: 'views', label: 'Views' },
                { value: 'last_update', label: 'Last update' },
                { value: 'release_date', label: 'Release date' },
                { value: 'length', label: 'Number of pages' },
                { value: 'title', label: 'Title' },
            ],
        },
    ],

    async getPopular(page, filters) {
        const orderBy = (filters && filters.orderBy) || 'popularity';
        return this._parseList(
            await this._fetch(
                `${BASE}/fictions/search?page=${page}&orderBy=${encodeURIComponent(orderBy)}`,
            ),
        );
    },

    async getLatest(page) {
        return this._parseList(
            await this._fetch(`${BASE}/fictions/search?page=${page}&orderBy=last_update`),
        );
    },

    async search(query, page) {
        return this._parseList(
            await this._fetch(
                `${BASE}/fictions/search?page=${page}` +
                    `&title=${encodeURIComponent(query)}&globalFilters=true`,
            ),
        );
    },

    async getNovelDetails(novelUrl) {
        const html = await this._fetch(novelUrl);
        const doc = await app.parseHtml(html);

        const h1 = await doc.querySelector('.fic-title h1, h1');
        const title = h1 ? app.utils.cleanText(await h1.text()) : '';

        const img = await doc.querySelector('img.thumbnail');
        const src = img ? (await img.attr('src')) || '' : '';
        const coverUrl = src ? app.utils.absoluteUrl(BASE, src) : null;

        const authorEl = await doc.querySelector('.fic-title a[href^="/profile/"], a[href^="/profile/"]');
        const author = authorEl ? app.utils.cleanText(await authorEl.text()) || null : null;

        const desc = await doc.querySelector('div.description');
        const description = desc
            ? htmlToParagraphs(await desc.html()).join('\n\n') || null
            : null;

        const genres = [];
        for (const tag of await doc.querySelectorAll('span.tags a.fiction-tag')) {
            const t = app.utils.cleanText(await tag.text());
            if (t && genres.indexOf(t) === -1) genres.push(t);
        }

        // The labels row reads like "Original · ONGOING · …"; the status is
        // whichever label is a known status word.
        let status = 'unknown';
        for (const label of await doc.querySelectorAll('span.label')) {
            const t = app.utils.cleanText(await label.text()).toUpperCase();
            if (t === 'ONGOING') status = 'ongoing';
            else if (t === 'COMPLETED') status = 'completed';
            else if (t === 'HIATUS') status = 'hiatus';
            else if (t === 'DROPPED' || t === 'STUB') status = 'cancelled';
            if (status !== 'unknown') break;
        }

        return {
            title: title || 'Untitled',
            author: author,
            artist: null,
            description: description,
            coverUrl: coverUrl,
            status: status,
            genres: genres,
            chapters: this._chapters(html),
        };
    },

    async getChapter(chapterUrl) {
        const html = await this._fetch(chapterUrl);
        const doc = await app.parseHtml(html);
        const content = await doc.querySelector('div.chapter-content');
        if (!content) throw new Error('Royal Road: chapter content not found');

        // The per-chapter hidden class, from the inline style that hides it.
        const hidden =
            html.match(/\.([A-Za-z0-9_-]{6,})\s*\{[^{}]*display:\s*none;[^{}]*speak:\s*never;/) ||
            html.match(/<style>\s*\.(.+?)\s*\{[^{]+?display:\s*none;/);
        if (hidden) {
            for (const el of await doc.querySelectorAll('.' + hidden[1].trim())) {
                await el.remove();
            }
        }
        const body = cleanContent(await content.html());

        // Author notes sit before or after the text. querySelectorAll walks
        // the document in source order, so a note's position relative to
        // the chapter body is its position among the markup's occurrences.
        const contentAt = html.indexOf('chapter-content');
        const noteAt = [];
        const re = /author-note-portlet/g;
        let m;
        while ((m = re.exec(html))) noteAt.push(m.index);
        const before = [];
        const after = [];
        const notes = await doc.querySelectorAll('.author-note-portlet');
        for (let i = 0; i < notes.length; i++) {
            const inner =
                (await notes[i].querySelector('.author-note')) || notes[i];
            const noteHtml = cleanContent(await inner.html());
            if (!htmlToParagraphs(noteHtml).length) continue;
            const block =
                '<blockquote><p><b>Author’s note</b></p>' + noteHtml + '</blockquote>';
            (noteAt[i] !== undefined && noteAt[i] < contentAt ? before : after).push(block);
        }

        const paragraphs = htmlToParagraphs(body);
        if (paragraphs.length === 0) throw new Error('Royal Road: empty chapter');
        const parts = before.concat([body], after);
        return {
            html: parts.join('<hr>'),
            paragraphs: htmlToParagraphs(parts.join('\n')),
        };
    },

    // ── internals ──────────────────────────────────────────────────────

    // `window.chapters = [...]` — the complete list, oldest first, as JSON.
    _chapters(html) {
        const m = html.match(/window\.chapters\s*=\s*(\[[\s\S]*?\]);/);
        if (!m) return [];
        let list;
        try {
            list = JSON.parse(m[1]);
        } catch (e) {
            return [];
        }
        const out = [];
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (!c || !c.url) continue;
            const name = app.utils.cleanText(c.title || '') || `Chapter ${i + 1}`;
            out.push({
                url: app.utils.absoluteUrl(BASE, c.url),
                name: c.isUnlocked === false ? '🔒 ' + name : name,
                chapterNumber: i + 1,
                dateUpload: c.date ? app.utils.parseDate(c.date) : null,
            });
        }
        return out;
    },

    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const out = [];
        const seen = {};
        for (const item of await doc.querySelectorAll('div.fiction-list-item')) {
            const a = await item.querySelector('h2.fiction-title a, .fiction-title a');
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            const title = app.utils.cleanText(await a.text());
            if (!href || !title) continue;
            const url = app.utils.absoluteUrl(BASE, href);
            if (seen[url]) continue;
            seen[url] = true;
            const img = await item.querySelector('figure img, img');
            const src = img ? (await img.attr('src')) || '' : '';
            out.push({
                url: url,
                title: title,
                coverUrl: src ? app.utils.absoluteUrl(BASE, src) : null,
            });
        }
        return out;
    },

    async _fetch(url) {
        const html = await app.request(url, { headers: { 'User-Agent': UA } });
        const t = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = t ? app.utils.cleanText(t[1]) : '';
        if (pageTitle === 'Just a moment...' || pageTitle.indexOf('Attention Required') === 0) {
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
        return html;
    },
};

// Chapter markup minus anything that is not prose: scripts, styles, ad
// slots, inline event handlers and javascript: URLs.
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
