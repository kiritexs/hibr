// مملكة الروايات — MkNov (https://mknov.com), Chinese/Korean/Japanese
// novels translated into Arabic. A Next.js site with a small JSON API.
//
// Ported from LNReader's `plugins/arabic/mknov.ts` (v1.0.0) to this
// app's host API, and corrected. Verified live 2026-10-25, no Cloudflare.
//
//   - Listing:  /api/works?offset=N&limit=N → bare array, newest first.
//               It takes no sort, filter or search parameter, so
//               "popular", the filters and search work over the whole
//               list (~1.9 MB, kept for a few minutes).
//   - Novel:    /novel/<id> → the work object rides in the page's RSC
//               payload (`"donghua":{…}`)
//   - Chapters: /api/works/<id>/chapters → { volumes: [{ chapters }] }
//   - Text:     /novel/<id>/chapter/<chapterId> — the text is a Next.js
//               Flight T-record (`<ref>:T<hex length>,<text>`) in the
//               `self.__next_f.push(...)` chunks, enciphered: see below.
//
// The cipher. The site swaps every Arabic letter for another and draws
// the text in a font (`protected-font-N`) whose glyphs swap them back; it
// also strews CJK and zero-width characters the font draws as nothing.
// It rotates between 19 such fonts, request by request, and names the
// one in use in the page. The 19 substitutions below were extracted from
// those fonts (upstream's FONT_CMAPS, re-encoded by script) and checked
// against the live site. Each decode is also checked for Arabic that
// reads (common words at a normal rate): a font this table does not
// know, or one served without a cipher, is retried, then every known
// cipher is tried before giving up.
//
// Fixed from upstream: a T-record's length is in UTF-8 BYTES. Upstream
// sliced that many characters, so ~2.7× too much — the page's CSS, its
// JSON-LD and the next records ran into the chapter — and then hid the
// overrun by deleting every Latin letter, digit-adjacent sign and
// diacritic from the text ("Lv.1", "STR", "تقريبًا" all lost). With the
// record cut at its real end, none of that is needed.

const BASE = 'https://mknov.com';
const PAGE = 30;
const LIST_TTL_MS = 10 * 60 * 1000;
const ATTEMPTS = 3;

// The 19 substitutions, one per protected font: CIPHERS[n][i] is the real
// letter for the enciphered letter CIPHER_KEYS[i] (the digits at the end
// are the site writing Persian digits for Arabic ones).
const CIPHER_KEYS = 'آأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوي۱۳۸۹';

const CIPHERS = {
    1: 'دإراغأنزضتثعبةآذوكفمظسقحئشيصطهجلؤخ١٣٨٩',
    2: 'أاوزقؤغذئظبهجآةإدمضستحفطخينصعلشكرث١٣٨٩',
    3: 'زؤوةغأجإشضقمئرداآهظلخسيصنبثعحطتكذف١٣٨٩',
    4: 'ذةأرغدشآفضيكجوزؤإهخحبلنصقتئعسطظماث١٣٨٩',
    5: 'وارذخدجإثظغعشزآؤةمتهئصقطينضلحسبكأف١٣٨٩',
    6: 'ؤةاآخزجأبفضطشودذإحقكيصئهنثظلسعتمرغ١٣٨٩',
    7: 'دةإذفريزضجظعشأوآؤكقحتصغلخنبمطهثسائ١٣٨٩',
    8: 'ادذزيإشؤثتفسئوأةرعقمظلبهنغضصطكجحآخ١٣٨٩',
    9: 'ؤدوةغذتإنشثكيزآأامقسئعجلخبفهصحظطرض١٣٨٩',
    10: 'دآزذشةفإضجئعثوؤأاحظمنكبطتخغلهصيسرق١٣٨٩',
    11: 'وؤرزفدجإيقغصنآاأةحخكتهبلضظشمطسئعذث١٣٨٩',
    12: 'إاأرنآضذغشقصيةوزؤمخهئكبلفظثحطعجسدت١٣٨٩',
    13: 'رؤذةثآئإبقشصيودأاهفعنكجطضظتسمحغلزخ١٣٨٩',
    14: 'أةرذيإشائقنمظوآؤدحضسبصغطثجفهكعتلزخ١٣٨٩',
    15: 'زذداشإتوظقيهئأةؤرعبكثلفمنغخطحسجصآض١٣٨٩',
    16: 'وؤرآتةغدثظخطشذزأإصنكقلئهجيضمسعفحاب١٣٨٩',
    17: 'إةوآبؤقزغشثهنردأاكفطيمئسظتخلعصضحذج١٣٨٩',
    18: 'اذآرضؤخإفئظمشأزودحيطبعنهثقجصسكغلةت١٣٨٩',
    19: 'ذؤةاخزتدشنبعيروأآلقكظسضهثغجمحصئطإف١٣٨٩',
};

