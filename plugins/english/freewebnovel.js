// FreeWebNovel (https://freewebnovel.com) — one of the biggest free English
// novel sites.
//
// Ported from LNReader's `readnovelfull` template (its `FWN.com` entry) to
// this app's host API, then brought up to date: verified live 2026-10-25,
// the upstream config is stale on two points, both fixed here.
//
//   - Listing:  /sort/most-popular[/N], /sort/latest-release[/N] → .li-row
//               (an out-of-range page repeats the last one; the app stops
//               paging on a page with nothing new)
//   - Search:   /search?keyword=<q>&page=N
//   - Novel:    /novel/<slug>; its article id is #indexListPage[data-article-id]
//   - Chapters: POST /api/chapterlist.php  aid=<id>&acode=<slug>&cid=1
//               → { html: "<option value=…>…</option>…" }, ALL chapters
//               in one request (the site's own reader uses this)
//   - Text:     /novel/<slug>/chapter-N?reader_plain=1 → div#article
//               WITHOUT reader_plain the paragraphs are SHUFFLED in the
//               markup and put back in order by script — read as served,
//               they came out of order. Upstream does not handle this.
//
// USER-AGENT. Cloudflare challenges a Chrome UA arriving over Dart's TLS
// stack and serves a plainly non-browser one, so every request names its
// own. Needs an app build that lets a plugin set it.
//
// WATERMARK. The site salts chapters with "freewebnovel.com" spelled in
// look-alike characters (math alphanumerics, Cyrillic, Greek, …) so that
// a plain text filter misses it. WATERMARK below is upstream's own pattern
// for it, copied verbatim from `multisrc/readnovelfull/sources.json`
// (FWN.com → customJs) by a script rather than retyped.

