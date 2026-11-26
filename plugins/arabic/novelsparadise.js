// Novels Paradise (جنة الروايات) — Arabic novel source
// (https://novelsparadise.site).
//
// LightNovelWP WordPress theme — IDENTICAL structure to the bundled
// kolnovel plugin, so this is the same logic with a different baseUrl.
// LNReader config: multisrc/lightnovelwp/sources.json → novelsparadise
// (lang Arabic, reverseChapters true).
//
// Theme layout:
//   - Listing:        /series/?page=N&order={popular|latest}
//   - Search:         /page/N/?s=<query>
//   - Novel pages:    /series/<slug>/  (linked from listing cards)
//   - Chapter pages:  /<chapter-slug>/ (linked from .eplister rows)
//
// Cloudflare-fronted; _safeFetch detects an active challenge and asks the
// user to solve it. Lists newest-first; we reverse so chapter 1 sorts first.

const Source = {
    id: 'novelsparadise',
    name: 'Novels Paradise',
    lang: 'ar',
    version: '1.0.1',
    nsfw: false,
    baseUrl: 'https://novelsparadise.site',

    async getPopular(page) {
        const html = await this._safeFetch(
            `${this.baseUrl}/series/?page=${page}&order=popular`,
        );
        return this._parseList(html);
    },

    async getLatest(page) {
        const html = await this._safeFetch(
            `${this.baseUrl}/series/?page=${page}&order=latest`,
        );
        return this._parseList(html);
    },

    async search(query, page) {
        const html = await this._safeFetch(
            `${this.baseUrl}/page/${page}/?s=${encodeURIComponent(query)}`,
        );
        return this._parseList(html);
    },

    // LNReader's safeFecth equivalent — detects Cloudflare / captcha
    // pages by inspecting the response's <title> and throws a clear
    // error instead of silently returning garbage data.
    async _safeFetch(url) {
        // novelsparadise serves a Cloudflare interstitial on chapter +
        // search pages (HTTP 403 "Just a moment"); listing + novel pages
        // are open. A challenge can surface EITHER as a thrown DioException
        // OR as a 200/403 body whose <title> is the interstitial. In both
        // cases throw the app's Cloudflare marker so the host routes to the
        // "Solve Cloudflare" flow (after solving, cf_clearance persists for
        // this host and requests succeed).
        let html;
        try {
            html = await app.request(url);
        } catch (e) {
            const msg = (e && e.message) || String(e);
            // A genuine connectivity failure → rethrow so the host shows
            // the "no internet" message, not the Cloudflare flow.
            if (/socket|connection|timed?\s*out|host lookup|network/i.test(msg)) {
                throw e;
            }
            // Otherwise (403 / "bad response" / blocked) treat as the
            // Cloudflare challenge this site is known to serve.
            throw new Error('__CLOUDFLARE_CHALLENGE__ ' + url);
        }
        const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch
            ? app.utils.cleanText(titleMatch[1])
            : '';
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

    async getNovelDetails(novelUrl) {
        const html = await this._safeFetch(novelUrl);
        const doc = await app.parseHtml(html);

        // Title + cover. LNReader's `parseNovel` pulls both off the
        // same `.ts-post-image` img (title attr + src/data-src). When
        // that img is absent or its title attr is empty, fall back to
        // the heading + a separate cover selector.
        let title = '';
        let coverUrl = null;
        const coverEl = await doc.querySelector('img.ts-post-image');
        if (coverEl) {
            title = app.utils.cleanText((await coverEl.attr('title')) || '');
            const src =
                (await coverEl.attr('data-src')) ||
                (await coverEl.attr('data-lazy-src')) ||
                (await coverEl.attr('src')) ||
                '';
            coverUrl = src ? app.utils.absoluteUrl(this.baseUrl, src) : null;
        }
        // Title fallbacks (in order): h1.entry-title → .ts-breadcrumb
        // last item → og:title meta → document <title>.
        if (!title) {
            const h1 = await doc.querySelector('h1.entry-title');
            if (h1) title = app.utils.cleanText(await h1.text());
        }
        if (!title) {
            const ogTitle = await doc.querySelector(
                'meta[property="og:title"]',
            );
            if (ogTitle) {
                title = app.utils.cleanText(
                    (await ogTitle.attr('content')) || '',
                );
            }
        }
        if (!title) {
            const docTitle = await doc.querySelector('title');
            if (docTitle) {
                // Document title is usually "Novel Name - Site Name".
                // Strip the trailing site suffix if present.
                let raw = app.utils.cleanText(await docTitle.text());
                const sep = raw.lastIndexOf(' - ');
                if (sep > 0) raw = raw.substring(0, sep);
                title = raw;
            }
        }
        // Cover fallback if the .ts-post-image path failed: og:image.
        if (!coverUrl) {
            const ogImg = await doc.querySelector('meta[property="og:image"]');
            if (ogImg) {
                const src = (await ogImg.attr('content')) || '';
                coverUrl = src
                    ? app.utils.absoluteUrl(this.baseUrl, src)
                    : null;
            }
        }

        // Genres — .genxed / .sertogenre contain anchor tags.
        const genres = [];
        const genreEls = await doc.querySelectorAll(
            '.genxed a, .sertogenre a',
        );
        for (const el of genreEls) {
            const text = app.utils.cleanText(await el.text());
            if (text) genres.push(text);
        }

        // Description — prefer itemprop=description, fall back to
        // .entry-content. We pull the innerHTML (not .text()) so we
        // can replicate LNReader's "depth-1 only" summary parse:
        // strip <script>/<style> + nested <div> subtrees, which hold
        // the ad scripts (window.pubfuturetag), site branding
        // (ko*lno*vel), and "read only on our site" watermarks. Plain
        // .text() would slurp all of that in.
        let description = null;
        const descEl =
            (await doc.querySelector('div[itemprop="description"]')) ||
            (await doc.querySelector('.entry-content'));
        if (descEl) {
            // Strip junk descendants and read the prose in a SINGLE
            // host call: text({exclude}) removes matching descendants
            // in-memory (Dart/package:html) then returns the remaining
            // text. Excluding all descendant <div> mirrors LNReader's
            // "depth-1 only" summary read — kolnovel synopsis sits in
            // direct text / <p>, never a nested div; the ad scripts
            // (window.pubfuturetag), injected <style>, and branding /
            // "read only on our site" watermarks all live in nested
            // <div>/<script>. Doing this as one call (not N per-node
            // removes) is what keeps novels whose .entry-content wraps
            // the whole page body from freezing on open.
            description = app.utils.cleanText(
                await descEl.text({
                    exclude:
                        'script, style, ins, iframe, noscript, .code-block, div',
                }),
            );
        }

        // Author + Status — both live inside .spe / .sertostat info boxes.
        // Each label/value pair is a <span>; the leading text-node holds
        // the label (with a trailing colon).
        let author = null;
        let status = 'unknown';
        const infoSpans = await doc.querySelectorAll(
            '.spe span, .sertostat span',
        );
        for (const span of infoSpans) {
            const raw = (await span.text()).trim();
            const lower = raw.toLowerCase();
            if (raw.includes('الكاتب') || lower.includes('author')) {
                const aEl = await span.querySelector('a');
                author = aEl
                    ? app.utils.cleanText(await aEl.text())
                    : app.utils.cleanText(raw.replace(/^[^:：]*[:：]\s*/, ''));
            }
            if (raw.includes('الحالة') || lower.includes('status')) {
                if (raw.includes('مكتملة') || lower.includes('completed')) {
                    status = 'completed';
                } else if (
                    raw.includes('مستمرة') ||
                    lower.includes('ongoing')
                ) {
                    status = 'ongoing';
                } else if (
                    raw.includes('متوقفة') ||
                    lower.includes('hiatus')
                ) {
                    status = 'hiatus';
                }
            }
        }
        // Fallback: scan the whole .sertostat block for status keywords if
        // we couldn't pick them up from labelled spans.
        if (status === 'unknown') {
            const statBlock = await doc.querySelector('.sertostat');
            if (statBlock) {
                const t = (await statBlock.text()).toLowerCase();
                if (t.includes('مكتملة') || t.includes('completed')) {
                    status = 'completed';
                } else if (t.includes('مستمرة') || t.includes('ongoing')) {
                    status = 'ongoing';
                } else if (t.includes('متوقفة') || t.includes('hiatus')) {
                    status = 'hiatus';
                }
            }
        }

        // Chapters — parse from the RAW page HTML, NOT app.parseHtml's
        // DOM. app.parseHtml is backed by Dart's `package:html`, whose
        // strict tree construction mis-nests very long chapter lists and
        // silently drops most <li> — capping the count far below the real
        // total (e.g. 368 of 2000+). LNReader streams the raw HTML; we do
        // the equivalent with a scoped regex over the eplister region.
        // (The full page is already in `html`, intact — title/cover above
        // prove the response wasn't truncated.) Fall back to the DOM path
        // only if the raw parse somehow finds nothing.
        let chapters = this._parseChapters(
            this._extractChapterListHtml(html),
            title,
        );
        if (chapters.length === 0) {
            const eplisterEl =
                (await doc.querySelector('.eplister')) ||
                (await doc.querySelector('#chapterlist')) ||
                (await doc.querySelector('.bxcl'));
            chapters = this._parseChapters(
                eplisterEl ? await eplisterEl.html() : '',
                title,
            );
        }
        // Dedup by URL — defensive against a volume wrapper that nests or
        // repeats the `eplister` class. Keeps the first occurrence so
        // page order is preserved.
        const seenUrls = {};
        chapters = chapters.filter(function (c) {
            if (!c.url || seenUrls[c.url]) return false;
            seenUrls[c.url] = true;
            return true;
        });
        // kolnovel lists chapters newest-first — reverse so the reader
        // gets them in reading order (chapter 1 at index 0).
        chapters.reverse();

        return {
            title: title,
            author: author,
            description: description,
            coverUrl: coverUrl,
            status: status,
            genres: genres,
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        const html = await this._safeFetch(chapterUrl);
        const doc = await app.parseHtml(html);

        // Anti-scraping cleanup with the REAL parser (package:html via
        // app.parseHtml), not regex. Mirrors LNReader's kolnovel
        // customJs but more robust — proper DOM, no fragile string
        // matching. Runs in the worker isolate, so even ~50 host calls
        // never touch the UI thread.
        //
        //   1. The inline `<article> <style>` block names the CSS
        //      classes used to hide injected junk paragraphs. Collect
        //      those class names (regex on CSS text is fine — CSS
        //      selectors are regular; it's HTML structure you can't
        //      regex). LNReader does the exact same `\.\w+(?=\s*[,{])`.
        //   2. Remove every <p> carrying one of those classes, plus
        //      ad/script wrappers, from the chapter body.
        //   3. Read the surviving <p> text — clean synopsis prose.

        // The chapter body container. Newer kolnovel uses `.epcontent`;
        // fall back to `.entry-content` then the whole document.
        const content =
            (await doc.querySelector('.epcontent')) ||
            (await doc.querySelector('.entry-content')) ||
            doc;

        // 1. Hidden-junk classes from inline <article> <style>.
        const classNames = [];
        const styleEls = await doc.querySelectorAll('article style, .epcontent style');
        for (const styleEl of styleEls) {
            const css = await styleEl.text();
            const matches = css.match(/\.\w+(?=\s*[,{])/g) || [];
            for (let i = 0; i < matches.length; i++) {
                const cls = matches[i].slice(1); // strip leading dot
                if (classNames.indexOf(cls) === -1) classNames.push(cls);
            }
        }

        // 2. Remove matching <p> + ad/script blocks from the body.
        if (classNames.length > 0) {
            const selector = classNames.map((c) => 'p.' + c).join(', ');
            const junkPs = await content.querySelectorAll(selector);
            for (const el of junkPs) {
                await el.remove();
            }
        }
        const ads = await content.querySelectorAll(
            '.code-block, script, style, ins, iframe, noscript',
        );
        for (const el of ads) {
            await el.remove();
        }

        // 3. Extract the surviving paragraphs.
        const paragraphs = [];
        const pEls = await content.querySelectorAll('p');
        for (const p of pEls) {
            const text = app.utils.cleanText(await p.text());
            if (text) paragraphs.push(text);
        }
        // `html` is deliberately NOT sent for this source.
        //
        // The loop above keeps only <p>, which is what upstream does too.
        // `content.html()` would hand the app the whole container — the
        // bottom nav, the "you may also like" block, and the chapter
        // <select>, which on a long novel collapses its entire chapter
        // list into a single paragraph. The app PREFERS `html` when it is
        // present, so sending it would replace this curated text with
        // that, on every chapter, to gain images in the rare chapter that
        // has one. That needs a reconstruction from the surviving <p>
        // plus images, verified against real markup — not a guess.
        return { paragraphs: paragraphs };
    },

    // Internal — list-page parser. Regex-only (no DOM host calls per
    // card — a page has ~30 cards and each DOM round trip adds up).
    //
    // We match the *novel-page anchors* directly (href contains the
    // series path) rather than depending on an <article> wrapper.
    // This fixes two real-world bugs:
    //   - Cards aren't always wrapped in <article>.
    //   - Each card has MULTIPLE anchors (cover/title link + a
    //     latest-chapter sublink). The chapter sublink doesn't point
    //     at /series/, so filtering on the series path picks the
    //     correct novel link every time.
    // Anchors can't legally nest, so `([\s\S]*?)</a>` bounds each
    // card link correctly.
    _parseList(html) {
        const items = this._parseListByAnchors(html, '/series/');
        // Fallback: if the site ever drops the /series/ path segment,
        // retry with a looser "any anchor wrapping an <img>" match so
        // we still surface something instead of an empty grid.
        if (items.length > 0) return items;
        return this._parseListByAnchors(html, null);
    },

    _parseListByAnchors(html, requirePathSegment) {
        const items = [];
        const seen = {};
        const anchorRe =
            /<a\b([^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
        let m;
        while ((m = anchorRe.exec(html)) !== null) {
            const openAttrs = m[1];
            const href = decodeEntities(m[2]);
            const inner = m[3];

            // Restrict to novel-page links when a path segment is
            // required (primary pass).
            if (requirePathSegment && href.indexOf(requirePathSegment) === -1) {
                continue;
            }

            // A real card link wraps a cover <img>. Anchors without
            // one are nav / breadcrumb / "view all" links — skip.
            const imgMatch = inner.match(/<img\b([^>]*)>/i);
            if (!imgMatch) continue;

            // Dedup — the same novel can be linked more than once.
            if (seen[href]) continue;
            seen[href] = true;

            // Title preference: <a title> attr → .tt text → inner text.
            // All run through decodeEntities so Arabic titles with
            // encoded spaces / punctuation (&nbsp;, &#8211;, …) render
            // correctly instead of as literal entity codes.
            let title = '';
            const titleAttrMatch = openAttrs.match(
                /\btitle\s*=\s*["']([^"']+)["']/i,
            );
            if (titleAttrMatch) title = titleAttrMatch[1];
            if (!title) {
                const ttMatch = inner.match(
                    /class\s*=\s*["'][^"']*\btt\b[^"']*["'][^>]*>([\s\S]*?)<\//i,
                );
                if (ttMatch) title = ttMatch[1];
            }
            if (!title) title = inner;
            title = app.utils.cleanText(stripTags(title));
            if (!title) continue;

            // Cover — prefer data-src / data-lazy-src (real lazy URL)
            // over src (often a 1×1 placeholder).
            const attrs = imgMatch[1];
            const dataSrc = attrs.match(
                /\bdata-(?:lazy-)?src\s*=\s*["']([^"']+)["']/i,
            );
            const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
            const coverSrc = decodeEntities(
                (dataSrc ? dataSrc[1] : null) || (src ? src[1] : '') || '',
            );

            items.push({
                url: app.utils.absoluteUrl(this.baseUrl, href),
                title: title,
                coverUrl: coverSrc
                    ? app.utils.absoluteUrl(this.baseUrl, coverSrc)
                    : null,
            });
        }
        return items;
    },

    // Internal — pull the chapter-list markup out of the RAW page HTML.
    // Locates the `.eplister` (or `#chapterlist` / `.bxcl`) container,
    // then returns everything up to the first </ul> — the span that
    // holds all chapter <li>. Mirrors how LNReader streams the raw HTML
    // (resetting its chapter-parse flag on </ul>), and sidesteps
    // package:html dropping <li> on huge lists. Falls back to the whole
    // page if the container isn't found.
    _extractChapterListHtml(html) {
        if (!html) return '';
        // kolnovel splits long novels into MULTIPLE volume sections, each
        // in its OWN `.eplister` block. LNReader re-arms its chapter
        // parser on every element whose class includes `eplister`, so it
        // reads EVERY volume; reading only the first gave just one
        // volume's chapters. So collect ALL `.eplister` (/`.bxcl`)
        // blocks. For each, take from just after its open tag up to the
        // first </ul> — the span holding that volume's <li>. Concatenate.
        const parts = [];
        const containerRe =
            /<(?:div|section|ul)\b[^>]*\bclass\s*=\s*["'][^"']*\b(?:eplister|bxcl)\b[^"']*["'][^>]*>/gi;
        let m;
        while ((m = containerRe.exec(html)) !== null) {
            const region = html.slice(m.index + m[0].length);
            const end = region.search(/<\/ul>/i);
            parts.push(end === -1 ? region : region.slice(0, end));
        }
        if (parts.length === 0) {
            const idm = html.match(
                /<div\b[^>]*\bid\s*=\s*["']chapterlist["'][^>]*>/i,
            );
            if (idm) {
                const region = html.slice(idm.index + idm[0].length);
                const end = region.search(/<\/ul>/i);
                parts.push(end === -1 ? region : region.slice(0, end));
            }
        }
        return parts.join('\n');
    },

    // Internal — chapter-list parser. Operates on the innerHTML of
    // the .eplister wrapper. Each row is roughly:
    //   <li>
    //     <a href="...">
    //       <div class="epl-num">12</div>
    //       <div class="epl-title">My Novel 12 - The Showdown</div>
    //       <div class="epl-date">2 days ago</div>
    //       <div class="epl-price">Free</div>
    //     </a>
    //   </li>
    // Returns objects matching `getNovelDetails` chapter contract.
    _parseChapters(innerHtml, novelTitle) {
        if (!innerHtml) return [];
        const chapters = [];
        const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
        let m;
        let idx = 0;
        while ((m = liRe.exec(innerHtml)) !== null) {
            const block = m[1];
            const hrefMatch = block.match(
                /<a\b[^>]*href\s*=\s*["']([^"']+)["']/i,
            );
            if (!hrefMatch) continue;
            const href = decodeEntities(hrefMatch[1]);

            let name = '';
            const titleMatch = block.match(
                /<[^>]*class\s*=\s*"[^"]*\bepl-title\b[^"]*"[^>]*>([\s\S]*?)<\//i,
            );
            if (titleMatch) {
                name = stripTags(titleMatch[1]).trim();
            }
            // Strip leading novel-title prefix (kolnovel doubles it).
            if (novelTitle && name && name.startsWith(novelTitle)) {
                name = name.substring(novelTitle.length).trim();
            }
            if (!name) {
                // Fall back to anchor text.
                const aTextMatch = block.match(
                    /<a\b[^>]*>([\s\S]*?)<\/a>/i,
                );
                if (aTextMatch) name = stripTags(aTextMatch[1]).trim();
            }

            const numMatch = block.match(
                /<[^>]*class\s*=\s*"[^"]*\bepl-num\b[^"]*"[^>]*>([\s\S]*?)<\//i,
            );
            let chapterNumber = null;
            if (numMatch) {
                const ns = stripTags(numMatch[1]).match(
                    /(\d+(?:\.\d+)?)/,
                );
                if (ns) chapterNumber = parseFloat(ns[1]);
            }

            const dateMatch = block.match(
                /<[^>]*class\s*=\s*"[^"]*\bepl-date\b[^"]*"[^>]*>([\s\S]*?)<\//i,
            );
            const dateUpload = dateMatch
                ? app.utils.parseDate(stripTags(dateMatch[1]).trim())
                : null;

            chapters.push({
                url: app.utils.absoluteUrl(this.baseUrl, href),
                name: name || `Chapter ${idx + 1}`,
                chapterNumber: chapterNumber,
                dateUpload: dateUpload,
            });
            idx++;
        }
        return chapters;
    },
};

// Module-private — decode HTML entities. Covers hex (`&#x2019;`) +
// decimal (`&#8211;`) numeric refs plus the common named ones. `&amp;`
// is decoded LAST so we don't double-decode `&amp;#39;`. This is the
// fix for garbled Arabic titles — attribute values + serialized
// innerHTML carry entities the regex paths would otherwise pass
// through verbatim (the DOM path via app.parseHtml decodes for free).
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
// entities. Hoisted so `_parseChapters` / `_parseList` can call it.
function stripTags(s) {
    return decodeEntities(String(s || '').replace(/<[^>]+>/g, ''));
}

module.exports = Source;