const Source = {
    id: 'mknov',
    name: 'مملكة الروايات',
    lang: 'ar',
    version: '1.0.0',
    nsfw: false,
    baseUrl: BASE,

    filters: [
        {
            key: 'sort',
            label: 'الترتيب',
            type: 'select',
            default: 'views',
            options: [
                { value: 'views', label: 'الأكثر مشاهدة' },
                { value: 'newest', label: 'الأحدث إضافة' },
                { value: 'chapters', label: 'عدد الفصول' },
            ],
        },
        {
            key: 'status',
            label: 'الحالة',
            type: 'select',
            default: '',
            options: [
                { value: '', label: 'الكل' },
                { value: 'مستمر', label: 'مستمرة' },
                { value: 'مكتمل', label: 'مكتملة' },
            ],
        },
        {
            key: 'origin',
            label: 'الأصل',
            type: 'select',
            default: '',
            options: [
                { value: '', label: 'الكل' },
                { value: 'صينية', label: 'صينية' },
                { value: 'كورية', label: 'كورية' },
                { value: 'يابانية', label: 'يابانية' },
                { value: 'إنجليزية', label: 'إنجليزية' },
                { value: 'عربية', label: 'عربية' },
            ],
        },
    ],

    async getPopular(page, filters) {
        filters = filters || {};
        let list = await this._all();
        if (filters.status) {
            list = list.filter(function (w) {
                return String(w.status || '').trim() === filters.status;
            });
        }
        if (filters.origin) {
            list = list.filter(function (w) {
                return (w.genres || []).indexOf(filters.origin) !== -1;
            });
        }
        return pageOf(sorted(list, filters.sort || 'views'), page);
    },

    // Newest ADDED: the site keeps no "recently updated" list, here or in
    // its API. This one is a cheap call, unlike the whole list.
    async getLatest(page) {
        const works = await this._json(`${BASE}/api/works?offset=${(page - 1) * PAGE}&limit=${PAGE}`);
        return (Array.isArray(works) ? works : []).map(card);
    },

    async search(query, page) {
        const term = String(query || '').trim().toLowerCase();
        if (!term) return [];
        const hits = (await this._all()).filter(function (w) {
            return (
                String(w.titleAr || '').toLowerCase().indexOf(term) !== -1 ||
                String(w.title || '').toLowerCase().indexOf(term) !== -1 ||
                String(w.author || '').toLowerCase().indexOf(term) !== -1
            );
        });
        return pageOf(hits, page);
    },

    async getNovelDetails(novelUrl) {
        const id = this._workId(novelUrl);
        const work = (await this._work(id)) || {};
        const data = await this._json(`${BASE}/api/works/${id}/chapters`);
        const chapters = [];
        for (const v of (data && data.volumes) || []) {
            for (const c of v.chapters || []) {
                if (!c || c.id == null) continue;
                const title = app.utils.cleanText(c.chapterTitle || '');
                chapters.push({
                    url: `${BASE}/novel/${id}/chapter/${c.id}`,
                    name: `الفصل ${c.chapterNumber}` + (title ? ` - ${title}` : ''),
                    chapterNumber: Number(c.chapterNumber),
                    dateUpload: relativeDate(c.publishDate),
                });
            }
        }
        chapters.sort(function (a, b) {
            return a.chapterNumber - b.chapterNumber;
        });
        const st = String(work.status || '');
        return {
            title: app.utils.cleanText(work.titleAr || work.title || '') || `رواية ${id}`,
            author: app.utils.cleanText(work.author || '') || null,
            artist: null,
            description: String(work.description || '').replace(/\r\n?/g, '\n').trim() || null,
            coverUrl: work.image || null,
            status: st.indexOf('مكتمل') !== -1 ? 'completed' : st.indexOf('مستمر') !== -1 ? 'ongoing' : 'unknown',
            genres: (work.genres || [])
                .map(function (g) {
                    return app.utils.cleanText(String(g));
                })
                .filter(Boolean),
            chapters: chapters,
        };
    },

    async getChapter(chapterUrl) {
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
            const html = await app.request(chapterUrl);
            const raw = longestTRecord(flightPayload(html));
            if (!raw) continue;
            const font = html.match(/protected-font-(\d+)/);
            const text = decipher(raw, font ? parseInt(font[1], 10) : 0);
            if (text == null) continue;
            const paragraphs = toParagraphs(text);
            if (paragraphs.length === 0) continue;
            return {
                html: paragraphs
                    .map(function (p) {
                        return '<p>' + escapeHtml(p) + '</p>';
                    })
                    .join(''),
                paragraphs: paragraphs,
            };
        }
        throw new Error('mknov: could not read this chapter (the site served text in a cipher this plugin does not know).');
    },

    // ── internals ──────────────────────────────────────────────────────

    async _all() {
        if (this._list && Date.now() - this._listAt < LIST_TTL_MS) return this._list;
        const works = await this._json(`${BASE}/api/works?offset=0&limit=5000`);
        this._list = Array.isArray(works) ? works : [];
        this._listAt = Date.now();
        return this._list;
    },

    // The novel's page carries its work object; the whole list is the
    // fallback if the page ever stops doing so.
    async _work(id) {
        try {
            const payload = flightPayload(await app.request(`${BASE}/novel/${id}`));
            const at = payload.indexOf('"donghua":{');
            if (at !== -1) {
                const w = jsonObjectAt(payload, at + '"donghua":'.length);
                if (w && String(w.id) === String(id)) return w;
            }
        } catch (e) {
            // fall through to the list
        }
        const list = await this._all();
        for (const w of list) if (String(w.id) === String(id)) return w;
        return null;
    },

    _workId(url) {
        const m = String(url).match(/\/novel\/(\d+)/);
        if (!m) throw new Error('mknov: unrecognised URL');
        return m[1];
    },

    async _json(url) {
        const body = await app.request(url, { headers: { Accept: 'application/json' } });
        try {
            return JSON.parse(body);
        } catch (e) {
            throw new Error('mknov: expected JSON but got something else (site may be down).');
        }
    },
};

