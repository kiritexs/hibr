// Novels Paradise (جنة الروايات) — Arabic novel source
// (https://novelsparadise.site/np-light/).
//
// The site left WordPress (the LightNovelWP theme kolnovel uses) for its
// own "Novels Paradise lightweight reader" under /np-light/. Every old
// /series/ URL now answers with the site's 404 page — whose only linked
// image is the header logo, which the 1.x "any link wrapping an image"
// fallback turned into ONE fake novel named after the site.
//
// Layout, read from pages saved in a browser on 2026-12-11:
//   - Lists:   /np-light/series-list/?order={popular|updated}&page=N
//              (the site also has latest, chapters, az, za, rating)
//   - Search:  /np-light/search/?q=<query>&page=N
//   - Cards:   article.series-card > a.series-card-main, cover <img> and
//              title <h2> inside. Only these count: the sidebar's popular
//              widget links novels too, and a favourites card exists only
//              as a string inside a <script>.
//   - Novel:   /np-light/series/<slug>/ — h1, img.series-cover-poster,
//              .tag-list a (genres), dl.series-info-list (المؤلف), the
//              favourite button's data-series-status, section.description
//              (.description-full is the whole synopsis, hidden), and EVERY
//              chapter as a.chapter-row, newest first.
//   - Chapter: /np-light/series/<slug>/chapter-N/
//
// Cloudflare fronts the site. The app itself tells a solvable challenge
// from a hard block; _safeFetch only refuses an interstitial that arrives
// as page content. This site's WAF refuses in-app WebViews, so a page it
// challenges stays unreadable in-app.

const ROOT = '/np-light';

