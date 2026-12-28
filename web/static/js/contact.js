// Contact form: feedback or login request, protected by an ALTCHA proof-of-work captcha.
// All texts come from the HTML (contact-form in page.html).

const LOAD_DISTANCE = '600px'; // distance to the section at which the captcha widget is loaded
const ALGORITHM = 'PBKDF2/SHA-256'; // algorithm of the server (internal/contact/captcha.go)

const byId = (id) => document.getElementById(id);
const section = byId('contact');
const form = byId('contact-form');
const fields = byId('contact-fields');
const { name, email, message } = form.elements;
const captchaBox = byId('contact-captcha');
const loginNote = byId('contact-login-note');
const errorBox = byId('contact-error');
const hint = byId('contact-hint');
const sendButton = byId('contact-send');
const counter = byId('contact-counter');
const sent = byId('contact-sent');
const errorTexts = byId('contact-error-texts');

let widget = null; // <altcha-widget>
let captchaPayload = null; // payload of the solved captcha
let sending = false;
const touched = new Set(); // fields that can show an error

// --- Validation (the server has the same rules) ---

// One plain email address, as in the HTML standard, with the length limits of RFC 5321.
const EMAIL =
  /^(?=.{1,254}$)(?=.{1,64}@)[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

const type = () => form.elements.type.value;

/** Returns the problem of a field ("required", "invalid"; see the data attributes in the HTML), or null. */
function problem(field) {
  const value = field.value.trim();
  if (value === '') {
    return field.required ? 'required' : null;
  }
  switch (field) {
    case name:
      return value.length > name.maxLength || /\p{Cc}/u.test(value) ? 'invalid' : null;
    case email:
      return EMAIL.test(value) ? null : 'invalid';
    default:
      return field.value.length > field.maxLength ? 'invalid' : null;
  }
}

function showProblem(field) {
  const found = touched.has(field) ? problem(field) : null;
  const text = byId(`${field.id}-error`);
  text.textContent = found ? text.dataset[found] : '';
  text.hidden = !found;
  if (found) {
    field.setAttribute('aria-invalid', 'true');
  } else {
    field.removeAttribute('aria-invalid');
  }
}

const allFields = [name, email, message];

for (const field of allFields) {
  field.addEventListener('blur', () => {
    touched.add(field);
    showProblem(field);
  });
  field.addEventListener('input', () => showProblem(field));
}

function updateCounter() {
  counter.textContent = `${message.value.length} / ${message.maxLength}`;
}
message.addEventListener('input', updateCounter);

// --- Type of message ---

/** Feedback needs a message, a login request needs an email address. */
function applyType() {
  const selected = type();
  email.required = selected === 'login';
  message.required = selected === 'feedback';
  loginNote.hidden = selected !== 'login';
  for (const label of form.querySelectorAll('label[data-feedback]')) {
    label.textContent = label.dataset[selected];
  }
  allFields.forEach(showProblem);
}

function setType(value) {
  form.elements.type.value = value;
  applyType();
}

form.addEventListener('change', (event) => {
  if (event.target.name === 'type') {
    applyType();
  }
});

/** Selects the type again, also if the user changed it; leaves the confirmation of a sent message. */
function selectType(value) {
  if (sending) {
    return;
  }
  if (sent.hidden) {
    setType(value);
  } else {
    resetForm(value);
  }
}

/** Shows an empty form. */
function resetForm(value) {
  form.reset();
  touched.clear();
  setType(value);
  updateCounter();
  showError(null);
  sent.hidden = true;
  form.hidden = false;
}

const typeFromUrl = () =>
  new URLSearchParams(location.search).get('contact') === 'login' ? 'login' : 'feedback';

// --- Captcha ---

function setCaptcha(state, payload) {
  captchaPayload = state === 'verified' ? (payload ?? null) : null;
  hint.textContent = hint.dataset[state] ?? '';
  updateSendButton();
}

function updateSendButton() {
  sendButton.disabled = sending || captchaPayload === null;
}

/** The server accepts each captcha only once. */
function resetCaptcha() {
  widget?.reset();
  setCaptcha('unverified');
}

function loadStylesheet(href) {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = resolve;
    link.onerror = () => reject(new Error(`cannot load ${href}`));
    document.head.append(link);
  });
}

let loading = null;