function card(w) {
    return {
        url: `${BASE}/novel/${w.id}`,
        title: app.utils.cleanText(w.titleAr || w.title || '') || `رواية ${w.id}`,
        coverUrl: w.image || null,
    };
}

function sorted(list, sort) {
    const by = {
        views: function (w) {
            return Number(w.totalViews) || 0;
        },
        newest: function (w) {
            return Number(w.id) || 0;
        },
        chapters: function (w) {
            return Number(w.totalChapters) || 0;
        },
    }[sort];
    if (!by) return list;
    return list.slice().sort(function (a, b) {
        return by(b) - by(a);
    });
}

function pageOf(list, page) {
    return list.slice((page - 1) * PAGE, page * PAGE).map(card);
}

// The page's RSC payload: every `self.__next_f.push([1, "…"])` string,
// unescaped and joined.
function flightPayload(html) {
    const chunks = [];
    const re = /self\.__next_f\.push\(\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]/g;
    let m;
    while ((m = re.exec(html))) {
        try {
            chunks.push(JSON.parse(m[1]));
        } catch (e) {
            // an unparseable chunk carries nothing we need
        }
    }
    return chunks.join('');
}

// The longest `<ref>:T<hex>,<text>` record. <hex> counts UTF-8 bytes, so
// the text is walked byte by byte (a surrogate pair is one 4-byte
// character); scanning resumes after it, never inside it.
function longestTRecord(payload) {
    const re = /([0-9a-f]+):T([0-9a-f]+),/g;
    let best = '';
    let m;
    while ((m = re.exec(payload))) {
        const want = parseInt(m[2], 16);
        let i = re.lastIndex;
        let used = 0;
        while (i < payload.length && used < want) {
            const c = payload.charCodeAt(i);
            if (c < 0x80) used += 1;
            else if (c < 0x800) used += 2;
            else if (c >= 0xd800 && c <= 0xdbff) {
                used += 4;
                i++;
            } else used += 3;
            i++;
        }
        const text = payload.substring(re.lastIndex, i);
        if (text.length > best.length) best = text;
        re.lastIndex = i;
    }
    return best;
}