const BASE = 'https://freewebnovel.com';
const UA = 'Mozilla/5.0 (compatible; NovelReader/1.0)';
const WATERMARK = /(?:𝐟|ᵮ|𝑓|𝒇|𝒻|𝓯|𝔣|𝕗|𝖿|𝗳|𝙛|𝚏|ꬵ|ꞙ|ẝ|𝖋|ⓕ|ｆ|ƒ|ḟ|ʃ|բ|ᶠ|⒡|ſ|ꊰ|ʄ|∱|ᶂ|𝘧|\bf)(?:𝚛|ꭇ|ᣴ|ℾ|𝚪|𝛤|𝜞|𝝘|𝞒|Ⲅ|Г|Ꮁ|ᒥ|ꭈ|ⲅ|ꮁ|ⓡ|ｒ|ŕ|ṙ|ř|ȑ|ȓ|ṛ|ṝ|ŗ|г|Ր|ɾ|ᥬ|ṟ|ɍ|ʳ|⒭|ɼ|ѓ|ᴦ|ᶉ|𝐫|𝑟|𝒓|𝓇|𝓻|𝔯|𝕣|𝖗|𝗋|𝗿|𝘳|𝙧|ᵲ|ґ|ᵣ|r)(?:ə|ә|ⅇ|ꬲ|ꞓ|⋴|𝛆|𝛜|𝜀|𝜖|𝜺|𝝐|𝝴|𝞊|𝞮|𝟄|ⲉ|ꮛ|𐐩|Ꞓ|Ⲉ|⍷|𝑒|𝓮|𝕖|𝖊|𝘦|𝗲|𝚎|𝙚|𝒆|𝔢|𝖾|𝐞|Ҿ|ҿ|ⓔ|ｅ|⒠|è|ᧉ|é|ᶒ|ê|ɘ|ἔ|ề|ế|ễ|૯|ǝ|є|ε|ē|ҽ|ɛ|ể|ẽ|ḕ|ḗ|ĕ|ė|ë|ẻ|ě|ȅ|ȇ|ẹ|ệ|ȩ|ɇ|ₑ|ę|ḝ|ḙ|ḛ|℮|е|ԑ|ѐ|ӗ|ᥱ|ё|ἐ|ἑ|ἒ|ἓ|ἕ|ℯ|e)+(?:𝐰|ꝡ|𝑤|𝒘|𝓌|𝔀|𝔴|𝕨|𝖜|𝗐|𝘄|𝘸|𝙬|𝚠|ա|ẁ|ꮃ|ẃ|ⓦ|⍵|ŵ|ẇ|ẅ|ẘ|ẉ|ⱳ|ὼ|ὠ|ὡ|ὢ|ὣ|ω|ὤ|ὥ|ὦ|ὧ|ῲ|ῳ|ῴ|ῶ|ῷ|Ⱳ|ѡ|ԝ|ᴡ|ώ|ᾠ|ᾡ|ᾢ|ᾣ|ᾤ|ᾥ|ᾦ|ɯ|𝝕|𝟉|𝞏|w)(?:ə|ә|ⅇ|ꬲ|ꞓ|⋴|𝛆|𝛜|𝜀|𝜖|𝜺|𝝐|𝝴|𝞊|𝞮|𝟄|ⲉ|ꮛ|𐐩|Ꞓ|Ⲉ|⍷|𝑒|𝓮|𝕖|𝖊|𝘦|𝗲|𝚎|𝙚|𝒆|𝔢|𝖾|𝐞|Ҿ|ҿ|ⓔ|ｅ|⒠|è|ᧉ|é|ᶒ|ê|ɘ|ἔ|ề|ế|ễ|૯|ǝ|є|ε|ē|ҽ|ɛ|ể|ẽ|ḕ|ḗ|ĕ|ė|ë|ẻ|ě|ȅ|ȇ|ẹ|ệ|ȩ|ɇ|ₑ|ę|ḝ|ḙ|ḛ|℮|е|ԑ|ѐ|ӗ|ᥱ|ё|ἐ|ἑ|ἒ|ἓ|ἕ|ℯ|e)(?:ꮟ|Ꮟ|𝐛|𝘣|𝒷|𝔟|𝓫|𝖇|𝖻|𝑏|𝙗|𝕓|𝒃|𝗯|𝚋|♭|ᑳ|ᒈ|ｂ|ᖚ|ᕹ|ᕺ|ⓑ|ḃ|ḅ|ҍ|ъ|ḇ|ƃ|ɓ|ƅ|ᖯ|Ƅ|Ь|ᑲ|þ|Ƃ|⒝|Ъ|ᶀ|ᑿ|ᒀ|ᒂ|ᒁ|ᑾ|ь|ƀ|Ҍ|Ѣ|ѣ|ᔎ |b)(?:ո|ռ|ח|𝒏|𝓷|𝙣|𝑛|𝖓|𝔫|𝗇|𝚗|𝗻|ᥒ|ⓝ|ή|ｎ|ǹ|ᴒ|ń|ñ|ᾗ|η|ṅ|ň|ṇ|ɲ|ņ|ṋ|ṉ|ղ|ຖ|Ռ|ƞ|ŋ|⒩|ภ|ก|ɳ|п|ŉ|л|ԉ|Ƞ|ἠ|ἡ|ῃ|դ|ᾐ|ᾑ|ᾒ|ᾓ|ᾔ|ᾕ|ᾖ|ῄ|ῆ|ῇ|ῂ|ἢ|ἣ|ἤ|ἥ|ἦ|ἧ|ὴ|ή|በ|ቡ|ቢ|ባ|ቤ|ብ|ቦ|ȵ|𝛈|𝜂|𝜼|𝝶|𝞰|𝕟|𝘯|𝐧|𝓃|ᶇ|ᵰ|ᥥ|∩|n)(?:ం|ಂ|ം|ං|૦|௦|۵|ℴ|𝑜|𝒐|𝖔|ꬽ|𝝄|𝛔|𝜎|𝝈|𝞂|ჿ|𝚘|০|୦|ዐ|𝛐|𝗈|𝞼|ဝ|ⲟ|𝙤|၀|𐐬|𝔬|𐓪|𝓸|🇴|⍤|○|ϙ|🅾|𝒪|𝖮|𝟢|𝟶|𝙾|𝘰|𝗼|𝕠|𝜊|𝐨|𝝾|𝞸|ᐤ|ⓞ|ѳ|᧐|ᥲ|ð|ｏ|ఠ|ᦞ|Փ|ò|ө|ӧ|ó|º|ō|ô|ǒ|ȏ|ŏ|ồ|ȭ|ṏ|ὄ|ṑ|ṓ|ȯ|ȫ|๏|ᴏ|ő|ö|ѻ|о|ዐ|ǭ|ȱ|০|୦|٥|౦|೦|൦|๐|໐|ο|օ|ᴑ|०|੦|ỏ|ơ|ờ|ớ|ỡ|ở|ợ|ọ|ộ|ǫ|ø|ǿ|ɵ|ծ|ὀ|ὁ|ό|ὸ|ό|ὂ|ὃ|ὅ|o)(?:∨|⌄|⋁|ⅴ|𝐯|𝑣|𝒗|𝓋|𝔳|𝕧|𝖛|𝗏|ꮩ|ሀ|ⓥ|ｖ|𝜐|𝝊|ṽ|ṿ|౮|ง|ѵ|ע|ᴠ|ν|ט|ᵥ|ѷ|៴|ᘁ|𝙫|𝚟|𝛎|𝜈|𝝂|𝝼|𝞶|𝘷|𝘃|𝓿|v)(?:ə|ә|ⅇ|ꬲ|ꞓ|⋴|𝛆|𝛜|𝜀|𝜖|𝜺|𝝐|𝝴|𝞊|𝞮|𝟄|ⲉ|ꮛ|𐐩|Ꞓ|Ⲉ|⍷|𝑒|𝓮|𝕖|𝖊|𝘦|𝗲|𝚎|𝙚|𝒆|𝔢|𝖾|𝐞|Ҿ|ҿ|ⓔ|ｅ|⒠|è|ᧉ|é|ᶒ|ê|ɘ|ἔ|ề|ế|ễ|૯|ǝ|є|ε|ē|ҽ|ɛ|ể|ẽ|ḕ|ḗ|ĕ|ė|ë|ẻ|ě|ȅ|ȇ|ẹ|ệ|ȩ|ɇ|ₑ|ę|ḝ|ḙ|ḛ|℮|е|ԑ|ѐ|ӗ|ᥱ|ё|ἐ|ἑ|ἒ|ἓ|ἕ|ℯ|e)(?:ⓛ|ｌ|ŀ|ĺ|ľ|ḷ|ḹ|ļ|Ӏ|ℓ|ḽ|ḻ|ł|ﾚ|ɭ|ƚ|ɫ|ⱡ|\||Ɩ|⒧|ʅ|ǀ|ו|ן|Ι|І|｜|ᶩ|ӏ|𝓘|𝕀|𝖨|𝗜|𝘐|𝐥|𝑙|𝒍|𝓁|𝔩|𝕝|𝖑|𝗅|𝗹|𝘭|𝚕|𝜤|𝝞|ı|𝚤|ɩ|ι|𝛊|𝜄|𝜾|𝞲|I|l)(?:.?(?:🝌|ｃ|ⅽ|𝐜|𝑐|𝒄|𝒸|𝓬|𝔠|𝕔|𝖈|𝖼|𝗰|𝘤|𝙘|𝚌|ᴄ|ϲ|ⲥ|с|ꮯ|𐐽|ⲥ|𐐽|ꮯ|ĉ|ｃ|ⓒ|ć|č|ċ|ç|ҁ|ƈ|ḉ|ȼ|ↄ|с|ር|ᴄ|ϲ|ҫ|꒝|ς|ɽ|ϛ|𝙲|ᑦ|᧚|𝐜|𝑐|𝒄|𝒸|𝓬|𝔠|𝕔|𝖈|𝖼|𝗰|𝘤|𝙘|𝚌|₵|🇨|ᥴ|ᒼ|ⅽ|c)(?:ం|ಂ|ം|ං|૦|௦|۵|ℴ|𝑜|𝒐|𝖔|ꬽ|𝝄|𝛔|𝜎|𝝈|𝞂|ჿ|𝚘|০|୦|ዐ|𝛐|𝗈|𝞼|ဝ|ⲟ|𝙤|၀|𐐬|𝔬|𐓪|𝓸|🇴|⍤|○|ϙ|🅾|𝒪|𝖮|𝟢|𝟶|𝙾|𝘰|𝗼|𝕠|𝜊|𝐨|𝝾|𝞸|ᐤ|ⓞ|ѳ|᧐|ᥲ|ð|ｏ|ఠ|ᦞ|Փ|ò|ө|ӧ|ó|º|ō|ô|ǒ|ȏ|ŏ|ồ|ȭ|ṏ|ὄ|ṑ|ṓ|ȯ|ȫ|๏|ᴏ|ő|ö|ѻ|о|ዐ|ǭ|ȱ|০|୦|٥|౦|೦|൦|๐|໐|ο|օ|ᴑ|०|੦|ỏ|ơ|ờ|ớ|ỡ|ở|ợ|ọ|ộ|ǫ|ø|ǿ|ɵ|ծ|ὀ|ὁ|ό|ὸ|ό|ὂ|ὃ|ὅ|o)(?:₥|ᵯ|𝖒|𝐦|𝗆|𝔪|𝕞|𝓂|ⓜ|ｍ|ന|ᙢ|൩|ḿ|ṁ|ⅿ|ϻ|ṃ|ጠ|ɱ|៳|ᶆ|𝒎|𝙢|𝓶|𝚖|𝑚|𝗺|᧕|᧗|m))?/g;