const Source = {
    id: 'novelsparadise',
    name: 'Novels Paradise',
    lang: 'ar',
    version: '2.0.1',
    nsfw: false,
    baseUrl: 'https://novelsparadise.site',

    async getPopular(page) {
        return this._list(
            `${this.baseUrl}${ROOT}/series-list/?order=popular&page=${page}`,
            page === 1,
        );
    },

    async getLatest(page) {
        return this._list(
            `${this.baseUrl}${ROOT}/series-list/?order=updated&page=${page}`,
            page === 1,
        );
    },

    async search(query, page) {
        // A search can honestly find nothing.
        return this._list(
            `${this.baseUrl}${ROOT}/search/?q=${encodeURIComponent(query)}&page=${page}`,
            false,
        );
    },

    // Fetches a page, refusing a Cloudflare interstitial served as content.
    //
    // Errors from app.request pass through untouched. The app returns the
    // body for any HTTP status, so what does throw is already classified
    // — a solvable challenge (__CLOUDFLARE_CHALLENGE__), a hard block
    // (__CLOUDFLARE_BLOCKED__, this site's usual answer to the app's
    // WebView), no connection, a blocked redirect. 1.x relabelled all of
    // them as a challenge, offering a Solve button that could not work.
    async _safeFetch(url) {
        const html = await app.request(url);
        const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch ? app.utils.cleanText(titleMatch[1]) : '';
        const blocked = [
            'Bot Verification',
            'You are being redirected...',
            'Un instant...',
            'Just a moment...',
            'Redirecting...',
        ];
        if (pageTitle && blocked.indexOf(pageTitle) !== -1) {
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
        return html;
    },

    // One page of novel cards. A first page of Popular/Latest with no
    // cards is a layout this plugin no longer understands — say so,
    // rather than show an empty source as if the site had no novels.
    async _list(url, mustHaveNovels) {
        const html = await this._safeFetch(url);
        const doc = await app.parseHtml(html);
        const items = [];
        const seen = {};
        for (const card of await doc.querySelectorAll(
            'article.series-card a.series-card-main',
        )) {
            const href = await card.attr('href');
            if (!href) continue;
            const novelUrl = app.utils.absoluteUrl(url, href);
            if (seen[novelUrl]) continue;
            const titleEl = await card.querySelector('h2');
            const img = await card.querySelector('img');
            let title = titleEl ? app.utils.cleanText(await titleEl.text()) : '';
            if (!title && img) {
                title = app.utils.cleanText((await img.attr('alt')) || '');
            }
            if (!title) continue;
            seen[novelUrl] = true;
            const src = img
                ? (await img.attr('data-src')) || (await img.attr('src')) || ''
                : '';
            items.push({
                url: novelUrl,
                title: title,
                coverUrl: src ? app.utils.absoluteUrl(url, src) : null,
            });
        }
        if (items.length === 0 && mustHaveNovels) {
            throw new Error(
                'novelsparadise: لم يُعثر على روايات في الصفحة — ربما تغيّر تصميم الموقع.',
            );
        }
        return items;
    },

    async getNovelDetails(novelUrl) {
        const html = await this._safeFetch(novelUrl);
        const doc = await app.parseHtml(html);

        // The site answers a missing novel (and every old /series/ URL)
        // with its 404 page, as HTTP content. That page has an <h1> too;
        // read as a novel, a library update would wipe the saved author,
        // synopsis, status and genres. Only a page with the novel layout
        // counts.
        const isNovelPage =
            (await doc.querySelector('section.chapter-list')) ||
            (await doc.querySelector('img.series-cover-poster'));
        if (!isNovelPage) {
            throw new Error(
                'novelsparadise: لم يُعثر على الرواية — ربما حُذفت أو تغيّر رابطها.',
            );
        }

        const h1 = await doc.querySelector('h1');
        let title = h1 ? app.utils.cleanText(await h1.text()) : '';
        if (!title) title = await this._meta(doc, 'og:title');
        if (!title) {
            throw new Error(
                'novelsparadise: لم يُعثر على الرواية — ربما تغيّر تصميم الموقع.',
            );
        }

        let coverUrl = null;
        const poster = await doc.querySelector('img.series-cover-poster');
        const posterSrc = poster
            ? (await poster.attr('data-src')) || (await poster.attr('src'))
            : null;
        const coverSrc = posterSrc || (await this._meta(doc, 'og:image'));
        if (coverSrc) coverUrl = app.utils.absoluteUrl(novelUrl, coverSrc);

        const genres = [];
        for (const a of await doc.querySelectorAll('.tag-list a')) {
            const g = app.utils.cleanText(await a.text());
            if (g && genres.indexOf(g) === -1) genres.push(g);
        }

        // The info list is <div><dt>label</dt><dd>value</dd></div> rows.
        let author = null;
        for (const row of await doc.querySelectorAll('dl.series-info-list > div')) {
            const dt = await row.querySelector('dt');
            const dd = await row.querySelector('dd');
            if (!dt || !dd) continue;
            const label = app.utils.cleanText(await dt.text());
            if (label.indexOf('المؤلف') !== -1 || /author/i.test(label)) {
                author = app.utils.cleanText(await dd.text()) || null;
            }
        }

        // The favourite button carries the status in English ("Ongoing").
        let status = 'unknown';
        const fav = await doc.querySelector('[data-series-status]');
        const statusText = (
            (fav && (await fav.attr('data-series-status'))) ||
            ''
        ).toLowerCase();
        if (/complet|finished|مكتمل/.test(statusText)) status = 'completed';
        else if (/ongoing|مستمر/.test(statusText)) status = 'ongoing';
        else if (/hiatus|pause|متوقف/.test(statusText)) status = 'hiatus';

        // The whole synopsis is in .description-full (hidden behind "show
        // more"); .description-short is its first few paragraphs.
        let description = null;
        const descEl =
            (await doc.querySelector('section.description .description-full')) ||
            (await doc.querySelector('section.description .description-short'));
        if (descEl) {
            const parts = [];
            for (const p of await descEl.querySelectorAll('h2, h3, p')) {
                const t = app.utils.cleanText(await p.text());
                if (t) parts.push(t);
            }
            description =
                parts.length > 0
                    ? parts.join('\n\n')
                    : app.utils.cleanText(await descEl.text()) || null;
        }

        return {
            title: title,
            author: author,
            description: description,
            coverUrl: coverUrl,
            status: status,
            genres: genres,
            chapters: this._parseChapters(html, novelUrl),
        };
    },

    // Every a.chapter-row in the chapter list, in reading order. Read off
    // the raw HTML rather than the DOM: a long novel lists ~1000 rows, and
    // four bridge calls per row is thousands of round trips for what one
    // regular-shaped tag says outright.
    _parseChapters(html, novelUrl) {
        const start = html.search(
            /<section\b[^>]*\bclass\s*=\s*["'][^"']*\bchapter-list\b/i,
        );
        if (start === -1) return [];
        const end = html.indexOf('</section>', start);
        const region = html.slice(start, end === -1 ? html.length : end);

        const chapters = [];
        const seen = {};
        const rowRe =
            /<a\b([^>]*\bclass\s*=\s*["'][^"']*\bchapter-row\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
        let m;
        while ((m = rowRe.exec(region)) !== null) {
            const attrs = m[1];
            const inner = m[2];
            const href = attrOf(attrs, 'href');
            if (!href || href.charAt(0) === '#') continue;
            const url = app.utils.absoluteUrl(novelUrl, href);
            if (seen[url]) continue;
            seen[url] = true;

            const nameMatch = inner.match(/<span\b[^>]*>([\s\S]*?)<\/span>/i);
            const name = app.utils.cleanText(
                stripTags(nameMatch ? nameMatch[1] : inner),
            );

            const numRaw = attrOf(attrs, 'data-chapter-number');
            const num = numRaw != null ? parseFloat(numRaw) : NaN;
            const sortRaw = attrOf(attrs, 'data-chapter-sort');
            const sort = sortRaw != null ? parseFloat(sortRaw) : num;

            // "2026-05-27 04:05:04" → ISO, which the app parses directly.
            const timeMatch = inner.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i);
            const when = timeMatch
                ? app.utils.cleanText(stripTags(timeMatch[1]))
                : '';
            const iso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(when)
                ? when.replace(' ', 'T')
                : null;

            chapters.push({
                url: url,
                name: name || 'الفصل ' + (isNaN(num) ? chapters.length + 1 : num),
                chapterNumber: isNaN(num) ? null : num,
                dateUpload: iso,
                sort: isNaN(sort) ? null : sort,
                index: chapters.length,
            });
        }

        // The site lists newest first. Sort by its own key when every row
        // has one (ties keep reading order); otherwise reverse page order.
        const sortable = chapters.every(function (c) {
            return c.sort !== null;
        });
        if (sortable) {
            chapters.sort(function (a, b) {
                return a.sort - b.sort || b.index - a.index;
            });
        } else {
            chapters.reverse();
        }
        return chapters.map(function (c) {
            return {
                url: c.url,
                name: c.name,
                chapterNumber: c.chapterNumber,
                dateUpload: c.dateUpload,
            };
        });
    },

    async _meta(doc, property) {
        const el = await doc.querySelector(`meta[property="${property}"]`);
        return el ? app.utils.cleanText((await el.attr('content')) || '') : '';
    },

    // The prose is div.chapter-content's own <p> children. The same div
    // also holds an ad block (an iframe and an "Advertise here" link) and
    // a script, so only DIRECT <p> children count. `html` is not sent:
    // the app prefers it, and the container's HTML would carry the ad.
    async getChapter(chapterUrl) {
        const html = await this._safeFetch(chapterUrl);
        const doc = await app.parseHtml(html);
        const content = await doc.querySelector('div.chapter-content');
        if (!content) {
            throw new Error(
                'novelsparadise: لم يُعثر على نص الفصل — ربما تغيّر تصميم الموقع.',
            );
        }
        const paragraphs = [];
        for (const p of await doc.querySelectorAll('div.chapter-content > p')) {
            // The first line is often a markdown-bold heading:
            // "**الفصل 960: …**".
            const text = app.utils
                .cleanText(await p.text())
                .replace(/^\*\*\s*([\s\S]*?)\s*\*\*$/, '$1');
            if (text) paragraphs.push(text);
        }
        if (paragraphs.length === 0) {
            throw new Error('novelsparadise: الفصل فارغ.');
        }
        return { paragraphs: paragraphs };
    },
};

// Module-private — the value of one attribute in a raw opening tag's
// attribute string, entity-decoded; null when absent.
function attrOf(attrs, name) {
    const re = new RegExp(
        '(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')',
        'i',
    );
    const m = attrs.match(re);
    if (!m) return null;
    return decodeEntities(m[1] != null ? m[1] : m[2]);
}

// Module-private — decode HTML entities. Covers hex (`&#x2019;`) +
// decimal (`&#8211;`) numeric refs plus the common named ones. `&amp;`
// is decoded LAST so we don't double-decode `&amp;#39;`.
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

// Module-private — strip every tag from an HTML fragment, then decode
// entities.
function stripTags(s) {
    return decodeEntities(String(s || '').replace(/<[^>]+>/g, ''));
}

module.exports = Source;
