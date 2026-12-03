import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let playwright;
try {
    playwright = require('playwright');
} catch {
    playwright = require('/opt/homebrew/lib/node_modules/playwright');
}
const { chromium } = playwright;

const ROOT_DIR = process.cwd();
const CHROMIUM_EXECUTABLE = '/Users/karimamirov/Library/Caches/ms-playwright/chromium-1097/chrome-mac/Chromium.app/Contents/MacOS/Chromium';

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2'
};

function startStaticServer(rootDir) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const urlObj = new URL(req.url, 'http://127.0.0.1');
            let relPath = decodeURIComponent(urlObj.pathname);
            if (relPath.endsWith('/')) relPath += 'index.html';
            const filePath = path.resolve(rootDir, '.' + relPath);
            if (!filePath.startsWith(path.resolve(rootDir))) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }
            fs.readFile(filePath, (err, content) => {
                if (err) {
                    res.writeHead(404);
                    res.end('Not found');
                    return;
                }
                const ext = path.extname(filePath).toLowerCase();
                res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
                res.end(content);
            });
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
        });
    });
}

async function setupContext(browser, viewport, options = {}) {
    const { ratesStatus = 200, ratesPayload = { success: true, usdt_thb: 33.5, rub_usdt: 98.5 } } = options;
    const context = await browser.newContext({ viewport });

    const capiRequests = [];
    const tgNavigations = [];
    const nodeFbqCalls = [];

    await context.exposeFunction('__recordFbqCall', (args) => {
        nodeFbqCalls.push(args);
    });

    await context.addInitScript(() => {
        const ymCalls = [];
        function ymStub(...args) {
            ymCalls.push(args);
            ymStub.a.push(args);
        }
        ymStub.a = [];
        ymStub.l = Date.now();
        window.ym = ymStub;
        window.__ymCalls = ymCalls;

        const fbqCalls = [];
        function fbqStub(...args) {
            fbqCalls.push(args);
            fbqStub.queue.push(args);
            if (typeof window.__recordFbqCall === 'function') {
                try { window.__recordFbqCall(args); } catch {}
            }
        }
        fbqStub.queue = [];
        fbqStub.loaded = true;
        fbqStub.version = '2.0';
        window.fbq = fbqStub;
        window.__fbqCalls = fbqCalls;

        window.__waOpens = [];
        window.open = (url, target) => {
            window.__waOpens.push({ url, target });
            return null;
        };
    });

    await context.route('**/*', async (route) => {
        const req = route.request();
        const url = req.url();

        if (url.startsWith('https://grusha.up.railway.app/api/rates')) {
            if (ratesStatus !== 200) {
                return route.fulfill({
                    status: ratesStatus,
                    contentType: 'application/json',
                    body: JSON.stringify({ success: false })
                });
            }
            return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(ratesPayload)
            });
        }

        if (url.startsWith('https://api.exgreen.pro/api/capi/lead')) {
            let parsed = null;
            try {
                parsed = JSON.parse(req.postData() || '{}');
            } catch {
                parsed = req.postData();
            }
            capiRequests.push(parsed);
            return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ ok: true })
            });
        }

        if (url.startsWith('https://telegram.me/') || url.startsWith('https://t.me/')) {
            tgNavigations.push(url);
            return route.fulfill({
                status: 200,
                contentType: 'text/html',
                body: '<html><body>TG Redirect Intercepted</body></html>'
            });
        }

        if (
            url.includes('googletagmanager.com') ||
            url.includes('mc.yandex.ru') ||
            url.includes('connect.facebook.net') ||
            url.includes('facebook.com/tr') ||
            url.includes('fonts.googleapis.com') ||
            url.includes('fonts.gstatic.com')
        ) {
            if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
                return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
            }
            return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
        }

        if (url.includes('unpkg.com/lucide')) {
            return route.fulfill({
                status: 200,
                contentType: 'application/javascript',
                body: `window.lucide = window.lucide || {
                    createIcons: function(opts) {
                        const list = (opts && opts.nodes) ? Array.from(opts.nodes) : Array.from(document.querySelectorAll('[data-lucide]'));
                        list.forEach(function(el) {
                            if (!el || !el.parentNode) return;
                            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                            if (el.id) svg.id = el.id;
                            if (el.getAttribute('class')) svg.setAttribute('class', el.getAttribute('class'));
                            if (el.getAttribute('data-lucide')) svg.setAttribute('data-lucide', el.getAttribute('data-lucide'));
                            svg.setAttribute('width', '24');
                            svg.setAttribute('height', '24');
                            el.parentNode.replaceChild(svg, el);
                        });
                    }
                };`
            });
        }

        return route.continue();
    });

    const attachErrorCollectors = (page) => {
        const errors = [];
        page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
        page.on('console', (msg) => {
            if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
        });
        return errors;
    };

    return { context, capiRequests, tgNavigations, nodeFbqCalls, attachErrorCollectors };
}

