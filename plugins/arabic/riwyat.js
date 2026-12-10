// AUTO-GENERATED from tool/madara.template.js — edit the template, not this file.
// Madara (WordPress "Madara" theme) plugin TEMPLATE for the Novel reader.
//
// This is NOT used directly — `tool/gen-madara.mjs` injects each site's
// config (replacing the placeholder on the CFG line below) and emits a
// standalone `plugins/arabic/<id>.js`. Logic ported from LNReader's
// `plugins/multisrc/madara/template.ts` to this app's host API
// (app.request / app.parseHtml / app.utils) — no cheerio, no fetchApi.
//
// Madara conventions used:
//   - Listing : /page/N/?s=&post_type=wp-manga  (+ &m_orderby=latest)
//   - Search  : /page/N/?s=<q>&post_type=wp-manga
//   - Cards   : .page-item-detail / .c-tabs-item__content  → .post-title a
//   - Novel   : .post-title h1, .summary_image img, .post-content_item rows
//   - Chapters: AJAX — POST wp-admin/admin-ajax.php (manga_get_chapters)
//               or <novelPath>ajax/chapters/ → .wp-manga-chapter a
//   - Content : .reading-content .text-left  (p tags)

const CFG = {
    "id": "riwyat",
    "name": "Riwyat",
    "baseUrl": "https://cenele.com",
    "version": "1.4.0",
    "nsfw": false,
    "useNewChapterEndpoint": true,
    "orderBy": "",
    "removeSelectors": "span[style*=\"opacity: 0; position: fixed;\"], [role=\"presentation\"], [inert], [data-nhv-reader-promo]"
};