// Characters the protected fonts draw as nothing: CJK, kana, hangul,
// and zero-width / bidi controls.
const NOISE = /[぀-ヿㇰ-ㇿ㈀-䶿一-鿿가-힯豈-﫿​-‏‪-‮⁠-⁣؜﻿]/g;

const tables = {};

function table(n) {
    if (!tables[n]) {
        const t = {};
        const to = CIPHERS[n];
        for (let i = 0; i < CIPHER_KEYS.length; i++) t[CIPHER_KEYS[i]] = to[i];
        tables[n] = t;
    }
    return tables[n];
}

const CIPHER_RE = new RegExp('[' + CIPHER_KEYS + ']', 'g');

// One native replace rather than building a 40 000-character chapter up
// one character at a time.
function apply(text, t) {
    return text.replace(CIPHER_RE, function (ch) {
        return t[ch];
    });
}

// Decode with the page's own cipher when it reads; otherwise with
// whichever known cipher (or none) reads best on a sample. null when
// nothing reads — the caller fetches the page again.
function decipher(raw, font) {
    const text = raw.replace(NOISE, '');
    if (CIPHERS[font]) {
        const out = apply(text, table(font));
        if (reads(out)) return out;
    }
    const sample = text.substring(0, 6000);
    let best = null;
    let bestScore = 0;
    const keys = Object.keys(CIPHERS).concat(['plain']);
    for (const k of keys) {
        const s = score(k === 'plain' ? sample : apply(sample, table(k)));
        if (s > bestScore) {
            bestScore = s;
            best = k;
        }
    }
    if (best == null || bestScore < MIN_SCORE) return null;
    return best === 'plain' ? text : apply(text, table(best));
}

// How often the commonest Arabic words occur. Real prose runs ~0.09–0.13;
// enciphered text ~0.001.
const COMMON = { في: 1, من: 1, على: 1, أن: 1, إلى: 1, لا: 1, ما: 1, هذا: 1, كان: 1, قال: 1 };
const MIN_SCORE = 0.03;

function score(text) {
    const words = text.match(/[ء-ي]+/g) || [];
    if (words.length === 0) return 0;
    let hits = 0;
    for (const w of words) if (COMMON[w]) hits++;
    return hits / words.length;
}

// Too short to judge is taken on trust.
function reads(text) {
    const words = text.match(/[ء-ي]+/g) || [];
    return words.length < 150 || score(text) >= MIN_SCORE;
}

function toParagraphs(text) {
    return text
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(function (l) {
            return l.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\s+/g, ' ').trim();
        })
        .filter(function (l) {
            // Navigation copied in with the text on some chapters.
            return l && !/^(prev|next) chapter$/i.test(l);
        });
}

// "منذ 18 ساعة", "منذ يوم", "منذ يومين", "منذ 3 أشهر" → an approximate ISO
// date. The API gives nothing finer.
function relativeDate(s) {
    s = String(s || '').trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return app.utils.parseDate(s);
    const m = s.match(/منذ\s+(?:(\d+)\s+)?([ء-ي]+)/);
    if (!m) return null;
    const word = m[2];
    const units = [
        [/^(ثاني|ثوان)/, 1000],
        [/^(دقيق|دقائق)/, 60 * 1000],
        [/^ساع/, 3600 * 1000],
        [/^(يوم|أيام)/, 86400 * 1000],
        [/^(أسبوع|أسابيع)/, 7 * 86400 * 1000],
        [/^(شهر|أشهر|شهور)/, 30 * 86400 * 1000],
        [/^(سن|عام|أعوام)/, 365 * 86400 * 1000],
    ];
    let ms = 0;
    for (const u of units) {
        if (u[0].test(word)) {
            ms = u[1];
            break;
        }
    }
    if (!ms) return null;
    // No number: "منذ يوم" is one, the dual ("يومين", "ساعتين") two.
    const n = m[1] ? parseInt(m[1], 10) : /ين$/.test(word) ? 2 : 1;
    return new Date(Date.now() - n * ms).toISOString();
}

// The JSON object starting at `start` (a "{"), read with string-aware
// brace matching.
function jsonObjectAt(s, start) {
    if (s[start] !== '{') return null;
    let depth = 0;
    let inStr = false;
    for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
            if (ch === '\\') i++;
            else if (ch === '"') inStr = false;
        } else if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) {
            try {
                return JSON.parse(s.substring(start, i + 1));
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