const Source = {
    id: 'freewebnovel',
    name: 'FreeWebNovel',
    lang: 'en',
    version: '1.0.1',
    nsfw: false,
    baseUrl: BASE,

    async getPopular(page) {
        return this._parseList(await this._fetch(this._sorted('most-popular', page)));
    },

    async getLatest(page) {
        return this._parseList(await this._fetch(this._sorted('latest-release', page)));
    },

    async search(query, page) {
        const q = String(query || '').trim();
        if (!q) return [];
        return this._parseList(
            await this._fetch(`${BASE}/search?keyword=${encodeURIComponent(q)}&page=${page}`),
        );
    },

    async getNovelDetails(novelUrl) {
        const html = await this._fetch(novelUrl);
        const doc = await app.parseHtml(html);
        const slug = this._slug(novelUrl);

        const h1 = await doc.querySelector('.m-desc h1.tit, h1.tit');
        const img = await doc.querySelector('.m-imgtxt .pic img');
        const src = img ? (await img.attr('src')) || '' : '';

        // Each info row is an icon span whose `title` names the field,
        // then the value in `.right`.
        let author = null;
        let status = 'unknown';
        const genres = [];
        for (const item of await doc.querySelectorAll('.m-imgtxt .txt .item')) {
            const label = await item.querySelector('span[title]');
            const right = await item.querySelector('.right');
            if (!label || !right) continue;
            const key = ((await label.attr('title')) || '').toLowerCase();
            if (key === 'author') {
                author = app.utils.cleanText(await right.text()) || null;
            } else if (key === 'genre') {
                for (const a of await right.querySelectorAll('a')) {
                    const t = app.utils.cleanText(await a.text());
                    if (t && genres.indexOf(t) === -1) genres.push(t);
                }
            } else if (key === 'status') {
                const t = (await right.text()).toLowerCase();
                status = t.indexOf('completed') !== -1 ? 'completed' : t.indexOf('ongoing') !== -1 ? 'ongoing' : 'unknown';
            }
        }

        const desc = await doc.querySelector('.m-desc .txt .inner');
        const description = desc ? htmlToParagraphs(await desc.html()).join('\n\n') || null : null;

        const id = html.match(/data-article-id="(\d+)"/) || html.match(/data-articleid="(\d+)"/);

        return {
            title: h1 ? app.utils.cleanText(await h1.text()) : 'Untitled',
            author: author,
            artist: null,
            description: description,
            coverUrl: src ? app.utils.absoluteUrl(BASE, src) : null,
            status: status,
            genres: genres,
            chapters: id ? await this._chapters(slug, id[1]) : [],
        };
    },

    async getChapter(chapterUrl) {
        const url = chapterUrl + (chapterUrl.indexOf('?') === -1 ? '?' : '&') + 'reader_plain=1';
        const doc = await app.parseHtml(await this._fetch(url));
        const content = await doc.querySelector('#article');
        if (!content) throw new Error('FreeWebNovel: chapter content not found');
        for (const junk of await content.querySelectorAll(
            '.reader-ad-skip, .fnw-content-state, .pubadx-slot, script, style, ins',
        )) {
            await junk.remove();
        }
        const html = cleanContent(await content.html()).replace(WATERMARK, '');
        const paragraphs = htmlToParagraphs(html);
        if (paragraphs.length === 0) throw new Error('FreeWebNovel: empty chapter');
        return { html: html, paragraphs: paragraphs };
    },

    // ── internals ──────────────────────────────────────────────────────

    _sorted(kind, page) {
        return page > 1 ? `${BASE}/sort/${kind}/${page}` : `${BASE}/sort/${kind}`;
    },

    async _chapters(slug, articleId) {
        const body = await app.request(`${BASE}/api/chapterlist.php`, {
            method: 'POST',
            headers: {
                'User-Agent': UA,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                Referer: `${BASE}/novel/${slug}`,
            },
            body: `aid=${encodeURIComponent(articleId)}&acode=${encodeURIComponent(slug)}&cid=1`,
        });
        let res;
        try {
            res = JSON.parse(body);
        } catch (e) {
            throw new Error('FreeWebNovel: the chapter list did not load');
        }
        const out = [];
        const re = /<option[^>]*value="([^"]+)"[^>]*>([\s\S]*?)<\/option>/gi;
        let m;
        while ((m = re.exec(String((res && res.html) || '')))) {
            const name = stripTags(m[2]).trim();
            out.push({
                url: app.utils.absoluteUrl(BASE, m[1]),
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
        for (const row of await doc.querySelectorAll('.li-row')) {
            const a = await row.querySelector('h3.tit a');
            if (!a) continue;
            const href = (await a.attr('href')) || '';
            const title = app.utils.cleanText((await a.attr('title')) || (await a.text()));
            if (!href || !title) continue;
            const url = app.utils.absoluteUrl(BASE, href);
            if (seen[url]) continue;
            seen[url] = true;
            const img = await row.querySelector('.pic img');
            const src = img ? (await img.attr('src')) || '' : '';
            out.push({ url: url, title: title, coverUrl: src ? app.utils.absoluteUrl(BASE, src) : null });
        }
        return out;
    },

    _slug(url) {
        const m = String(url).match(/\/novel\/([^/?#]+)/);
        if (!m) throw new Error('FreeWebNovel: unrecognised URL');
        return m[1];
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