const Source = {
    id: CFG.id,
    name: CFG.name,
    lang: 'ar',
    version: CFG.version || '1.0.0',
    nsfw: CFG.nsfw || false,
    baseUrl: CFG.baseUrl,

    async getPopular(page) {
        const url =
            `${this.baseUrl}/page/${page}/?s=&post_type=wp-manga` +
            (CFG.orderBy ? `&m_orderby=${CFG.orderBy}` : '');
        return this._parseList(await this._safeFetch(url, page !== 1));
    },

    async getLatest(page) {
        const url =
            `${this.baseUrl}/page/${page}/?s=&post_type=wp-manga&m_orderby=latest`;
        return this._parseList(await this._safeFetch(url, page !== 1));
    },

    async search(query, page) {
        const url =
            `${this.baseUrl}/page/${page}/?s=${encodeURIComponent(query)}` +
            `&post_type=wp-manga`;
        return this._parseList(await this._safeFetch(url, true));
    },

    async getNovelDetails(novelUrl) {
        const html = await this._safeFetch(novelUrl, false);
        const doc = await app.parseHtml(html);

        let title = '';
        const titleEl =
            (await doc.querySelector('.post-title h1')) ||
            (await doc.querySelector('#manga-title h1')) ||
            (await doc.querySelector('.manga-title')) ||
            // cenele ships none of the above -- its "NovelHub" theme
            // prefixes everything `nhv-`, and without this the novel
            // renders as "بدون عنوان".
            (await doc.querySelector('h1.nhv-novel-title'));
        if (titleEl) title = app.utils.cleanText(await titleEl.text());

        // `.summary_image` is classic Madara. cenele's NovelHub theme has
        // none, so its novels showed no cover; the featured image and
        // og:image are what every WordPress theme still ships.
        let coverUrl = null;
        const coverEl =
            (await doc.querySelector('.summary_image img')) ||
            (await doc.querySelector('img.wp-post-image'));
        if (coverEl) coverUrl = await this._imageUrl(coverEl);
        if (!coverUrl) {
            const og = await doc.querySelector('meta[property="og:image"]');
            const src = og ? (await og.attr('content')) || '' : '';
            coverUrl = src ? app.utils.absoluteUrl(this.baseUrl, src) : null;
        }

        // Author / artist / genres / status live in labelled
        // `.post-content_item` rows.
        let author = null;
        let artist = null;
        let status = 'unknown';
        const genres = [];
        const rows = await doc.querySelectorAll(
            '.post-content_item, .post-content',
        );
        for (const row of rows) {
            const h5El = await row.querySelector('h5');
            const label = h5El ? (await h5El.text()).trim() : '';
            const valEl =
                (await row.querySelector('.summary-content')) ||
                (await row.querySelector('.summary_content'));
            if (!valEl) continue;
            if (label.includes('التصنيف') || /genre|género|kategori/i.test(label)) {
                const as = await valEl.querySelectorAll('a');
                for (const a of as) {
                    const t = app.utils.cleanText(await a.text());
                    if (t && genres.indexOf(t) === -1) genres.push(t);
                }
            } else if (label.includes('المؤلف') || /author|autor/i.test(label)) {
                author = app.utils.cleanText(await valEl.text()) || null;
            } else if (label.includes('الرسام') || /artist/i.test(label)) {
                artist = app.utils.cleanText(await valEl.text()) || null;
            } else if (label.includes('الحالة') || /status|estado|durum/i.test(label)) {
                const t = (await valEl.text()).trim();
                if (t.includes('مستمرة') || /ongoing/i.test(t)) status = 'ongoing';
                else if (t.includes('مكتملة') || /completed/i.test(t)) status = 'completed';
                else if (t.includes('متوقفة') || /hiatus/i.test(t)) status = 'hiatus';
            }
        }
        // "NovelHub" Madara variant fallbacks.
        if (genres.length === 0) {
            const g =
                (await doc.querySelector('.genres-content')) ||
                (await doc.querySelector('.nhv-novel-genres'));
            if (g) {
                const as = await g.querySelectorAll('a');
                for (const a of as) {
                    const t = app.utils.cleanText(await a.text());
                    if (t) genres.push(t);
                }
            }
        }
        if (!author) {
            const a =
                (await doc.querySelector('.manga-author a')) ||
                (await doc.querySelector('.manga-authors')) ||
                // The NovelHub ("nhv-") theme links the author to
                // /cont-author/<name>/ and labels nothing.
                (await doc.querySelector('.nhv-novel-meta a[href*="cont-author"]')) ||
                (await doc.querySelector('a[href*="cont-author"]'));
            if (a) author = app.utils.cleanText(await a.text()) || null;
        }

        // The loop above reads status from labelled `.post-content_item`
        // rows. hizomanga and cenele ship no such rows at all -- their
        // status sits in a dedicated element -- so both reported every
        // novel as `unknown` until this fallback.
        if (status === 'unknown') {
            const st =
                (await doc.querySelector('.manga-status')) ||
                (await doc.querySelector('.nhv-novel-status'));
            if (st) {
                const t = await st.text();
                if (t.includes('مستمرة') || /ongoing/i.test(t)) status = 'ongoing';
                else if (t.includes('مكتملة') || /completed/i.test(t))
                    status = 'completed';
                else if (t.includes('متوقفة') || /hiatus/i.test(t))
                    status = 'hiatus';
            }
        }

        let description = null;
        const descEl = await doc.querySelector('div.summary__content');
        if (descEl) {
            description = app.utils.cleanText(
                await descEl.text({ exclude: 'script, noscript, .code-block' }),
            );
        }
        if (!description) {
            // Neither hizomanga nor cenele has `div.summary__content`, so
            // both showed no description at all. hizomanga wraps the text
            // in `.manga-excerpt` behind an <h4>الملخص label; cenele's
            // NovelHub theme uses `.nhv-novel-synopsis`. Headings are
            // excluded so the label does not become the first line.
            const alt =
                (await doc.querySelector('.manga-excerpt .excerpt-content')) ||
                (await doc.querySelector('.nhv-novel-synopsis'));
            if (alt) {
                description =
                    app.utils.cleanText(
                        await alt.text({
                            exclude:
                                'h1, h2, h3, h4, h5, script, noscript, style, .code-block',
                        }),
                    ) || null;
            }
        }

        const chapters = await this._fetchChapters(novelUrl, doc);

        return {
            title: title || 'بدون عنوان',
            author: author,
            artist: artist,
            description: description,
            coverUrl: coverUrl,
            status: status,
            genres: genres,
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const html = await this._safeFetch(chapterUrl, false);
        const doc = await app.parseHtml(html);
        const content =
            (await doc.querySelector('.reading-content .text-left')) ||
            (await doc.querySelector('.text-left')) ||
            (await doc.querySelector('.reading-content')) ||
            (await doc.querySelector('.entry-content'));
        const paragraphs = [];
        if (content) {
            // Strip ad/script junk first (+ per-site anti-copy nodes).
            const junkSel =
                'script, style, ins, .code-block, .ads, .adsbygoogle' +
                (CFG.removeSelectors ? ', ' + CFG.removeSelectors : '');
            const junk = await content.querySelectorAll(junkSel);
            for (const j of junk) await j.remove();
            const pEls = await content.querySelectorAll('p');
            if (pEls.length > 0) {
                for (const p of pEls) {
                    const t = app.utils.cleanText(await p.text());
                    if (t) paragraphs.push(t);
                }
            } else {
                // No <p> — split the block text on newlines.
                const raw = await content.text();
                for (const line of raw.split(/\r?\n/)) {
                    const t = app.utils.cleanText(line);
                    if (t) paragraphs.push(t);
                }
            }
        }
        if (paragraphs.length === 0) {
            throw new Error('Madara: empty chapter content');
        }
        return { paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    async _fetchChapters(novelUrl, doc) {
        let listHtml = '';
        const novelPath = novelUrl.replace(/^https?:\/\/[^/]+/, ''); // "/manga/<slug>/"
        if (CFG.useNewChapterEndpoint) {
            try {
                listHtml = await app.request(
                    app.utils.absoluteUrl(this.baseUrl, novelPath + 'ajax/chapters/'),
                    { method: 'POST', headers: { Referer: novelUrl } },
                );
            } catch (e) {
                listHtml = '';
            }
        } else {
            let novelId = '';
            const ratingEl = await doc.querySelector('.rating-post-id');
            if (ratingEl) novelId = (await ratingEl.attr('value')) || '';
            if (!novelId) {
                const holder = await doc.querySelector('#manga-chapters-holder');
                if (holder) novelId = (await holder.attr('data-id')) || '';
            }
            if (!novelId) {
                // Newer Madara drops both of the above and carries the id
                // on the chapter-listing wrapper instead.
                const listing = await doc.querySelector('.page-content-listing');
                if (listing) novelId = (await listing.attr('data-manga-id')) || '';
            }
            if (novelId) {
                try {
                    listHtml = await app.request(
                        `${this.baseUrl}/wp-admin/admin-ajax.php`,
                        {
                            method: 'POST',
                            headers: {
                                'Content-Type':
                                    'application/x-www-form-urlencoded; charset=UTF-8',
                                Referer: novelUrl,
                            },
                            body:
                                'action=manga_get_chapters&manga=' +
                                encodeURIComponent(novelId),
                        },
                    );
                } catch (e) {
                    listHtml = '';
                }
            }
        }

        // Adopt the AJAX response ONLY when it actually carries chapter
        // rows. Every Madara page ships inline CSS that mentions
        // `.wp-manga-chapter`, so a plain substring test passes on a 404
        // error page too -- which is exactly how hizomanga broke: it
        // retired both AJAX endpoints, the 404 body passed the test, and
        // the perfectly good novel-page DOM was thrown away for one with
        // no rows in it. So test MARKUP (`class=`), then count the rows
        // before falling back -- a site whose inlined list is only a
        // teaser (cenele ships 8 of 30) must still prefer the AJAX list.
        let rows = [];
        if (
            listHtml &&
            listHtml !== '0' &&
            /class=["'][^"']*wp-manga-chapter/i.test(listHtml)
        ) {
            const listDoc = await app.parseHtml(listHtml);
            rows = await listDoc.querySelectorAll('.wp-manga-chapter');
        }
        if (rows.length === 0) {
            // Chapters inlined on the novel page. On hizomanga this is the
            // only source there is, and it is complete (293 rows with
            // dates on content/82180); the "show more" is a CSS collapse.
            rows = await doc.querySelectorAll('.wp-manga-chapter');
        }
        const chapters = [];
        const total = rows.length;
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const a = await row.querySelector('a');
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            if (!href || href === '#') continue;
            const cls = (await row.attr('class')) || '';
            const locked = cls.indexOf('premium-block') !== -1;
            let name = app.utils.cleanText(await a.text());
            if (locked) name = '🔒 ' + name;
            const dateEl = await row.querySelector('span.chapter-release-date');
            const dateUpload = dateEl
                ? app.utils.parseDate(app.utils.cleanText(await dateEl.text()))
                : null;
            chapters.push({
                url: app.utils.absoluteUrl(this.baseUrl, href),
                name: name || `الفصل ${total - i}`,
                chapterNumber: total - i,
                dateUpload: dateUpload,
            });
        }
        // Madara lists newest-first → reading order.
        chapters.reverse();
        return chapters;
    },

    async _parseList(html) {
        const doc = await app.parseHtml(html);
        const cards = await doc.querySelectorAll(
            '.page-item-detail, .c-tabs-item__content',
        );
        const out = [];
        const seen = {};
        for (const card of cards) {
            const titleEl = await card.querySelector('.post-title');
            if (!titleEl) continue;
            const a = await titleEl.querySelector('a');
            const href = a ? (await a.attr('href')) || '' : '';
            const name = a ? app.utils.cleanText(await a.text()) : '';
            if (!href || !name) continue;
            const url = app.utils.absoluteUrl(this.baseUrl, href);
            if (seen[url]) continue;
            seen[url] = true;
            const img = await card.querySelector('img');
            const coverUrl = img ? await this._imageUrl(img) : null;
            out.push({ url: url, title: name, coverUrl: coverUrl });
        }
        return out;
    },

    // The real image behind a possibly lazy-loaded <img>. Lazy attributes
    // come BEFORE `src`: a lazy-loading theme parks a spacer or a
    // placeholder in `src` and the real cover in one of these. Then the
    // first `srcset` candidate. A `dflazy` placeholder is never a cover.
    async _imageUrl(img) {
        const candidates = [
            await img.attr('data-lazy-src'),
            await img.attr('data-src'),
            await img.attr('data-cfsrc'),
            ((await img.attr('srcset')) || '').trim().split(/\s+/)[0],
            await img.attr('src'),
        ];
        for (const c of candidates) {
            const src = (c || '').trim();
            if (!src || /dflazy|^data:/i.test(src)) continue;
            return app.utils.absoluteUrl(this.baseUrl, src);
        }
        return null;
    },

    async _safeFetch(url, isSearch) {
        const html = await app.request(url);
        const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch ? app.utils.cleanText(titleMatch[1]) : '';
        const blocked = [
            'Just a moment...',
            'Un instant...',
            'Bot Verification',
            'Redirecting...',
            'You are being redirected...',
        ];
        // On search/deeper pages a soft failure shouldn't hard-throw.
        if (!isSearch && pageTitle && blocked.indexOf(pageTitle) !== -1) {
            throw new Error(
                'Source is behind Cloudflare or a captcha (' +
                    pageTitle +
                    '). Open in browser once, then retry.',
            );
        }
        return html;
    },
};

module.exports = Source;
