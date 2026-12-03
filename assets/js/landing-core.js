(function () {
    const cfg = window.GRUSHA_LANDING_CONFIG || {};
    const texts = cfg.texts || {};
    const config = {
        currencies: cfg.currencies || {
            'RUB': { flag: 'assets/images/flags/ru.png' },
            'THB': { flag: 'assets/images/flags/th.png' },
            'USDT': { flag: 'assets/images/crypto/usdt.webp' }
        },
        rates: {
            'USDT_THB': null,
            'RUB_USDT': null
        },
        phone: cfg.phone || '66618187132'
    };
    const fbPixelId = cfg.fbPixelId || '2902017850161457';
    const telegramUrl = cfg.telegramUrl || 'https://telegram.me/Grushath_bot';
    const caseData = cfg.caseData || {};

    let state = { from: 'RUB', to: 'THB', lastChanged: 'from', calcTimeout: null, isUserInteracting: false };
    let quizStore = { goal: '', goalLabel: '', source: '', sourceLabel: '', delivery: '', deliveryLabel: '', amount: '', amountLabel: '' };

    // --- UTM & PERSISTENCE LOGIC ---
    const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

    function captureUTMs() {
        try {
            const params = new URLSearchParams(window.location.search);
            const captured = JSON.parse(localStorage.getItem('grusha_utms') || '{}');
            let changed = false;

            UTM_KEYS.forEach(key => {
                const val = params.get(key);
                if (val) {
                    // Сохраняем и чистим от символов, которые запрещены в Telegram start (разрешены a-z, A-Z, 0-9, _ , -)
                    captured[key] = val.replace(/[^a-zA-Z0-9_-]/g, '_');
                    changed = true;
                }
            });

            if (changed) {
                localStorage.setItem('grusha_utms', JSON.stringify(captured));
            }
        } catch (e) { console.error('UTM capture error:', e); }
    }

    function getSavedUTMs() {
        try {
            return JSON.parse(localStorage.getItem('grusha_utms') || '{}');
        } catch (e) { return {}; }
    }

    captureUTMs(); // Запускаем сразу при загрузке скрипта

    // Реферальный код: grusha.space/?ref=GR-KARIM
    (function captureRef() {
        try {
            const ref = new URLSearchParams(window.location.search).get('ref');
            if (ref) localStorage.setItem('grusha_ref', ref.replace(/[^a-zA-Z0-9_-]/g, ''));
        } catch (e) {}
    })();

    const FBCLID_TTL_MS = 7776000 * 1000;

    function getFbCookie(n) {
        try {
            const m = document.cookie.match('(^|;)\\s*' + n + '\\s*=\\s*([^;]+)');
            return m ? m.pop() : '';
        } catch (e) { return ''; }
    }

    function clearFbcCookie() {
        try {
            document.cookie = '_fbc=; max-age=0; path=/; SameSite=Lax';
        } catch (e) {}
    }

    function getValidFbcCookie() {
        const val = getFbCookie('_fbc');
        if (!val) return '';
        const m = val.match(/^fb\.1\.(\d+)\.(.+)$/);
        if (m) {
            const tsMs = Number(m[1]);
            if (!Number.isFinite(tsMs) || Date.now() - tsMs > FBCLID_TTL_MS) {
                clearFbcCookie();
                return '';
            }
        }
        return val;
    }

    // fbclid из рекламы Meta — сохраняем для проброса в бот (CAPI-атрибуция)
    (function captureFbclid() {
        try {
            const f = new URLSearchParams(window.location.search).get('fbclid');
            if (!f) return;
            const clean = f.replace(/[^a-zA-Z0-9_-]/g, '');
            if (!clean) return;
            localStorage.setItem('grusha_fbclid', clean);
            localStorage.setItem('grusha_fbclid_ts', String(Date.now()));
            // Пиксель заблокирован (adblock/ITP) → _fbc не выставлена: ставим сами по формату Meta
            // fb.1.<ms>.<fbclid>, чтобы Lead (браузер и CAPI) привязался к клику по рекламе
            if (!getValidFbcCookie()) {
                document.cookie = '_fbc=fb.1.' + Date.now() + '.' + clean + '; max-age=7776000; path=/; SameSite=Lax';
            }
        } catch (e) {}
    })();

    function getSavedFbclid() {
        try {
            const clean = (localStorage.getItem('grusha_fbclid') || '').replace(/[^a-zA-Z0-9_-]/g, '');
            if (!clean) return '';
            const ts = localStorage.getItem('grusha_fbclid_ts');
            if (ts !== null && ts !== '') {
                const tsNum = Number(ts);
                if (!Number.isFinite(tsNum) || Date.now() - tsNum > FBCLID_TTL_MS) {
                    localStorage.removeItem('grusha_fbclid');
                    localStorage.removeItem('grusha_fbclid_ts');
                    clearFbcCookie();
                    return '';
                }
            }
            return clean;
        } catch (e) { return ''; }
    }
    // -------------------------------

    function formatNumber(num) {
        if (isNaN(num) || num === null) return '';
        let str = num < 1 && num > 0 ? num.toFixed(4) : num.toFixed(2);
        if (str.includes('.')) str = str.replace(/\.?0+$/, '');
        let parts = str.split('.');
        parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
        return parts.join('.');
    }

    function parseNumber(str) {
        if (!str) return 0;
        return parseFloat(str.toString().replace(/\s/g, '').replace(/,/g, '')) || 0;
    }

    function calculateLocal(valFrom, valTo, direction) {
        const { USDT_THB, RUB_USDT } = config.rates;
        const FIX_COMM = 20; // THB
        const PCT_COMM = 0.0025; // 0.25%

        const from = state.from;
        const to = state.to;

        // Логика RUB <-> THB
        if ((from === 'RUB' && to === 'THB') || (from === 'THB' && to === 'RUB')) {
            const isForward = (from === 'RUB'); // Направление RUB -> THB
            const inputIsRUB = (direction === 'from' && isForward) || (direction === 'to' && !isForward);

            if (inputIsRUB) {
                const real_amount_rub = (direction === 'from') ? valFrom : valTo;
                // Если сумма < 1000 руб, считаем курс как для 1000 руб
                const calc_amount_rub = Math.max(real_amount_rub, 1000);

                let c;
                if (calc_amount_rub < 500000) c = 0.0272;
                else if (calc_amount_rub < 1000000) c = 0.017;
                else c = 0.0067;

                const thb_exch = (calc_amount_rub / RUB_USDT) * USDT_THB * (1 - c);
                const thb_recv = thb_exch * (1 - PCT_COMM) - FIX_COMM;

                const rate = calc_amount_rub / Math.max(1, thb_recv);
                const res = real_amount_rub / rate;

                return {
                    val: (direction === 'from') ? res : real_amount_rub,
                    rate: rate
                };
            } else {
                const real_amount_thb = (direction === 'from') ? valFrom : valTo;
                // Для обратного расчета THB -> RUB тоже используем порог (примерно 400 бат ~= 1000 руб)
                const calc_amount_thb = Math.max(real_amount_thb, 400);

                const thb_exch = (calc_amount_thb + FIX_COMM) / (1 - PCT_COMM);
                const getRUB = (c) => (thb_exch * RUB_USDT) / (USDT_THB * (1 - c));

                let rub = getRUB(0.0067);
                if (rub < 1000000) rub = getRUB(0.017);
                if (rub < 500000) rub = getRUB(0.0272);

                const rate = rub / Math.max(1, calc_amount_thb);
                const res = real_amount_thb * rate;

                return {
                    val: (direction === 'from') ? real_amount_thb : res,
                    rate: rate
                };
            }
        }
        // Логика USDT <-> THB
        else if ((from === 'USDT' && to === 'THB') || (from === 'THB' && to === 'USDT')) {
            const isForward = (from === 'USDT'); // Направление USDT -> THB
            const inputIsUSDT = (direction === 'from' && isForward) || (direction === 'to' && !isForward);

            if (inputIsUSDT) {
                const real_amount_usdt = (direction === 'from') ? valFrom : valTo;
                // Если сумма < 10 USDT, считаем курс как для 10 USDT
                const calc_amount_usdt = Math.max(real_amount_usdt, 10);

                let c = 0.02;

                const thb_exch = calc_amount_usdt * USDT_THB * (1 - c);
                const thb_recv = thb_exch * (1 - PCT_COMM) - FIX_COMM;

                const rate = thb_recv / Math.max(0.0001, calc_amount_usdt);
                const res = real_amount_usdt * rate;

                return {
                    val: (direction === 'from') ? res : real_amount_usdt,
                    rate: rate
                };
            } else {
                const real_amount_thb = (direction === 'from') ? valFrom : valTo;
                const calc_amount_thb = Math.max(real_amount_thb, 350); // порог для THB (~10 USDT)

                const thb_exch = (calc_amount_thb + FIX_COMM) / (1 - PCT_COMM);
                const getUSDT = (c) => thb_exch / (USDT_THB * (1 - c));

                let usdt = getUSDT(0.02);

                const rate = calc_amount_thb / Math.max(0.0001, usdt);
                const res = real_amount_thb / rate;

                return {
                    val: (direction === 'from') ? real_amount_thb : res,
                    rate: rate
                };
            }
        }
        return { val: (direction === 'from' ? valFrom : valTo), rate: 1 };
    }

    async function fetchRates() {
        try {
            const response = await fetch('https://grusha.up.railway.app/api/rates');
            if (!response.ok) throw new Error('rate_source_unavailable');
            const data = await response.json();
            if (!data.success || !(data.usdt_thb > 0) || !(data.rub_usdt > 0)) throw new Error('invalid_rate_data');
            config.rates.USDT_THB = data.usdt_thb;
            config.rates.RUB_USDT = data.rub_usdt;
            calculate();
        } catch (error) {
            const badge = document.getElementById('course-badge');
            if (badge) {
                badge.textContent = texts.rateErrorBadge || 'Курс уточнит менеджер';
                badge.classList.remove('skeleton');
            }
            document.querySelectorAll('#calculator .skeleton').forEach(el => el.classList.remove('skeleton'));
            const headerRub = document.getElementById('header-rate-rub');
            const headerUsdt = document.getElementById('header-rate-usdt');
            if (headerRub) headerRub.classList.remove('skeleton');
            if (headerUsdt) headerUsdt.classList.remove('skeleton');
            const result = document.getElementById('receive-input');
            if (result) {
                result.value = '';
                result.placeholder = texts.rateErrorPlaceholder || 'Уточнит менеджер';
            }
        }
    }

    function calculate() {
        const sendInput = document.getElementById('send-input');
        const receiveInput = document.getElementById('receive-input');
        const badge = document.getElementById('course-badge');
        if (!sendInput || !receiveInput || !badge) return;

        if (state.calcTimeout) clearTimeout(state.calcTimeout);

        const delay = state.isUserInteracting ? 500 : 0;

        state.calcTimeout = setTimeout(() => {
            const { USDT_THB, RUB_USDT } = config.rates;

            // Если курсы еще не загружены, ничего не считаем и не убираем скелетоны
            if (!USDT_THB || !RUB_USDT) return;

            // Убираем скелетоны
            document.querySelectorAll('.skeleton').forEach(el => el.classList.remove('skeleton'));

            let valFrom = parseNumber(sendInput.value);
            let valTo = parseNumber(receiveInput.value);
            const targetInput = state.lastChanged === 'from' ? receiveInput : sendInput;

            // 1. Считаем реальный результат для полей ввода
            const result = calculateLocal(valFrom, valTo, state.lastChanged);
            targetInput.style.color = '';

            if (state.lastChanged === 'from') {
                if (valFrom !== 0) receiveInput.value = formatNumber(result.val);
                else receiveInput.value = '';
            } else {
                if (valTo !== 0) sendInput.value = formatNumber(result.val);
                else sendInput.value = '';
            }

            // 2. Логика отображения КУРСА в бейдже
            let displayRate = result.rate;

            if (state.from === 'USDT' || state.to === 'USDT') {
                if (state.from === 'USDT') {
                    badge.innerText = `1 USDT = ${displayRate.toFixed(2)} THB`;
                } else {
                    badge.innerText = `1 USDT = ${(1 / displayRate).toFixed(2)} THB`;
                }
            } else {
                badge.innerText = `1 THB = ${displayRate.toFixed(2)} RUB`;
            }

            // Обновляем курсы в шапке
            const midRubRate = RUB_USDT / (USDT_THB * (1 - 0.0272));
            const midUsdtRate = USDT_THB * (1 - 0.03);

            const headerRub = document.getElementById('header-rate-rub');
            const headerUsdt = document.getElementById('header-rate-usdt');
            if (headerRub) headerRub.innerText = `1 ฿ ≈ ${midRubRate.toFixed(2)} ₽`;
            if (headerUsdt) headerUsdt.innerText = `1 $ ≈ ${midUsdtRate.toFixed(2)} ฿`;

            state.isUserInteracting = false;
        }, delay);
    }

    function handleInput(e, type) {
        state.lastChanged = type;
        state.isUserInteracting = true;
        let input = e.target;
        let cursor = input.selectionStart;
        let val = input.value;
        let beforeCursor = val.substring(0, cursor).replace(/[^\d.]/g, '').length;
        let cleanVal = val.replace(/[^\d.]/g, '');
        let parts = cleanVal.split('.');
        if (parts.length > 2) cleanVal = parts[0] + '.' + parts.slice(1).join('');
        parts = cleanVal.split('.');
        if (parts[0]) parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
        let formatted = parts.join('.');
        input.value = formatted;
        let newCursor = 0, digitsFound = 0;
        for (let i = 0; i < formatted.length && digitsFound < beforeCursor; i++) {
            if (/[\d.]/.test(formatted[i])) digitsFound++;
            newCursor = i + 1;
        }
        input.setSelectionRange(newCursor, newCursor);
        calculate();
    }

    function setupDropdown(type) {
        const pill = document.getElementById(type === 'from' ? 'from-pill' : 'to-pill');
        const dropdown = document.getElementById(type === 'from' ? 'from-dropdown' : 'to-dropdown');
        if (!pill || !dropdown) return; // Если выпадающего списка нет (для поля THB)

        pill.addEventListener('click', (e) => {
            e.stopPropagation();
            document.querySelectorAll('.dropdown-menu').forEach(d => {
                if (d !== dropdown) d.classList.remove('show');
            });
            dropdown.classList.toggle('show');
        });
        dropdown.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const code = item.dataset.code;
                state[type === 'from' ? 'from' : 'to'] = code;
                const flagEl = document.getElementById(type === 'from' ? 'send-flag' : 'receive-flag');
                const codeEl = document.getElementById(type === 'from' ? 'send-code' : 'receive-code');
                if (flagEl && config.currencies[code]) flagEl.src = config.currencies[code].flag;
                if (codeEl) codeEl.innerText = code;
                dropdown.classList.remove('show');
                calculate();
            });
        });
    }

    function toggleTask(id) {
        const container = document.getElementById('task-' + id);
        const icon = document.getElementById('icon-' + id);
        if (!container || !icon) return;
        const isCollapsed = container.classList.toggle('collapsed');
        icon.setAttribute('data-lucide', isCollapsed ? 'plus' : 'minus');
        if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [icon] });
    }

    function nextStep(step) {
        document.querySelectorAll('.quiz-step').forEach(el => el.classList.add('hidden'));
        const target = document.getElementById('step-' + (step === 'summary' ? 'summary' : step));
        if (target) {
            target.classList.remove('hidden');
            if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: target.querySelectorAll('[data-lucide]') });
        }
        let progress = 25;
        if (step === 2) progress = 50;
        if (step === 3) progress = 75;
        if (step === 4 || step === 'summary') progress = 100;
        const progressEl = document.getElementById('quiz-progress');
        if (progressEl) progressEl.style.width = progress + '%';
    }

    function showSummary() {
        const sumGoal = document.getElementById('sum-goal');
        const sumSource = document.getElementById('sum-source');
        const sumDelivery = document.getElementById('sum-delivery');
        const sumAmount = document.getElementById('sum-amount');
        if (sumGoal) sumGoal.innerText = quizStore.goalLabel;
        if (sumSource) sumSource.innerText = quizStore.sourceLabel;
        if (sumDelivery) sumDelivery.innerText = quizStore.deliveryLabel;
        if (sumAmount) sumAmount.innerText = quizStore.amountLabel;
        try {
            ym(106232718, 'reachGoal', 'quiz_reached_summary');
            // Отправляем ВСЕ ответы квиза как параметры визита
            ym(106232718, 'params', {
                quiz_answers: {
                    goal: quizStore.goalLabel,
                    payment_method: quizStore.sourceLabel,
                    delivery_method: quizStore.deliveryLabel,
                    volume: quizStore.amountLabel
                }
            });
        } catch (e) {}
        nextStep('summary');
    }

    function setQuizData(key, value, label) {
        quizStore[key] = value;
        quizStore[key + 'Label'] = label;
        // Отправка цели прохождения шага квиза
        try {
            if (key === 'goal') {
                ym(106232718, 'reachGoal', 'quiz_start');
            }
            ym(106232718, 'reachGoal', `quiz_step_${key}_${value}`);
        } catch (e) {}
    }

    function selectAmount(btn, value, label) {
        quizStore.amount = value;
        quizStore.amountLabel = label;
        try {
            ym(106232718, 'reachGoal', `quiz_step_amount_${value}`);
            ym(106232718, 'reachGoal', 'quiz_complete');
        } catch (e) {}
        showSummary();
    }

    function scrollToCalc(currency) {
        const calc = document.getElementById('calculator');
        const sendInput = document.getElementById('send-input');
        const hint = document.getElementById('calc-hint');
        if (!calc) return;

        // Switch currency in state immediately
        state.from = currency;

        // Update UI
        const flagEl = document.getElementById('send-flag');
        const codeEl = document.getElementById('send-code');
        if (flagEl && config.currencies[currency]) flagEl.src = config.currencies[currency].flag;
        if (codeEl) codeEl.innerText = currency;

        // Recalculate
        calculate();

        // Scroll to calculator
        calc.scrollIntoView({ behavior: 'smooth', block: 'center' });

        // Highlight effect with delay to allow scroll to finish
        setTimeout(() => {
            calc.classList.remove('highlight-calc');
            void calc.offsetWidth; // trigger reflow
            calc.classList.add('highlight-calc');

            // Show textual hint
            if (hint) {
                hint.innerText = texts.calcHint || 'Введите сумму для точного расчета курса 👇';
                hint.style.opacity = '1';
                setTimeout(() => hint.style.opacity = '0', 4500);
            }

            // Autofocus for immediate input
            if (sendInput) {
                sendInput.focus();
                sendInput.select();
            }
        }, 600);

        try {
            ym(106232718, 'reachGoal', `click_header_rate_${currency.toLowerCase()}`);
        } catch (e) {}
    }

    function switchMethod(type) {
        const sendBtn = document.getElementById('toggle-send');
        const receiveBtn = document.getElementById('toggle-receive');
        const sendGrid = document.getElementById('grid-send');
        const receiveGrid = document.getElementById('grid-receive');
        if (!sendBtn || !receiveBtn || !sendGrid || !receiveGrid) return;
        if (type === 'send') {
            sendBtn.classList.add('active');
            receiveBtn.classList.remove('active');
            sendGrid.classList.remove('hidden');
            receiveGrid.classList.add('hidden');
        } else {
            sendBtn.classList.remove('active');
            receiveBtn.classList.add('active');
            sendGrid.classList.add('hidden');
            receiveGrid.classList.remove('hidden');
        }
        sendBtn.setAttribute('aria-selected', String(type === 'send'));
        receiveBtn.setAttribute('aria-selected', String(type === 'receive'));
        sendBtn.tabIndex = type === 'send' ? 0 : -1;
        receiveBtn.tabIndex = type === 'receive' ? 0 : -1;
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    const methodTabs = document.querySelector('.home-method-tabs');
    if (methodTabs) {
        methodTabs.addEventListener('keydown', event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 'send' : event.key === 'End' ? 'receive' : document.activeElement.id === 'toggle-send' ? 'receive' : 'send';
            switchMethod(next);
            const btn = document.getElementById('toggle-' + next);
            if (btn) btn.focus();
        });
    }

    // Case Modal
    function renderCaseContent(sections) {
        const toneClasses = {
            red: {
                box: 'bg-red-50 p-6 rounded-2xl border border-red-100',
                heading: 'font-bold text-red-900 mb-2 flex items-center gap-2',
                text: 'text-red-800 text-sm leading-relaxed'
            },
            blue: {
                box: 'bg-blue-50 p-6 rounded-2xl border border-blue-100',
                heading: 'font-bold text-blue-900 mb-2 flex items-center gap-2',
                text: 'text-blue-800 text-sm leading-relaxed'
            },
            green: {
                box: 'bg-green-50 p-6 rounded-2xl border border-green-100',
                heading: 'font-bold text-green-900 mb-2 flex items-center gap-2',
                text: 'text-green-800 text-sm leading-relaxed'
            }
        };
        const blocks = (sections || []).map(sec => {
            const cls = toneClasses[sec.tone] || toneClasses.blue;
            return `<div class="${cls.box}">\n                        <h5 class="${cls.heading}">${sec.heading}</h5>\n                        <p class="${cls.text}">${sec.text}</p>\n                    </div>`;
        }).join('\n                    ');
        return `<div class="space-y-6 text-left">\n                    ${blocks}\n                </div>`;
    }

    function openCaseModal(id) {
        const data = caseData[id];
        if (!data) return;
        // Отслеживаем просмотр кейса
        try {
            ym(106232718, 'reachGoal', `view_case_${id}`);
        } catch (e) {}
        const contentHtml = data.sections ? renderCaseContent(data.sections) : (data.content || '');
        const modalBody = document.getElementById('modal-body');
        const caseModal = document.getElementById('case-modal');
        if (modalBody) {
            modalBody.innerHTML = `<span class="case-tag ${data.tagClass} mb-4 inline-block font-bold uppercase tracking-widest">${data.tag}</span><h3 class="text-3xl font-extrabold mb-8">${data.title}</h3>${contentHtml}`;
        }
        if (caseModal) caseModal.classList.add('show');
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    function closeCaseModal() {
        const caseModal = document.getElementById('case-modal');
        if (caseModal) caseModal.classList.remove('show');
    }

    function formatTemplate(tpl, vars) {
        return tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ''));
    }

    function getCalcLeadText() {
        const direction = state.lastChanged === 'to' ? 'to' : 'from';
        const input = document.getElementById(direction === 'from' ? 'send-input' : 'receive-input');
        const raw = input ? input.value.trim() : '';
        const amount = /^\d[\d ]*(?:\.\d+)?$/.test(raw) ? parseNumber(raw) : 0;
        const formattedAmount = formatNumber(amount);
        const validAmount = Number.isFinite(amount) && amount > 0 && parseNumber(formattedAmount) > 0;
        const amountText = validAmount ? `${formattedAmount} ${direction === 'from' ? state.from : state.to}` : '';
        const vars = { amountText, from: state.from, to: state.to };
        const fallback = validAmount
            ? direction === 'from'
                ? formatTemplate(texts.calcLeadSendFallback || 'Здравствуйте! Хочу обменять {amountText} на {to}. Рассчитайте, пожалуйста, сумму к получению.', vars)
                : formatTemplate(texts.calcLeadReceiveFallback || 'Здравствуйте! Хочу получить {amountText}, оплатив в {from}. Подскажите, сколько нужно отправить.', vars)
            : formatTemplate(texts.calcLeadEmptyFallback || 'Здравствуйте! Хочу обменять {from} на {to}. Подскажите, пожалуйста, условия.', vars);

        const { USDT_THB, RUB_USDT } = config.rates;
        if (!validAmount || !Number.isFinite(USDT_THB) || USDT_THB <= 0 || !Number.isFinite(RUB_USDT) || RUB_USDT <= 0) return fallback;

        // Рассчитываем по текущему вводу, не дожидаясь отложенного обновления полей.
        const result = calculateLocal(direction === 'from' ? amount : 0, direction === 'to' ? amount : 0, direction);
        const otherAmount = formatNumber(result.val);
        const rate = state.from === 'USDT' ? result.rate : state.to === 'USDT' ? 1 / result.rate : result.rate;
        if (!Number.isFinite(result.val) || result.val <= 0 || !otherAmount || parseNumber(otherAmount) <= 0 || !Number.isFinite(rate) || rate <= 0 || rate.toFixed(2) === '0.00') return fallback;

        const sendVal = direction === 'from' ? amountText : `${otherAmount} ${state.from}`;
        const recvVal = direction === 'to' ? amountText : `${otherAmount} ${state.to}`;
        return formatTemplate(texts.calcLeadExact || 'Здравствуйте! Хочу обменять {sendVal} на {recvVal}. (Курс: {rate})', {
            sendVal,
            recvVal,
            rate: rate.toFixed(2)
        });
    }

    let homeContactContext = 'header';
    let homeContactReturnFocus = null;
    let homeContactScrollState = null;

    function clearCalcActionError() {
        const error = document.getElementById('calc-action-error');
        if (error) {
            error.hidden = true;
            error.textContent = '';
        }
        document.querySelectorAll('#send-input,#receive-input').forEach(input => input.removeAttribute('aria-invalid'));
    }

    function openContactDialog(context = 'header', opener = document.activeElement) {
        const dialog = document.getElementById('homeContactDialog');
        if (!dialog) return;
        const summary = document.getElementById('homeContactSummary');
        const error = document.getElementById('calc-action-error');
        const sendRow = document.getElementById('homeSendRow');
        const receiveRow = document.getElementById('homeReceiveRow');
        const quizSummary = document.getElementById('homeQuizSummary');
        clearCalcActionError();
        if (context === 'calc') {
            const direction = state.lastChanged === 'to' ? 'to' : 'from';
            const input = document.getElementById(direction === 'from' ? 'send-input' : 'receive-input');
            const raw = input ? input.value.trim() : '';
            const amount = /^\d[\d ]*(?:\.\d+)?$/.test(raw) ? parseNumber(raw) : 0;
            if (!Number.isFinite(amount) || amount <= 0) {
                if (error) {
                    error.textContent = texts.calcInvalidAmount || 'Введите сумму больше нуля.';
                    error.hidden = false;
                }
                if (input) {
                    input.setAttribute('aria-invalid', 'true');
                    input.focus();
                }
                return;
            }
            const hasRates = Number.isFinite(config.rates.USDT_THB) && config.rates.USDT_THB > 0 && Number.isFinite(config.rates.RUB_USDT) && config.rates.RUB_USDT > 0;
            const result = hasRates ? calculateLocal(direction === 'from' ? amount : 0, direction === 'to' ? amount : 0, direction) : null;
            const validResult = result && Number.isFinite(result.val) && result.val > 0 && parseNumber(formatNumber(result.val)) > 0;
            const send = direction === 'from' ? formatNumber(amount) : validResult ? formatNumber(result.val) : '';
            const receive = direction === 'to' ? formatNumber(amount) : validResult ? formatNumber(result.val) : '';
            const managerConfirm = texts.managerConfirm || 'Уточнит менеджер';
            document.getElementById('homeSendAmount').textContent = validResult || direction === 'from' ? `${send} ${state.from}` : managerConfirm;
            document.getElementById('homeReceiveAmount').textContent = validResult || direction === 'to' ? `${validResult && direction === 'from' ? '≈ ' : ''}${receive} ${state.to}` : managerConfirm;
            sendRow.hidden = false;
            receiveRow.hidden = false;
            quizSummary.hidden = true;
            summary.hidden = false;
        } else if (context === 'quiz') {
            quizSummary.textContent = [quizStore.goalLabel, quizStore.sourceLabel, quizStore.deliveryLabel, quizStore.amountLabel].filter(Boolean).join(' · ');
            sendRow.hidden = true;
            receiveRow.hidden = true;
            quizSummary.hidden = !quizSummary.textContent;
            summary.hidden = !quizSummary.textContent;
        } else {
            sendRow.hidden = true;
            receiveRow.hidden = true;
            quizSummary.hidden = true;
            summary.hidden = true;
        }
        document.getElementById('homeContactTitle').textContent = context === 'calc'
            ? (texts.contactDialogCalcTitle || 'Продолжить обмен')
            : (texts.contactDialogDefaultTitle || 'Как вам удобнее связаться?');
        document.getElementById('homeContactLead').textContent = context === 'calc'
            ? (texts.contactDialogCalcLead || 'Выберите мессенджер для связи с менеджером.')
            : (texts.contactDialogDefaultLead || 'Напишите нам в удобном мессенджере.');
        homeContactContext = context;
        homeContactReturnFocus = opener && opener.isConnected ? opener : document.activeElement;
        homeContactScrollState = {
            body: document.body.style.overflow,
            html: document.documentElement.style.overflow,
            gutter: document.documentElement.style.scrollbarGutter,
            y: window.scrollY
        };
        document.documentElement.style.scrollbarGutter = 'stable';
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        dialog.showModal();
        const closeBtn = dialog.querySelector('[data-contact-close]');
        if (closeBtn) closeBtn.focus();
    }

    const homeContactDialog = document.getElementById('homeContactDialog');
    if (homeContactDialog) {
        const closeBtn = homeContactDialog.querySelector('[data-contact-close]');
        if (closeBtn) closeBtn.addEventListener('click', () => homeContactDialog.close());
        homeContactDialog.addEventListener('close', () => {
            if (homeContactScrollState) {
                document.body.style.overflow = homeContactScrollState.body;
                document.documentElement.style.overflow = homeContactScrollState.html;
                document.documentElement.style.scrollbarGutter = homeContactScrollState.gutter;
            }
            if (homeContactReturnFocus && homeContactReturnFocus.isConnected && homeContactReturnFocus.getClientRects().length) {
                homeContactReturnFocus.focus({ preventScroll: true });
            } else {
                const toggle = document.getElementById('sharedMenuToggle');
                if (toggle) toggle.focus({ preventScroll: true });
            }
            if (homeContactScrollState) window.scrollTo(0, homeContactScrollState.y);
            homeContactScrollState = null;
        });
        homeContactDialog.addEventListener('click', event => {
            if (event.target !== homeContactDialog) return;
            const rect = homeContactDialog.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) homeContactDialog.close();
        });
        homeContactDialog.addEventListener('keydown', event => {
            if (event.key !== 'Tab') return;
            const items = [...homeContactDialog.querySelectorAll('button:not([disabled])')];
            if (!items.length) return;
            if (event.shiftKey && document.activeElement === items[0]) {
                event.preventDefault();
                items.at(-1).focus();
            } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
                event.preventDefault();
                items[0].focus();
            }
        });
        homeContactDialog.querySelectorAll('[data-contact-channel]').forEach(button => {
            button.addEventListener('click', () => contact(button.dataset.contactChannel, homeContactContext));
        });
    }

    function contact(platform, context) {
        if (context === 'calc') {
            const direction = state.lastChanged === 'to' ? 'to' : 'from';
            const input = document.getElementById(direction === 'from' ? 'send-input' : 'receive-input');
            const raw = input ? input.value.trim() : '';
            if (!/^\d[\d ]*(?:\.\d+)?$/.test(raw) || parseNumber(raw) <= 0) {
                if (input) input.focus();
                return;
            }
        }
        // Отправка цели в Яндекс Метрику
        try {
            let goalName = `click_${platform}_${context}`;
            if (context === 'quiz') goalName = platform === 'tg' ? 'quiz_sent_telegram' : 'quiz_sent_whatsapp';
            if (context === 'cta_bottom') goalName = platform === 'tg' ? 'click_tg_footer' : 'click_wa_footer';

            const utms = getSavedUTMs();
            const goalParams = { surface: 'website', placement: context };
            ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(key => {
                if (utms[key]) goalParams[key] = String(utms[key]).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
            });
            ym(106232718, 'reachGoal', goalName, goalParams);
            ym(106232718, 'reachGoal', 'any_contact', goalParams);
        } catch (e) { console.warn('Metrika goal error:', e); }

        const sendInputEl = document.getElementById('send-input');
        const sendVal = sendInputEl ? sendInputEl.value : '';

        // Берем сохраненные UTM из localStorage
        const savedUtms = getSavedUTMs();
        const mainUtm = savedUtms.utm_source || 'website';

        // Meta Pixel: метка крео (utm_content) + fbclid для события Lead и CAPI-атрибуции
        const creative = (savedUtms.utm_content || 'direct').replace(/[^a-zA-Z0-9_-]/g, '');
        const fbclid = getSavedFbclid();
        const trackLead = (name) => {
            try {
                // Общий event_id для дедупликации Pixel ↔ CAPI: сервер шлёт то же событие с тем же id
                const eventId = 'ld.' + Date.now() + '.' + Math.random().toString(36).slice(2, 10);
                // _fbc может отсутствовать (adblock/ITP) — fallback: собираем fb.1.<ms>.<fbclid> из fbclid
                const fbc = getValidFbcCookie() || (fbclid ? 'fb.1.' + Date.now() + '.' + fbclid : '');
                const fbp = getFbCookie('_fbp');
                if (typeof fbq === 'function') fbq('trackSingle', fbPixelId, 'Lead', { content_name: name, fbc: fbc, fbp: fbp }, { eventID: eventId });
                // Серверный дубль через exgreen-api CAPI — полный fbc без лимита Telegram start
                fetch('https://api.exgreen.pro/api/capi/lead', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        event_id: eventId,
                        content_name: name,
                        fbc: fbc,
                        fbp: fbp,
                        event_source_url: location.href
                    }),
                    keepalive: true,
                    mode: 'cors'
                }).catch(() => {});
            } catch (e) {}
        };

        const formatShort = (val) => {
            let n = parseNumber(val);
            if (n >= 1000000) return Math.floor(n / 1000000) + 'kk';
            if (n >= 1000) return Math.floor(n / 1000) + 'k';
            return Math.floor(n);
        };

        if (platform === 'wa') {
            let text = texts.waDefault || 'Здравствуйте! Хочу уточнить детали обмена.';
            if (context === 'calc') text = getCalcLeadText();
            if (context === 'quiz') {
                text = `${texts.waQuizPrefix || 'Здравствуйте! Прошел квиз:'}\n🎯 ${texts.waQuizGoal || 'Задача'}: ${quizStore.goalLabel}\n💳 ${texts.waQuizSource || 'Оплата'}: ${quizStore.sourceLabel}\n🚚 ${texts.waQuizDelivery || 'Получение'}: ${quizStore.deliveryLabel}\n💰 ${texts.waQuizAmount || 'Объем'}: ${quizStore.amountLabel}`;
            }
            trackLead(creative + '_wa');
            window.open(`https://wa.me/${config.phone}?text=${encodeURIComponent(text)}`, '_blank');
        } else {
            let startParam = '';

            // Формируем техническую часть start параметра
            if (context === 'calc') {
                startParam = `c_${state.from.toLowerCase()}_${formatShort(sendVal)}_${state.to.toLowerCase()}`;
            } else if (context === 'quiz') {
                // Короткие ключи для квиза, чтобы не превысить лимит 64 символа в Telegram start
                startParam = `q_${quizStore.goal.substring(0, 3)}_${quizStore.source.substring(0, 3)}_${quizStore.amount}`;
            } else {
                startParam = context.substring(0, 15);
            }

            // Реферальный код из localStorage (если клиент перешёл по реф-ссылке)
            const savedRef = (localStorage.getItem('grusha_ref') || '').replace(/[^a-zA-Z0-9_-]/g, '');

            // Добавляем UTM, если есть. Используем формат utm_source__Value
            // Telegram разрешает только: A-Z, a-z, 0-9, _ и -
            let finalStart = '';
            if (savedRef) {
                // Приоритет: реферальный код. Формат: ref__GRKARIM_calc_RUB_1k_THB
                const cleanRef = savedRef.replace(/[^a-zA-Z0-9]/g, '');
                let dataPart = '';
                if (context === 'calc') {
                    dataPart = `_calc_${state.from}_${formatShort(sendVal)}_${state.to}`;
                } else if (context !== 'quiz' && context !== 'calc') {
                    dataPart = `_${context}`;
                }
                finalStart = `ref__${cleanRef}${dataPart}`;
            } else if (mainUtm) {
                // Чистим само значение метки: убираем всё кроме букв и цифр
                const cleanUtm = mainUtm.replace(/[^a-zA-Z0-9]/g, '');

                // Собираем данные квиза/калькулятора ПОНЯТНО (как в операционной модели)
                let dataPart = '';
                if (context === 'calc') {
                    // Формат: calc_RUB_1kk_THB
                    dataPart = `_calc_${state.from}_${formatShort(sendVal)}_${state.to}`;
                } else if (context === 'quiz' && quizStore.goal) {
                    // Формат: quiz_goal_source_delivery_amount
                    dataPart = `_quiz_${quizStore.goal}_${quizStore.source}_${quizStore.delivery}_${quizStore.amount}`;
                } else if (context !== 'quiz' && context !== 'calc') {
                    dataPart = `_${context}`;
                }

                // Итоговый формат: utm_source__VALUE_quiz_buy_sbp_qr_1 (двойной подчерк как сепаратор)
                finalStart = `utm_source__${cleanUtm}${dataPart}`;
            } else {
                finalStart = startParam;
            }

            // Финальная очистка всей строки для Telegram: только буквы, цифры и подчеркивания
            finalStart = finalStart.replace(/[^a-zA-Z0-9_]/g, '_');

            // Если строка длиннее 64 символов, обрезаем данные квиза, но оставляем UTM
            if (finalStart.length > 64) {
                finalStart = finalStart.substring(0, 64);
            }

            // Реклама Meta (есть fbclid): payload по спеке CAPI — крео__fbclid, лимит start = 64
            if (fbclid) {
                finalStart = (creative + '__' + fbclid).slice(0, 64);
            }

            trackLead(creative);

            // Используем прямой переход
            window.location.href = `${telegramUrl}?start=${finalStart}`;
        }
    }

    // FAQ live-фильтр
    function initFaqSearch() {
        const input = document.getElementById('faq-search');
        if (!input) return;
        const items = document.querySelectorAll('#faq-categories .faq-item');
        const categories = document.querySelectorAll('#faq-categories .faq-category');
        const empty = document.getElementById('faq-empty');
        const list = document.getElementById('faq-categories');

        input.addEventListener('input', () => {
            const q = input.value.trim().toLowerCase();
            let total = 0;
            items.forEach(item => {
                const text = item.textContent.toLowerCase();
                const match = !q || text.includes(q);
                item.classList.toggle('hidden', !match);
                if (match) total++;
            });
            categories.forEach(cat => {
                const visible = cat.querySelectorAll('.faq-item:not(.hidden)').length;
                cat.classList.toggle('hidden', visible === 0);
            });
            if (empty) empty.classList.toggle('hidden', total !== 0);
            if (list) list.classList.toggle('hidden', total === 0);
        });
    }

    const sendInputEl = document.getElementById('send-input');
    const receiveInputEl = document.getElementById('receive-input');
    if (sendInputEl) {
        sendInputEl.addEventListener('input', (e) => handleInput(e, 'from'));
        sendInputEl.addEventListener('input', clearCalcActionError);
    }
    if (receiveInputEl) {
        receiveInputEl.addEventListener('input', (e) => handleInput(e, 'to'));
        receiveInputEl.addEventListener('input', clearCalcActionError);
    }
    window.addEventListener('click', () => document.querySelectorAll('.dropdown-menu').forEach(d => d.classList.remove('show')));
    setupDropdown('from');
    setupDropdown('to');

    function onReady() {
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
        fetchRates();
        initFaqSearch();
    }

    if (document.readyState === 'loading') {
        window.addEventListener('DOMContentLoaded', onReady);
    } else {
        onReady();
    }

    Object.assign(window, {
        captureUTMs,
        getSavedUTMs,
        getSavedFbclid,
        formatNumber,
        parseNumber,
        calculateLocal,
        fetchRates,
        calculate,
        handleInput,
        setupDropdown,
        toggleTask,
        nextStep,
        showSummary,
        setQuizData,
        selectAmount,
        scrollToCalc,
        switchMethod,
        openCaseModal,
        closeCaseModal,
        getCalcLeadText,
        clearCalcActionError,
        openContactDialog,
        contact,
        initFaqSearch
    });
})();