async function verifyAttribution(browser, baseUrl, locale) {
    const isEn = locale === 'en';
    const pagePath = isEn ? '/en/index.html' : '/index.html';
    const expectedTgBase = isEn ? 'https://t.me/Grushath_bot?start=' : 'https://telegram.me/Grushath_bot?start=';
    const expectedPixelId = isEn ? '3756043801200633' : '2902017850161457';

    // 1. Full attribution with fbclid + utms + ref (TG)
    {
        const { context, capiRequests, tgNavigations, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?utm_source=test_src&utm_medium=cpc&utm_content=creo1&ref=agent77&fbclid=IwAR_test123`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        const storage = await page.evaluate(() => ({
            utms: JSON.parse(localStorage.getItem('grusha_utms') || '{}'),
            ref: localStorage.getItem('grusha_ref'),
            fbclid: localStorage.getItem('grusha_fbclid'),
            fbclidTs: localStorage.getItem('grusha_fbclid_ts'),
            cookie: document.cookie
        }));

        assert.equal(storage.utms.utm_source, 'test_src', `${locale}: utm_source stored`);
        assert.equal(storage.utms.utm_medium, 'cpc', `${locale}: utm_medium stored`);
        assert.equal(storage.utms.utm_content, 'creo1', `${locale}: utm_content stored`);
        assert.equal(storage.ref, 'agent77', `${locale}: ref stored`);
        assert.equal(storage.fbclid, 'IwAR_test123', `${locale}: fbclid stored`);
        assert.ok(storage.fbclidTs && Number.isFinite(Number(storage.fbclidTs)) && Number(storage.fbclidTs) > 0, `${locale}: grusha_fbclid_ts stored`);
        assert.match(storage.cookie, /_fbc=fb\.1\.\d+\.IwAR_test123/, `${locale}: _fbc cookie set`);

        if (isEn) {
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('button[onclick*="contact(\'tg\', \'hero\')"]')
            ]);
        } else {
            await page.click('button[onclick*="openContactDialog(\'hero\'"]');
            await page.waitForSelector('#homeContactDialog[open]');
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('#homeContactDialog [data-contact-channel="tg"]')
            ]);
        }

        assert.equal(tgNavigations.length, 1, `${locale}: TG navigation occurred`);
        assert.equal(tgNavigations[0], `${expectedTgBase}creo1__IwAR_test123`, `${locale}: TG start param uses creo__fbclid`);

        assert.equal(capiRequests.length, 1, `${locale}: CAPI lead posted for TG`);
        assert.equal(capiRequests[0].content_name, 'creo1', `${locale}: CAPI content_name`);
        assert.match(capiRequests[0].fbc, /IwAR_test123/, `${locale}: CAPI fbc contains fbclid`);
        assert.equal(errors.length, 0, `${locale} TG attribution errors: ${errors.join('; ')}`);

        await context.close();
    }

    // 2. Full attribution with fbclid (WA + fbq Lead check)
    {
        const { context, capiRequests, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?utm_source=test_src&utm_medium=cpc&utm_content=creo1&ref=agent77&fbclid=IwAR_test123`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        if (isEn) {
            await page.click('button[onclick*="contact(\'wa\', \'hero\')"]');
        } else {
            await page.click('button[onclick*="openContactDialog(\'hero\'"]');
            await page.waitForSelector('#homeContactDialog[open]');
            await page.click('#homeContactDialog [data-contact-channel="wa"]');
        }

        await page.waitForTimeout(100);
        const { waOpens, fbqCalls } = await page.evaluate(() => ({
            waOpens: window.__waOpens,
            fbqCalls: window.__fbqCalls
        }));

        assert.equal(waOpens.length, 1, `${locale}: WA window.open called`);
        assert.ok(waOpens[0].url.startsWith('https://wa.me/66618187132?text='), `${locale}: WA URL valid`);

        const leadCall = fbqCalls.find(c => c[0] === 'trackSingle' && c[2] === 'Lead');
        assert.ok(leadCall, `${locale}: fbq trackSingle Lead fired`);
        assert.equal(leadCall[1], expectedPixelId, `${locale}: fbq pixel ID matches`);
        assert.equal(leadCall[3].content_name, 'creo1_wa', `${locale}: fbq Lead content_name`);
        assert.match(leadCall[3].fbc, /IwAR_test123/, `${locale}: fbq Lead fbc`);

        assert.equal(capiRequests.length, 1, `${locale}: CAPI lead posted for WA`);
        assert.equal(capiRequests[0].content_name, 'creo1_wa', `${locale}: CAPI WA content_name`);
        assert.match(capiRequests[0].fbc, /IwAR_test123/, `${locale}: CAPI WA fbc`);
        assert.equal(errors.length, 0, `${locale} WA attribution errors: ${errors.join('; ')}`);

        await context.close();
    }

    // 3. Priority without fbclid: ref=agent77 -> ref__agent77...
    {
        const { context, tgNavigations, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?utm_source=test_src&ref=agent77`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        if (isEn) {
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('button[onclick*="contact(\'tg\', \'hero\')"]')
            ]);
        } else {
            await page.click('button[onclick*="openContactDialog(\'hero\'"]');
            await page.waitForSelector('#homeContactDialog[open]');
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('#homeContactDialog [data-contact-channel="tg"]')
            ]);
        }

        assert.equal(tgNavigations[0], `${expectedTgBase}ref__agent77_hero`, `${locale}: ref priority start param`);
        assert.equal(errors.length, 0, `${locale} ref attribution errors: ${errors.join('; ')}`);
        await context.close();
    }

    // 4. Priority without fbclid or ref: utm_source=test_src -> utm_source__testsrc...
    {
        const { context, tgNavigations, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?utm_source=test_src`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        if (isEn) {
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('button[onclick*="contact(\'tg\', \'hero\')"]')
            ]);
        } else {
            await page.click('button[onclick*="openContactDialog(\'hero\'"]');
            await page.waitForSelector('#homeContactDialog[open]');
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('#homeContactDialog [data-contact-channel="tg"]')
            ]);
        }

        assert.equal(tgNavigations[0], `${expectedTgBase}utm_source__testsrc_hero`, `${locale}: utm_source priority start param`);
        assert.equal(errors.length, 0, `${locale} utm attribution errors: ${errors.join('; ')}`);
        await context.close();
    }

    // 5. Empty/invalid ?fbclid=@@@ does not overwrite existing grusha_fbclid / grusha_fbclid_ts
    {
        const { context, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?fbclid=Valid_Fb_123`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');
        const initial = await page.evaluate(() => ({
            fbclid: localStorage.getItem('grusha_fbclid'),
            ts: localStorage.getItem('grusha_fbclid_ts')
        }));
        assert.equal(initial.fbclid, 'Valid_Fb_123', `${locale}: valid fbclid stored`);
        assert.ok(initial.ts, `${locale}: valid fbclid_ts stored`);

        await page.goto(`${baseUrl}${pagePath}?fbclid=@@@`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');
        const afterInvalid = await page.evaluate(() => ({
            fbclid: localStorage.getItem('grusha_fbclid'),
            ts: localStorage.getItem('grusha_fbclid_ts')
        }));
        assert.equal(afterInvalid.fbclid, 'Valid_Fb_123', `${locale}: invalid fbclid=@@@ did not overwrite grusha_fbclid`);
        assert.equal(afterInvalid.ts, initial.ts, `${locale}: invalid fbclid=@@@ did not overwrite grusha_fbclid_ts`);
        assert.equal(errors.length, 0, `${locale} invalid fbclid errors: ${errors.join('; ')}`);
        await context.close();
    }

    // 6a. Expired grusha_fbclid_ts (> 90 days ago) clears localStorage + _fbc cookie and omits fbclid from TG start, fbq Lead, and CAPI fbc
    {
        const { context, capiRequests, tgNavigations, nodeFbqCalls, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?utm_source=test_src&utm_content=creo1&fbclid=Old_Fb_123`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        const beforeExpiry = await page.evaluate(() => {
            const hasFbc = /(^|;)\s*_fbc=/.test(document.cookie);
            const expiredTs = Date.now() - (91 * 86400 * 1000);
            localStorage.setItem('grusha_fbclid_ts', String(expiredTs));
            return { hasFbc, fbclid: localStorage.getItem('grusha_fbclid') };
        });
        assert.equal(beforeExpiry.hasFbc, true, `${locale}: _fbc cookie set on initial Old_Fb_123 visit`);
        assert.equal(beforeExpiry.fbclid, 'Old_Fb_123', `${locale}: grusha_fbclid initially set`);

        if (isEn) {
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('button[onclick*="contact(\'tg\', \'hero\')"]')
            ]);
        } else {
            await page.click('button[onclick*="openContactDialog(\'hero\'"]');
            await page.waitForSelector('#homeContactDialog[open]');
            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
                page.click('#homeContactDialog [data-contact-channel="tg"]')
            ]);
        }

        assert.equal(tgNavigations.length, 1, `${locale}: TG navigation occurred after expired fbclid`);
        assert.equal(tgNavigations[0], `${expectedTgBase}utm_source__testsrc_hero`, `${locale}: TG start omits expired fbclid`);
        assert.equal(capiRequests.length, 1, `${locale}: CAPI lead posted`);
        assert.equal(capiRequests[0].fbc, '', `${locale}: CAPI fbc is empty when fbclid expired`);

        const leadCall = nodeFbqCalls.find(c => c[0] === 'trackSingle' && c[2] === 'Lead');
        assert.ok(leadCall, `${locale}: fbq Lead fired on expired fbclid contact`);
        assert.equal(leadCall[3].fbc, '', `${locale}: fbq Lead fbc is empty when fbclid expired`);

        // Navigate back to same origin to verify localStorage & _fbc cookie were cleared
        await page.goto(`${baseUrl}${pagePath}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');
        const afterExpiry = await page.evaluate(() => ({
            fbclid: localStorage.getItem('grusha_fbclid'),
            ts: localStorage.getItem('grusha_fbclid_ts'),
            hasFbc: /(^|;)\s*_fbc=/.test(document.cookie)
        }));
        assert.equal(afterExpiry.fbclid, null, `${locale}: expired grusha_fbclid removed`);
        assert.equal(afterExpiry.ts, null, `${locale}: expired grusha_fbclid_ts removed`);
        assert.equal(afterExpiry.hasFbc, false, `${locale}: _fbc cookie cleared when grusha_fbclid_ts expired`);
        assert.equal(errors.length, 0, `${locale} expired fbclid 6a errors: ${errors.join('; ')}`);
        await context.close();
    }

    // 6b. Expired _fbc cookie (fb.1.<91d ago>.ExpiredCookieFb) with no localStorage fbclid clears cookie and sends empty fbc
    {
        const { context, capiRequests, nodeFbqCalls, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}?utm_source=test_src&utm_content=creo1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        await page.evaluate(() => {
            localStorage.removeItem('grusha_fbclid');
            localStorage.removeItem('grusha_fbclid_ts');
            const expiredMs = Date.now() - (91 * 86400 * 1000);
            document.cookie = '_fbc=fb.1.' + expiredMs + '.ExpiredCookieFb; max-age=7776000; path=/; SameSite=Lax';
        });

        if (isEn) {
            await page.click('button[onclick*="contact(\'wa\', \'hero\')"]');
        } else {
            await page.click('button[onclick*="openContactDialog(\'hero\'"]');
            await page.waitForSelector('#homeContactDialog[open]');
            await page.click('#homeContactDialog [data-contact-channel="wa"]');
        }

        await page.waitForTimeout(100);
        const cookieCleared = await page.evaluate(() => !/(^|;)\s*_fbc=/.test(document.cookie));
        assert.equal(cookieCleared, true, `${locale}: expired _fbc cookie cleared`);

        const leadCall = nodeFbqCalls.find(c => c[0] === 'trackSingle' && c[2] === 'Lead');
        assert.ok(leadCall, `${locale}: fbq Lead fired on expired _fbc cookie`);
        assert.equal(leadCall[3].fbc, '', `${locale}: fbq Lead fbc is empty for expired _fbc cookie`);
        assert.equal(capiRequests.length, 1, `${locale}: CAPI lead posted on expired _fbc cookie`);
        assert.equal(capiRequests[0].fbc, '', `${locale}: CAPI fbc is empty for expired _fbc cookie`);
        assert.equal(errors.length, 0, `${locale} expired _fbc cookie 6b errors: ${errors.join('; ')}`);
        await context.close();
    }
}

async function verifyCalculatorAndUi(browser, baseUrl, locale) {
    const isEn = locale === 'en';
    const pagePath = isEn ? '/en/index.html' : '/index.html';

    // Desktop 1280x800: Calculator, Quiz, ToggleTask, CaseModal, SwitchMethod
    {
        const { context, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
            const recv = document.getElementById('receive-input');
            const badge = document.getElementById('course-badge');
            return recv && recv.value !== '' && badge && !badge.classList.contains('skeleton');
        });

        const initialBadge = await page.textContent('#course-badge');
        const initialRecv = await page.inputValue('#receive-input');
        assert.match(initialBadge, /^1 THB = \d+\.\d{2} RUB$/, `${locale}: initial badge formatted`);
        assert.ok(initialRecv.length > 0, `${locale}: initial receive populated`);

        // Change #send-input to 500000
        await page.fill('#send-input', '500000');
        await page.waitForTimeout(650);
        const recv500k = await page.inputValue('#receive-input');
        assert.notEqual(recv500k, initialRecv, `${locale}: receive updated for 500000`);
        assert.ok(parseFloat(recv500k.replace(/\s/g, '')) > 100000, `${locale}: 500k RUB -> >100k THB`);

        // Switch currency to USDT via dropdown
        await page.click('#from-pill');
        await page.click('#from-dropdown [data-code="USDT"]');
        await page.waitForTimeout(100);
        assert.equal(await page.textContent('#send-code'), 'USDT', `${locale}: send-code updated to USDT`);
        assert.match(await page.textContent('#course-badge'), /^1 USDT = \d+\.\d{2} THB$/, `${locale}: USDT badge`);
        assert.match(await page.getAttribute('#send-flag', 'src'), /usdt\.webp$/, `${locale}: USDT flag updated`);

        // Reverse input in #receive-input
        await page.fill('#receive-input', '10000');
        await page.waitForTimeout(650);
        const sendFromReverse = await page.inputValue('#send-input');
        const reverseNum = parseFloat(sendFromReverse.replace(/\s/g, ''));
        assert.ok(reverseNum > 200 && reverseNum < 500, `${locale}: reverse USDT calculation plausible (${sendFromReverse})`);

        // Quiz flow: steps 1 -> 2 -> 3 -> 4 -> summary
        await page.click('#step-1 button[onclick*="setQuizData(\'goal\'"]');
        await page.click('#step-2 button[onclick*="setQuizData(\'source\'"]');
        await page.click('#step-3 button[onclick*="setQuizData(\'delivery\'"]');
        await page.click('#step-4 button[onclick*="selectAmount("]');

        const quizState = await page.evaluate(() => ({
            progress: document.getElementById('quiz-progress').style.width,
            summaryVisible: !document.getElementById('step-summary').classList.contains('hidden'),
            goal: document.getElementById('sum-goal').innerText,
            source: document.getElementById('sum-source').innerText,
            delivery: document.getElementById('sum-delivery').innerText,
            amount: document.getElementById('sum-amount').innerText,
            ymGoals: window.__ymCalls.filter(c => c[1] === 'reachGoal').map(c => c[2])
        }));

        assert.equal(quizState.progress, '100%', `${locale}: quiz progress 100%`);
        assert.equal(quizState.summaryVisible, true, `${locale}: summary visible`);
        if (isEn) {
            assert.equal(quizState.goal, 'Property payment', `${locale}: EN quiz goal`);
            assert.equal(quizState.source, 'RUB transfer (SBP)', `${locale}: EN quiz source`);
            assert.equal(quizState.delivery, 'Cash via ATM with a QR-code', `${locale}: EN quiz delivery`);
            assert.equal(quizState.amount, 'Up to 175,000 THB', `${locale}: EN quiz amount`);
        } else {
            assert.equal(quizState.goal, 'Оплата недвижимости', `${locale}: RU quiz goal`);
            assert.equal(quizState.source, 'Перевод RUB (СБП)', `${locale}: RU quiz source`);
            assert.equal(quizState.delivery, 'Наличные через банкомат по QR-коду', `${locale}: RU quiz delivery`);
            assert.equal(quizState.amount, 'До 175 000 бат', `${locale}: RU quiz amount`);
        }
        assert.ok(quizState.ymGoals.includes('quiz_start'), `${locale}: quiz_start goal fired`);
        assert.ok(quizState.ymGoals.includes('quiz_complete'), `${locale}: quiz_complete goal fired`);
        assert.ok(quizState.ymGoals.includes('quiz_reached_summary'), `${locale}: quiz_reached_summary goal fired`);

        // toggleTask(2)
        const wasCollapsed = await page.evaluate(() => document.getElementById('task-2').classList.contains('collapsed'));
        assert.equal(wasCollapsed, true, `${locale}: task-2 starts collapsed`);
        await page.click('#task-2 .task-header');
        const afterToggle = await page.evaluate(() => document.getElementById('task-2').classList.contains('collapsed'));
        assert.equal(afterToggle, false, `${locale}: task-2 expanded after click`);

        // openCaseModal(1) & closeCaseModal()
        await page.click('button[onclick*="openCaseModal(1)"]');
        const modalInfo = await page.evaluate(() => ({
            shown: document.getElementById('case-modal').classList.contains('show'),
            bodyHtml: document.getElementById('modal-body').innerHTML
        }));
        assert.equal(modalInfo.shown, true, `${locale}: case modal shown`);
        assert.ok(modalInfo.bodyHtml.includes('bg-red-50') && modalInfo.bodyHtml.includes('bg-blue-50') && modalInfo.bodyHtml.includes('bg-green-50'), `${locale}: case modal has exact Tailwind tone blocks`);
        assert.ok(modalInfo.bodyHtml.includes(isEn ? 'Paying for property under restrictions' : 'Оплата недвижимости наличными рублями'), `${locale}: case modal localized title`);
        await page.click('#case-modal .modal-close');
        assert.equal(await page.evaluate(() => document.getElementById('case-modal').classList.contains('show')), false, `${locale}: case modal closed`);

        // switchMethod
        await page.click('#toggle-receive');
        const methodState = await page.evaluate(() => ({
            sendActive: document.getElementById('toggle-send').classList.contains('active'),
            receiveActive: document.getElementById('toggle-receive').classList.contains('active'),
            sendHidden: document.getElementById('grid-send').classList.contains('hidden'),
            receiveHidden: document.getElementById('grid-receive').classList.contains('hidden')
        }));
        assert.equal(methodState.sendActive, false, `${locale}: send tab inactive`);
        assert.equal(methodState.receiveActive, true, `${locale}: receive tab active`);
        assert.equal(methodState.sendHidden, true, `${locale}: send grid hidden`);
        assert.equal(methodState.receiveHidden, false, `${locale}: receive grid visible`);

        if (!isEn) {
            // Consent Mode v2 & grushaAnalyticsLayer
            const analyticsState = await page.evaluate(() => {
                const hasConsentDefault = Array.isArray(window.dataLayer) && window.dataLayer.some(
                    item => item && item[0] === 'consent' && item[1] === 'default'
                );
                return {
                    hasConsentDefault,
                    isLayerArray: Array.isArray(window.grushaAnalyticsLayer),
                    layerLength: Array.isArray(window.grushaAnalyticsLayer) ? window.grushaAnalyticsLayer.length : 0
                };
            });
            assert.equal(analyticsState.hasConsentDefault, true, 'ru: dataLayer has consent default');
            assert.equal(analyticsState.isLayerArray, true, 'ru: grushaAnalyticsLayer is array');
            assert.ok(analyticsState.layerLength >= 3, `ru: grushaAnalyticsLayer length >= 3 (got ${analyticsState.layerLength})`);

            // openContactDialog('calc') + close
            await page.evaluate(() => window.openContactDialog('calc'));
            await page.waitForSelector('#homeContactDialog[open]');
            const dialogInfo = await page.evaluate(() => ({
                open: document.getElementById('homeContactDialog').open,
                sendAmount: document.getElementById('homeSendAmount').textContent.trim(),
                receiveAmount: document.getElementById('homeReceiveAmount').textContent.trim()
            }));
            assert.equal(dialogInfo.open, true, 'ru: homeContactDialog opens for calc');
            assert.ok(dialogInfo.sendAmount.length > 0, 'ru: homeSendAmount populated');
            assert.ok(dialogInfo.receiveAmount.length > 0, 'ru: homeReceiveAmount populated');
            await page.click('#homeContactDialog [data-contact-close]');
            assert.equal(await page.evaluate(() => document.getElementById('homeContactDialog').open), false, 'ru: homeContactDialog closes');

            // #faq-search filtering + clearing
            const totalFaq = await page.locator('#faq-categories .faq-item').count();
            assert.ok(totalFaq > 1, 'ru: FAQ items present');
            await page.fill('#faq-search', 'USDT');
            const filteredFaq = await page.locator('#faq-categories .faq-item:not(.hidden)').count();
            assert.ok(filteredFaq > 0 && filteredFaq < totalFaq, `ru: FAQ filtered count (${filteredFaq}) < total (${totalFaq})`);
            await page.fill('#faq-search', '');
            const restoredFaq = await page.locator('#faq-categories .faq-item:not(.hidden)').count();
            assert.equal(restoredFaq, totalFaq, 'ru: FAQ restored when search cleared');

            // scrollToCalc('USDT')
            await page.evaluate(() => window.scrollToCalc('USDT'));
            const scrollCalcState = await page.evaluate(() => ({
                sendCode: document.getElementById('send-code').innerText,
                ymGoals: window.__ymCalls.filter(c => c[1] === 'reachGoal').map(c => c[2])
            }));
            assert.equal(scrollCalcState.sendCode, 'USDT', 'ru: scrollToCalc switches send-code to USDT');
            assert.ok(scrollCalcState.ymGoals.includes('click_header_rate_usdt'), 'ru: scrollToCalc fires click_header_rate_usdt');
        }

        assert.equal(errors.length, 0, `${locale} desktop UI errors: ${errors.join('; ')}`);
        await context.close();
    }

    // API failure fallback check
    {
        const { context, attachErrorCollectors } = await setupContext(browser, { width: 1280, height: 800 }, { ratesStatus: 500 });
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
            const badge = document.getElementById('course-badge');
            return badge && !badge.classList.contains('skeleton');
        });

        const fallback = await page.evaluate(() => ({
            badgeText: document.getElementById('course-badge').textContent,
            placeholder: document.getElementById('receive-input').placeholder,
            calcSkeletonCount: document.querySelectorAll('#calculator .skeleton').length,
            headerRubSkeleton: document.getElementById('header-rate-rub')?.classList.contains('skeleton') || false,
            headerUsdtSkeleton: document.getElementById('header-rate-usdt')?.classList.contains('skeleton') || false
        }));

        assert.equal(fallback.badgeText, isEn ? 'Rate confirmed by manager' : 'Курс уточнит менеджер', `${locale}: fallback badge text`);
        assert.equal(fallback.placeholder, isEn ? 'Confirmed by manager' : 'Уточнит менеджер', `${locale}: fallback placeholder`);
        assert.equal(fallback.calcSkeletonCount, 0, `${locale}: calculator skeletons cleared`);
        assert.equal(fallback.headerRubSkeleton, false, `${locale}: header-rate-rub skeleton cleared`);
        assert.equal(fallback.headerUsdtSkeleton, false, `${locale}: header-rate-usdt skeleton cleared`);
        const unexpectedErrors = errors.filter(e => !e.includes('status of 500'));
        assert.equal(unexpectedErrors.length, 0, `${locale} fallback errors: ${unexpectedErrors.join('; ')}`);

        await context.close();
    }

    // Mobile overflow checks (375x812 and 320x568)
    for (const vp of [{ width: 375, height: 812 }, { width: 320, height: 568 }]) {
        const { context, attachErrorCollectors } = await setupContext(browser, vp);
        const page = await context.newPage();
        const errors = attachErrorCollectors(page);

        await page.goto(`${baseUrl}${pagePath}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('receive-input')?.value !== '');

        const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth
        }));
        assert.ok(overflow.scrollWidth <= overflow.innerWidth, `${locale} mobile ${vp.width}x${vp.height} overflow: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`);
        assert.equal(errors.length, 0, `${locale} mobile ${vp.width}x${vp.height} errors: ${errors.join('; ')}`);

        await context.close();
    }
}

async function main() {
    const { server, baseUrl } = await startStaticServer(ROOT_DIR);
    async function launchHeadlessBrowser() {
        const defaultExec = chromium.executablePath();
        if (defaultExec && fs.existsSync(defaultExec)) {
            return chromium.launch({ headless: true });
        }
        try {
            return await chromium.launch({ headless: true, channel: 'chrome' });
        } catch {
            if (fs.existsSync(CHROMIUM_EXECUTABLE)) {
                return chromium.launch({ headless: true, executablePath: CHROMIUM_EXECUTABLE });
            }
            return chromium.launch({ headless: true });
        }
    }

    const browser = await launchHeadlessBrowser();
    try {
        for (const locale of ['ru', 'en']) {
            await verifyAttribution(browser, baseUrl, locale);
            await verifyCalculatorAndUi(browser, baseUrl, locale);
            console.log(`PASS [${locale}] attribution, calculator, quiz, UI, fallback, mobile overflow`);
        }
        console.log('ALL VERIFICATION CHECKS PASSED');
    } finally {
        await browser.close();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('VERIFICATION FAILED:', err);
    process.exit(1);
});