/** Loads the captcha widget, one time. */
function loadCaptcha() {
  loading ??= (async () => {
    const { altchaJs, altchaGerman, altchaCss, altchaWorker } = form.dataset;
    const german = document.documentElement.lang === 'de';
    try {
      await Promise.all([
        loadStylesheet(altchaCss),
        import(altchaJs),
        german ? import(altchaGerman) : null,
      ]);
    } catch (error) {
      console.error(error);
      const notice = byId('contact-load-error');
      form.hidden = true;
      notice.hidden = false;
      notice.textContent = errorTexts.dataset.loadError;
      return;
    }
    globalThis.$altcha.algorithms.set(ALGORITHM, () => new Worker(altchaWorker));
    widget = document.createElement('altcha-widget');
    widget.setAttribute('challenge', '/api/contact/challenge');
    widget.setAttribute('language', german ? 'de' : 'en');
    widget.addEventListener('statechange', ({ detail }) => setCaptcha(detail.state, detail.payload));
    captchaBox.replaceChildren(widget);
  })();
  return loading;
}

// --- Send ---

function showError(text) {
  errorBox.textContent = text ?? '';
  errorBox.hidden = !text;
}

/** Text for an error answer {"errorKey", "msg", "params"?}; an unknown key shows the English "msg". */
function errorText(key, fallback, params = {}) {
  const text = [...errorTexts.content.children].find((entry) => entry.dataset.key === key);
  return text
    ? text.textContent.replace(/\{(\w+)\}/g, (_, param) =>
        typeof params[param] === 'number'
          ? params[param].toLocaleString(document.documentElement.lang)
          : (params[param] ?? ''),
      )
    : fallback;
}

/** Sends the form. Returns null, or the error text. */
async function send() {
  let response;
  try {
    response = await fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: type(),
        name: name.value.trim(),
        email: email.value.trim(),
        message: message.value.trim(),
        altcha: captchaPayload,
      }),
    });
  } catch {
    return errorText('network');
  }
  if (response.ok) {
    return null;
  }
  const body = await response.json().catch(() => null);
  return body?.msg
    ? errorText(body.errorKey, body.msg, body.params ?? undefined)
    : errorText('generic');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending) {
    return;
  }
  allFields.forEach((field) => {
    touched.add(field);
    showProblem(field);
  });
  const invalid = allFields.find(problem);
  if (invalid) {
    invalid.focus();
    return;
  }
  if (captchaPayload === null) {
    return;
  }
  sending = true;
  showError(null);
  const request = send(); // reads the fields before they are disabled
  fields.disabled = true;
  form.classList.add('is-sending');
  const error = await request;
  sending = false;
  fields.disabled = false;
  form.classList.remove('is-sending');
  resetCaptcha();
  if (error === null) {
    form.hidden = true;
    sent.hidden = false;
    sent.focus();
  } else {
    showError(error);
    // The send button is disabled now: keep the keyboard focus in the form.
    captchaBox.querySelector('input[type=checkbox]')?.focus();
  }
});

byId('contact-another').addEventListener('click', () => {
  resetForm(type());
  message.focus();
});

// --- Start ---

function goToContact(behavior) {
  section.scrollIntoView({ behavior });
}

function start() {
  byId('contact-no-script').hidden = true;
  if (!window.isSecureContext) {
    byId('contact-needs-https').hidden = false; // the captcha needs WebCrypto
    return;
  }
  form.hidden = false;
  let urlType = typeFromUrl();
  setType(urlType);
  updateCounter();
  setCaptcha('unverified');

  for (const link of document.querySelectorAll('a[data-request-login]')) {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      if (link.href !== location.href) {
        history.pushState(null, '', link.href);
      }
      urlType = 'login';
      selectType('login');
      loadCaptcha();
      goToContact(matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
      byId('contact-title').focus({ preventScroll: true });
    });
  }

  // Back and forward: the type follows the address, but only if it changes.
  addEventListener('popstate', () => {
    if (typeFromUrl() !== urlType) {
      urlType = typeFromUrl();
      selectType(urlType);
    }
  });

  if (location.hash === '#contact' || urlType === 'login') {
    loadCaptcha();
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          loadCaptcha();
        }
      },
      { rootMargin: LOAD_DISTANCE },
    );
    observer.observe(section);
  }
}

start();
if (location.hash === '#contact') {
  // The page was too short for the target before the form was visible.
  goToContact('auto');
}
