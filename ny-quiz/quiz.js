'use strict';

const leadUrl = 'https://api.grusha.space/ny-quiz/lead';
const metrikaId = 106232718;
const pixelId = '1557644492786363';
const search = new URLSearchParams(window.location.search);
const attribution = Object.fromEntries(
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid']
    .map(key => [key, search.get(key) ?? ''])
);

const screens = [...document.querySelectorAll('.screen')];
const form = document.getElementById('lead-form');
const contactFields = document.getElementById('contact-fields');
const country = document.getElementById('country');
const countryValue = document.getElementById('country-value');
const phone = document.getElementById('phone');
const usernameField = document.getElementById('username-field');
const username = document.getElementById('telegram-username');
const consent = document.getElementById('consent');
const submit = document.getElementById('submit-lead');
const backChoice = document.getElementById('back-choice');
const channelBadge = document.getElementById('channel-badge');
const thanksLink = document.getElementById('thanks-link');
const thanksLinkLabel = document.getElementById('thanks-link-label');
const submitError = document.getElementById('submit-error');
const phoneRow = phone.parentElement;
const phoneError = document.getElementById('phone-error');
const usernameError = document.getElementById('username-error');
const consentError = document.getElementById('consent-error');
const countryFormats = {
  ru: { label: '🇷🇺 +7', prefix: '+7', placeholder: '999 123-45-67', autocomplete: 'tel-national' },
  th: { label: '🇹🇭 +66', prefix: '+66', placeholder: '81 234 5678', autocomplete: 'tel-national' },
  other: { label: '🌍 Другие страны', prefix: '', placeholder: '+44 7700 900123', autocomplete: 'tel' }
};
const channels = {
  telegram: { name: 'Telegram', url: 'https://t.me/Grushath_bot?start=ny_cb3_quiz' },
  whatsapp: { name: 'WhatsApp', url: 'https://wa.me/66618187132' }
};
let messenger = '';
let selectedButton;
let submitting = false;

function showScreen(step) {
  screens.forEach((screen, index) => {
    screen.hidden = index !== step - 1;
  });
  window.scrollTo(0, 0);
  screens[step - 1].querySelector('[tabindex="-1"]').focus({ preventScroll: true });
}

function reachGoal(goal) {
  try {
    window.ym(metrikaId, 'reachGoal', goal);
  } catch {
    // Analytics availability must not affect navigation or lead submission.
  }
}

function trackLead(channel) {
  try {
    window.fbq('trackSingle', pixelId, 'Lead', { content_name: 'ny_cb3_quiz', messenger: channel });
  } catch {
    // Analytics availability must not affect lead submission.
  }
  reachGoal('ny_quiz_lead');
}

function clearError(input, error) {
  input.removeAttribute('aria-invalid');
  error.hidden = true;
}

function showError(input, error, message) {
  if (message) error.textContent = message;
  error.hidden = false;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
}

function updateCountry() {
  const format = countryFormats[country.value];
  countryValue.textContent = format.label;
  phone.placeholder = format.placeholder;
  phone.autocomplete = format.autocomplete;
  phoneRow.classList.toggle('other-country', country.value === 'other');
  clearError(phone, phoneError);
}

function normalizePhone(raw, format) {
  if (!/^\+?[\d\s().-]+$/.test(raw)) return '';

  const digits = raw.replace(/\D/g, '');
  if (!format.prefix) {
    return raw.startsWith('+') && /^[1-9]\d{6,14}$/.test(digits) ? '+' + digits : '';
  }

  const prefixDigits = format.prefix.slice(1);
  let national = digits;
  if (raw.startsWith('+')) {
    if (!digits.startsWith(prefixDigits)) return '';
    national = digits.slice(prefixDigits.length);
  } else if (country.value === 'th') {
    national = digits.replace(/^0/, '');
  } else if (digits.length === 11 && /^[78]/.test(digits)) {
    national = digits.slice(1);
  }

  return national.length >= 7 && (prefixDigits + national).length <= 15
    ? format.prefix + national
    : '';
}

function setSubmitting(busy) {
  submitting = busy;
  contactFields.disabled = busy;
  submit.disabled = busy;
  backChoice.disabled = busy;
  submit.textContent = busy ? 'Отправляем…' : 'Отправить заявку';
  form.setAttribute('aria-busy', String(busy));
}

function resetSubmitError() {
  submitError.hidden = true;
  if (!submitting) submit.textContent = 'Отправить заявку';
}

document.querySelectorAll('button[data-messenger]').forEach(button => {
  button.addEventListener('click', () => {
    selectedButton = button;
    messenger = button.dataset.messenger;
    consent.checked = true;
    channelBadge.textContent = 'Расчёт в ' + channels[messenger].name;
    channelBadge.dataset.channel = messenger;
    usernameField.hidden = messenger !== 'telegram';
    phone.required = messenger === 'whatsapp';
    clearError(phone, phoneError);
    clearError(username, usernameError);
    resetSubmitError();
    showScreen(2);
    reachGoal('ny_quiz_step2');
  });
});
backChoice.addEventListener('click', () => {
  showScreen(1);
  selectedButton.focus({ preventScroll: true });
});
reachGoal('ny_quiz_step1');
country.addEventListener('change', updateCountry);
phone.addEventListener('input', () => clearError(phone, phoneError));
username.addEventListener('input', () => {
  clearError(phone, phoneError);
  clearError(username, usernameError);
});
consent.addEventListener('change', () => clearError(consent, consentError));

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submitting || !messenger) return;
  resetSubmitError();

  const rawPhone = phone.value.trim();
  const normalized = normalizePhone(rawPhone, countryFormats[country.value]);
  const rawUsername = messenger === 'telegram' ? username.value.trim() : '';
  const telegramUsername = /^@[a-z\d_]{5,32}$/i.test(rawUsername) ? rawUsername : '';

  if (rawPhone && !normalized && !telegramUsername) {
    const message = country.value === 'other'
      ? 'Введите номер с «+» и кодом страны, от 7 цифр.'
      : 'Проверьте код страны и номер: не меньше 7 цифр.';
    showError(phone, phoneError, message);
    return;
  }

  if (rawUsername && !telegramUsername && !normalized) {
    showError(username, usernameError, 'Введите имя в формате @username, от 5 символов после @.');
    return;
  }

  if (!normalized && !telegramUsername) {
    const message = messenger === 'telegram'
      ? 'Введите номер телефона или @username в Telegram.'
      : 'Введите номер телефона, от 7 цифр.';
    showError(phone, phoneError, message);
    return;
  }

  if (!consent.checked) {
    showError(consent, consentError);
    return;
  }

  const payload = {
    messenger,
    phone: normalized,
    telegram_username: telegramUsername,
    consent: true,
    offer: 'ЦБ + 3% до 31 декабря',
    ...attribution,
    page_url: window.location.href,
    website: form.elements.website.value
  };

  setSubmitting(true);
  const controller = new AbortController();
  const deadline = window.setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(leadUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (response.status !== 200) throw new Error('Lead submission failed');
    const channel = channels[payload.messenger];
    thanksLink.href = channel.url;
    thanksLinkLabel.textContent = 'Написать в ' + channel.name + ' сейчас';
    showScreen(3);
    trackLead(payload.messenger);
  } catch {
    submitError.hidden = false;
  } finally {
    window.clearTimeout(deadline);
    setSubmitting(false);
    if (!submitError.hidden) {
      submit.textContent = 'Повторить отправку';
      submit.focus();
    }
  }
});
