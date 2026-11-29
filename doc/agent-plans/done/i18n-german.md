# German UI (i18n, second language)

**Ticket/Source:** none (idea of the developer, 2026-11-29)
**Branch:** none (work on `main`, developer decision)
**Status:** done (reviewed 2026-11-29)

## Goal

The UI is English only today, but all texts are already marked for Angular i18n. This feature adds German as a
second UI language. The language of a signed-in user comes from an own profile setting; if the user did not set
one, it comes from the browser language preference. The login page always uses the browser preference. Server
error messages are also shown in the user's language: the backend sends a stable error key, the frontend maps it
to a translated text.

Supported languages: **English** (`en`; covers all `en-*` browser locales, e.g. `en-US`, `en-GB`) and
**German** (`de`; covers all `de-*` browser locales, e.g. `de-DE`, `de-CH`). Other browser languages → English.

## Scope

**In scope:**
- Runtime translation of the Angular SPA (one bundle, German translations loaded before bootstrap).
- One German translation file in Swiss spelling (`ss`, never `ß`).
- Date/number formats: language `en` → locale `en-US`, language `de` → locale `de-CH`.
- New user setting `users.language` (`en` | `de` | NULL = browser default) with API for the own profile and for
  admins.
- Profile page card "Language"; admin users table column and create/edit dialog field.
- Login, logout and session expiry (401) always do a full page reload.
- Backend error responses with a stable `errorKey`, the English `msg` and optional `params`; frontend texts per
  key.
- Docs update (`doc/architecture.md`, `doc/development.md`).

**Out of scope:** language selector on the login page, a committed key-check script or make target, German
README/docs, other languages, separate `de` (ß) and `de-CH` (ss) files, browser-region date formats (e.g.
`de-AT`, `en-GB`), language option for the CLI `collageomat user add`, Angular build-time i18n
(`ng build --localize`).

## Rough Architecture / Concept

- **Runtime translation, one bundle.** `frontend/src/main.ts` resolves the language **before**
  `bootstrapApplication`: it calls `GET /api/auth/me` with `fetch` (401 = not signed in). Language =
  `user.language` if set, else the first entry of `navigator.languages` whose primary subtag is `en` or `de`,
  else `en`. For `de` it lazy-imports `src/locale/messages.de.json` (becomes a hashed chunk → no stale cache),
  calls `loadTranslations()` from `@angular/localize`, registers the Angular locale data `de-CH`
  (`@angular/common/locales/de-CH`, also lazy) and sets `$localize.locale = 'de-CH'`. `LOCALE_ID` is provided
  as `de-CH` or `en-US`. `<html lang>` is set to `de` / `en`. The user from that `/me` call is handed to
  `AuthService` (no second `/me` call). A missing translation falls back to the English source text (Angular
  default: console warning). A language change always needs a page reload.
  *Why:* one artifact, no change to the Go server, Makefile or Dockerfile, `ng serve` works with both languages.
- **Full page reload** after login (to the target route), after logout (to `/login`) and on a session 401 in
  `auth.interceptor.ts` (to `/login?returnUrl=...`), with `location.assign(...)`. *Why:* simple and always
  correct: the new page load resolves the language again (login page = browser language, after login = user
  setting). No check "did the language change".
- **Backend setting:** column `users.language` (nullable text, `en` | `de`), field `Language *string` on
  `auth.User` (`backend/internal/auth/models.go`); AutoMigrate adds the column (existing users: NULL = browser
  default). `language` (`"en"` | `"de"` | `null`) in the user DTO `auth.UserResponse` and in the admin DTO.
- **Error body:** every API error is `{"errorKey": "<domain>.<key>", "msg": "<English text>", "params": {...}}`
  (`params` optional; the old key `error` is removed). `errorKey` is a stable string, independent of the HTTP
  status. Numbers in `params` are raw (e.g. bytes), so the frontend formats them in the locale. The frontend
  maps `errorKey` → `$localize` text; an unknown key shows `msg`.
  - User-reachable errors get an own key and a German text (login, password, quota, admin rules, connector
    forms, upload/image, Google sign-in/selection, upstream "cannot be reached"/"refused").
  - Technical errors (malformed requests the UI never sends, e.g. "photos must be a list", "invalid thumbnail
    key", "page must be a number") share generic keys (e.g. `request.invalid`, `notFound`, `internal`,
    `request.tooLarge`, `request.unauthorized`, `request.forbidden`) with one generic German text each; the
    English detail stays in `msg`.
  - Third-party detail texts (wrapped Immich/Synology/Google error text, e.g. `dial tcp ... refused`) go into
    the param `detail` and stay raw (untranslated) inside the translated sentence.

## Context for a new agent

- **Sources read:**
  - `AGENTS.md`: no commits unless asked; no automated tests — verify with `go build ./... && go vet ./...`
    (in `backend/`) and `npx ng build` (in `frontend/`), then give manual test steps; follow
    `doc/architecture.md`; no new libraries without approval; all UI texts English and marked for i18n
    (`i18n="@@<feature>.<key>"`, `$localize`); plans in `doc/agent-plans/`, move to `done/` when finished.
  - `doc/architecture.md`: layering (only `store.go` uses `*gorm.DB`; services return `apperr` errors;
    cross-domain only via consumer-declared interfaces wired in `backend/cmd/collageomat/main.go`; frontend:
    only `core/api` uses `HttpClient`, page components hold state). Frontend section says "UI language English,
    all texts marked for i18n (build-time Angular i18n, source locale `en`)" — must be updated.
  - Developer memory: the developer allowed "all steps without review stops, sub-agents, test at the end" for
    this feature; the plan stays `in progress` (not moved to `done/`) until the developer's live test.
- **State of i18n before this feature:** `frontend/angular.json` has `"i18n": {"sourceLocale": "en"}` and the
  polyfill `@angular/localize/init`; `frontend/src/main.ts` has `/// <reference types="@angular/localize" />`.
  ~318 `i18n="@@..."` attributes and ~144 `$localize` calls. No translation file, no `locales` config, no
  `LOCALE_ID`. `DatePipe` is used in `features/collages/collages.page.html` (`'medium'`),
  `features/admin/users/admin-users.page.html` (`'mediumDate'`), `features/profile/profile.page.html`
  (`'longDate'`). `Intl.NumberFormat($localize.locale ?? 'en', ...)` in `core/models/collage.ts` and
  `shared/storage-size.ts`. No MatPaginator/MatSort/MatDatepicker (no Material intl texts).
- **Key files and directories:**
  - `backend/internal/auth/models.go` — `User` model (add `Language *string`).
  - `backend/internal/auth/handler.go` — login/logout/me, `UserResponse`, `NewUserResponse`, `RequireAuth`,
    `msgInvalidLogin`, `blockedLoginMessage`.
  - `backend/internal/auth/passwordchange.go` — password change errors.
  - `backend/internal/profile/{handler,service,store,model}.go` — `/api/profile/...` (add language endpoint).
  - `backend/internal/admin/{handler,service,store}.go` — admin user DTO, create, PATCH update.
  - `backend/internal/apperr/apperr.go` — `Validation`, `Conflict`, `TooManyRequests`, `Upstream`,
    `ErrNotFound`, `ErrTooLarge`.
  - `backend/internal/httpapi/errors.go` (`WriteServiceError`, `PathID`), `json.go` (`WriteError`,
    `DecodeJSON`), `middleware.go`, `router.go` — error responses.
  - All `apperr.*(` and `httpapi.WriteError(` call sites: `grep -rn -E "apperr\.(Validation|Conflict|TooManyRequests|Upstream)\(|WriteError\(" backend/internal backend/cmd`
    (settings, auth, admin, imaging, profile, connector, connector/{immich,synology,googlephotos}, quota,
    photo, collage). Also client error types whose text reaches the user (e.g. Synology `APIError`, Google
    `unreachableMessage`).
  - `backend/cmd/collageomat/main.go` — composition root, `models()` (AutoMigrate).
  - `frontend/src/main.ts`, `frontend/src/app/app.config.ts` — bootstrap, providers.
  - `frontend/src/app/core/auth.service.ts` (`ensureLoaded`, `loadMe`, `login`, `logout`, `setUser`),
    `core/auth.interceptor.ts` (401 → login), `core/auth.guard.ts`, `core/api/auth.api.ts`,
    `core/api/profile.api.ts`, `core/api/admin.api.ts`, `core/models/user.ts`.
  - `frontend/src/app/features/login/login.page.ts` — login (navigates after login today).
  - `frontend/src/app/layout/app-shell.{ts,html}` — logout menu entry.
  - `frontend/src/app/features/profile/profile.page.{ts,html,scss}` — profile cards.
  - `frontend/src/app/features/admin/users/` — `admin-users.page.*`, `user-create-dialog.ts`,
    `user-edit-dialog.ts`, `storage-limit.ts` (pattern for "own value or default").
  - `frontend/src/app/shared/error-message.ts` — `errorMessage(err, fallback?)` reads `err.error.error` today.
  - `frontend/src/app/shared/storage-size.ts` — byte formatting (GB, 1 GB = 10⁹ bytes).
- **Existing patterns to follow:** domain package layout `backend/internal/collage/`; nullable "own value or
  server default" field: `users.max_storage_bytes` / admin `maxStorageBytes` (required in PATCH, `null` =
  default; optional in create); profile endpoint + DTO return: `PUT /api/profile/avatar` → user DTO.
- **Commands:**
  - `cd backend && go build ./... && go vet ./...`
  - `cd frontend && npx ng build`
  - Extract source messages: `cd frontend && npx ng extract-i18n --format json --output-path src/locale`
    (writes `src/locale/messages.json`, format `{"locale": "en", "translations": {"<id>": "<text>"}}`).
  - Dev: host `make dev-up && make dev-shell`; container `make backend-run` (:8080) and `make frontend-serve`
    (http://localhost:4200, proxies `/api`).
- **Environment / prerequisites:** dev container (Go + Node + make). A local test user (`make user-add` or
  `collageomat user add`). Browser language can be changed in the browser settings (or DevTools → Sensors →
  Locale) for the tests.
- **Domain terms:** *language setting* = `users.language` (`en` | `de` | NULL); *browser default* = NULL, the
  language comes from `navigator.languages`; *format locale* = `en-US` / `de-CH` used for `LOCALE_ID`,
  `DatePipe`, `Intl.NumberFormat`; *errorKey* = stable string key of an API error.
- **External references:**
  - Angular `loadTranslations` (runtime translations for `$localize`):
    https://angular.dev/api/localize/loadTranslations (Angular 22, project uses `@angular/localize` ^22.2.5).
  - Angular i18n guide (extract, JSON format, locale data): https://angular.dev/guide/i18n

## Decision log

- **Translation method:** runtime `loadTranslations()` before bootstrap, one bundle, page reload on change. —
  *Rationale:* no Go/Makefile/Dockerfile change, `ng serve` with both languages. *Rejected:* build-time
  `ng build --localize` (two bundles, server must pick the bundle, `ng serve` only one locale).
- **Server error messages:** translated via stable error keys, frontend maps them. — *Rationale:* the frontend
  owns all texts and the language; the backend stays language-free. *Rejected:* leave English (mixed UI); Go
  message catalog with Accept-Language/user setting (texts in two places).
- **Error body:** `{"errorKey", "msg", "params"}`; key `error` removed; the developer chose the name `errorKey`
  (not `code`, because `code` implies a number). Unknown key → frontend shows `msg`. Own keys for
  user-reachable errors, generic keys for technical errors, third-party detail raw in param `detail`.
  *Rejected:* an own key for every one of the ~130 sites.
- **German spelling:** one file `messages.de.json` for `de` and `de-CH`, Swiss spelling `ss` (no `ß`). —
  *Rejected:* standard `ß`; two files.
- **Formats:** `en` → `en-US`, `de` → `de-CH` (fixed). — *Rejected:* `de-DE`; browser region.
- **Browser detection:** first entry of `navigator.languages` with primary subtag `en` or `de` wins; none →
  `en`. Example `['fr-CH', 'de-CH', 'en']` → `de`. *Rejected:* only `navigator.language`.
- **Setting UI:** profile page card "Language", `mat-select` with "Browser default (currently: <language>)",
  "English", "Deutsch" (language names in their own language); a change saves at once
  (`PUT /api/profile/language`) and reloads the page. No Save button. *Rejected:* extra toolbar sub-menu;
  Save button.
- **Login/logout/401:** always a full page reload (no language check). — *Rationale:* developer wanted it
  simple.
- **Admin:** admins see the language setting in the users table and can set it in the create and edit
  dialogs (create: optional, missing/`null` = browser default; PATCH: required like `maxStorageBytes`,
  `null` = browser default).
- **Scope:** login-page language selector, committed key-check script, German docs: out of scope.
- **Testing:** no automated tests (project rule).
- **Accepted as implemented (developer approval 2026-11-29):** German form of address "du"; "Masonry" →
  "Mauerwerk"; extra rule "Remove IDs that no longer exist" in `doc/development.md`; profile hint "The page
  reloads after a change."; generic error keys show one generic sentence (no English technical detail).
- **Review mode:** developer allowed all steps without review stops, run in sub-agents; plan stays
  `in progress` until the developer's live test.
- **User-visible backend texts outside error bodies (found in step 4):** the connector test result
  (`TestResult.Error`) and the Google Photos pick status `error` message get `errorKey` + `params` next to
  the English text (same keys as the error bodies); the frontend maps them like error bodies (step 5). The
  server-rendered OAuth callback HTML failure page (Google popup) stays English. — *Developer decision
  2026-11-29.* *Rejected:* Accept-Language text table in Go for the OAuth page; leave all English.

## Testing strategy

No automated tests, manual review only. After each step: `cd backend && go build ./... && go vet ./...` and
`cd frontend && npx ng build`. The developer tests live at the end with the manual test steps.

## Steps

### Step 1 — Backend language setting
- **Status:** done (reviewed 2026-11-29)
- **What:** `auth.User.Language *string` (column `language`, nullable); `language` in `auth.UserResponse`
  (login, `/me`, avatar responses) and in the admin user DTO. New `PUT /api/profile/language` body
  `{"language": "en" | "de" | null}` → 200 with the user DTO; other values → 400. Admin create: optional
  `language` (missing/`null` = browser default); admin PATCH: `language` required (`"en"`, `"de"` or `null`),
  like `maxStorageBytes`. Allowed values in one place (no duplicates). Docs are updated in step 7.
- **Acceptance criteria:** build + vet OK; `curl` with session cookie: `/api/auth/me` has `"language": null`;
  `PUT /api/profile/language {"language":"de"}` → DTO with `"de"`; `{"language":"fr"}` → 400; admin PATCH
  without `language` → 400, with `null` → OK; existing DB migrates (column added, users NULL).
- **Notes:**
  - Verification: `cd backend && go build ./... && go vet ./...` OK. The curl acceptance tests are part of
    the developer's live test (not run by the agent).
  - **Allowed values, one place:** new file `backend/internal/auth/language.go`: constants
    `auth.LanguageEnglish = "en"`, `auth.LanguageGerman = "de"`, `auth.SupportedLanguages() []string` (new
    slice per call, no mutable package state), `auth.ValidateLanguage(language *string) error` (nil = valid;
    else `apperr.Validation("language must be one of en, de or null")` → 400). Used by profile and admin.
  - **Model:** `auth.User.Language *string` with tag `gorm:"size:8"` (column `language`, nullable);
    AutoMigrate adds it (existing rows NULL). `RequireAuth` loads the full users row, so `/me` has it.
  - **User DTO:** `auth.UserResponse.Language *string` (`json:"language"`), set in `auth.NewUserResponse`
    (login, `GET /api/auth/me`, avatar PUT/DELETE, language PUT).
  - **Generic nullable request field:** new `httpapi.Nullable[T]` in `backend/internal/httpapi/json.go`
    (`Set bool`, `Value *T`; tells a missing field from `null`). It replaces the old private
    `admin.nullableInt64` (deviation: small refactor, so that no second copy is needed for `language`).
  - **Profile:** `PUT /api/profile/language`, body `{"language": "en" | "de" | null}` (field required;
    missing → 400 `"language is required"`; other value → 400) → 200 with the user DTO (built from the
    updated row, not from the stale context user). Code: `profile.Handler.setLanguage`,
    `profile.Service.SetLanguage(ctx, userID, language *string) (*auth.User, error)`, `Store.SetLanguage`
    / `GormStore.SetLanguage` (updates `users.language` + `updated_at`, then reloads the row; 0 rows →
    `apperr.ErrNotFound`). `profile/service.go` and `store.go` now import `auth`.
  - **Admin:** `userResponse.Language` (`json:"language"`, `"en"`/`"de"`/`null`) in list, create, PATCH
    results (`UserSummary` embeds `auth.User`, so no new summary field). Create: optional `language`
    (`*string`, missing/null = browser default); `Service.CreateUser(ctx, username, password, isAdmin,
    maxStorageBytes, language *string)`. PATCH: `language` required (`httpapi.Nullable[string]`); missing →
    400 `"isAdmin, isActive, maxStorageBytes and language are required"`. `admin.Update.Language *string`.
    `Store.UpdateUser` signature changed to `UpdateUser(ctx, id, upd UserUpdate)` with the new struct
    `admin.UserUpdate{IsAdmin, IsActive, MaxStorageBytes, Language, PasswordHash}` (too many positional
    params otherwise); the map update writes `language` (NULL for nil). An admin may change the own language.
  - Not changed: CLI `collageomat user add` (out of scope; new users have NULL), docs (step 7).
  - For step 4: new error sites from this step: `auth.ValidateLanguage` (validation), profile handler
    `"language is required"` (WriteError 400), admin PATCH required-fields message (WriteError 400).

### Step 2 — Frontend i18n bootstrap
- **Status:** done (reviewed 2026-11-29)
- **What:** `frontend/src/app/core/i18n/` with: supported languages, browser detection (rule above), resolve
  (`user.language ?? browser ?? 'en'`), format locale map (`en`→`en-US`, `de`→`de-CH`), loader (lazy import
  `src/locale/messages.de.json` → `loadTranslations(json.translations)`, lazy locale data `de-CH` →
  `registerLocaleData`, `$localize.locale`, `<html lang>`). `main.ts`: `fetch('/api/auth/me')` (credentials
  same-origin; 401 or error = no user), resolve, load, bootstrap with `LOCALE_ID` and the initial user for
  `AuthService` (an injection token; `ensureLoaded` uses it, no second `/me`). `User.language` in
  `core/models/user.ts`. Full page reload: login page after success → `location.assign(<returnUrl or
  /collages>)`; logout → `location.assign('/login')`; `auth.interceptor.ts` 401 →
  `location.assign('/login?returnUrl=...')`. Extract `src/locale/messages.json`; create
  `src/locale/messages.de.json` (same JSON format, `"locale": "de"`) with a few entries (login page, toolbar)
  to prove the mechanism. tsconfig `resolveJsonModule` if needed.
- **Acceptance criteria:** build OK; browser language German → login page German (the translated entries),
  dates/numbers in `de-CH` format; English browser → English; login and logout reload the page.
- **Notes:**
  - Verification: `cd frontend && npx ng build` OK. Build output has own lazy chunks for the German
    messages (~0.9 kB, contains the German texts) and for the `de-CH` locale data; neither is in `main-*.js`.
    The browser acceptance tests are part of the developer's live test.
  - **`frontend/src/app/core/i18n/languages.ts`** (the one place for the language list; comment says it must
    match `backend/internal/auth/language.go`): `SUPPORTED_LANGUAGES = ['en', 'de'] as const`, type
    `Language`, `DEFAULT_LANGUAGE = 'en'`, `FORMAT_LOCALES` (`en`→`en-US`, `de`→`de-CH`),
    `isLanguage(value)`, `browserLanguage(locales = navigator.languages)` (first entry with primary subtag
    `en`/`de`, else `null`), `resolveLanguage(userLanguage)` (user setting → browser → `en`).
  - **`frontend/src/app/core/i18n/load-language.ts`**: `loadLanguage(language): Promise<string>`; for `de`
    lazy `import('../../../locale/messages.de.json')` + `import('@angular/common/locales/de-CH')` →
    `loadTranslations(json.translations)` + `registerLocaleData(data, 'de-CH')`; always sets
    `$localize.locale` to the format locale (`en-US` / `de-CH`) and `<html lang>` to `en` / `de`; returns
    the format locale. No tsconfig change needed (`module: preserve` already allows JSON imports).
  - **`frontend/src/app/core/initial-user.ts`**: injection token `INITIAL_USER: InjectionToken<User | null |
    undefined>` (`providedIn: 'root'`, default factory `undefined` = unknown) and `fetchInitialUser()` (plain
    `fetch('/api/auth/me', {credentials: 'same-origin'})`; 401 or any error → `null`; no `HttpClient`, so
    no interceptor and no reload loop at bootstrap).
  - **`frontend/src/main.ts`**: `start()` = `fetchInitialUser()` → `loadLanguage(resolveLanguage(user?.language))`
    → **dynamic** `import('./app/app.config')` and `import('./app/app')` → `bootstrapApplication` with
    `mergeApplicationConfig(appConfig, {providers: [LOCALE_ID = format locale, INITIAL_USER = user]})`.
    Deviation: app code is imported dynamically (not statically) so that module-level `$localize` constants
    are evaluated after `loadTranslations` (`app-config` is now a lazy chunk). Rule: static imports in
    `main.ts` must stay free of `$localize`.
  - **`AuthService`** (`core/auth.service.ts`): starts with `inject(INITIAL_USER) ?? null`; if the token is
    not `undefined`, `loaded` is already resolved, so `ensureLoaded()` does not call `/me`. `loadMe()` stays
    as fallback (token not provided). `User.language: string | null` added in `core/models/user.ts`.
  - **Full page reloads:** `LoginPage.submit()` → `location.assign(this.returnUrl())` (returnUrl rules
    unchanged; default `/`, which redirects to `/collages`; deviation from "/collages" in the plan text, same
    result); `Router` removed from `LoginPage`. `AppShell.logout()` → `location.assign('/login')`; `Router`
    removed. `authInterceptor` 401 → `auth.clearUser()` + `location.assign('/login?returnUrl=<encoded
    router.url>')`; `/api/auth/logout` added to `IGNORED_URLS` (with `/me`, `/login`); no reload if
    `router.url` starts with `/login`; a module flag `reloading` prevents more reloads from parallel 401s.
    Known limit: a backend that answers `/me` with 200 but other calls with 401 would loop (as before, now
    with reloads).
  - **Translations:** `frontend/src/locale/messages.json` created with
    `npx ng extract-i18n --format json --output-path src/locale` (566 messages). New
    `frontend/src/locale/messages.de.json` (`"locale": "de"`) with only `appName`, `login.*` (9 IDs) and
    `toolbar.*` (8 IDs); placeholders checked equal to the source; no `ß`. Leading/trailing spaces of the
    source texts (e.g. `" Collages "`) are kept. `messages.json` is the extraction output (re-create it in
    step 6; it is not used at runtime).
  - No new UI texts in this step. Step 3 can set the language and then `location.reload()`: `main.ts`
    resolves it again from the `/me` response.

### Step 3 — Language UI (profile, admin)
- **Status:** done (reviewed 2026-11-29)
- **What:** `ProfileApi.setLanguage(language)`; profile card "Language" with `mat-select` (Browser default
  (currently: English/Deutsch) / English / Deutsch); a change calls the API, then `location.reload()`; error →
  notification. Admin: `AdminApi` DTOs with `language`; users table column "Language" (Browser default /
  English / Deutsch); create and edit dialogs get a language select (default: Browser default). All texts
  English + i18n IDs.
- **Acceptance criteria:** build OK; select "Deutsch" → reload → UI uses German entries; "Browser default" →
  browser language; admin sees and changes the language of a user.
- **Notes:**
  - Verification: `cd frontend && npx ng build` OK (no warnings, no style budget warning). The browser
    acceptance tests are part of the developer's live test.
  - **Language names, one place:** `core/i18n/languages.ts` has a private `LANGUAGE_NAMES` map and
    `languageName(language)` (`English`, `Deutsch`; in the language itself, not translated, no i18n ID).
  - **Types:** `User.language` is now `Language | null` (`core/models/user.ts`). Admin DTOs
    (`core/models/admin.ts`): `AdminUser` inherits it from `User`; `CreateUserRequest.language?: Language |
    null` (optional); `UpdateUserRequest.language: Language | null` (required, sent always).
  - **API:** `ProfileApi.setLanguage(language: Language | null): Observable<User>` →
    `PUT /api/profile/language` body `{language}`.
  - **Profile** (`features/profile/profile.page.{ts,html,scss}`): new card "Language" between "Avatar" and
    "Change password". `mat-select` with `[canSelectNullableOptions]="true"` (so the `null` option "Browser
    default" can be selected and shown), value = `linkedSignal` of `auth.currentUser().language`. The
    "currently" name = `languageName(resolveLanguage(null))` (browser preference, else English). A change →
    `setLanguage` → `location.reload()`; while saving the select is disabled (stays disabled until the
    reload); on error the signal goes back to the old value and a notification shows
    `errorMessage(err, fallback)`. Hint text under the select: "The page reloads after a change."
  - **Admin** (`features/admin/users/`): new file `user-language.ts` with `LANGUAGE_OPTIONS` (`[null,
    ...SUPPORTED_LANGUAGES]`) and `userLanguageLabel(language)` ("Browser default" via `$localize`, else
    `languageName`). Users table: new column `language` (between "Storage" and the actions). Create dialog:
    select after the storage limit (default `null`), sends `language`. Edit dialog: select after the storage
    limit (start value = user's setting, also for the own account), sends `language` always.
  - **New i18n IDs** (English only; German comes in step 6): `profile.language.title` ("Language"),
    `profile.language.label` ("UI language"), `profile.language.browserDefault` ("Browser default
    (currently: {$INTERPOLATION})"), `profile.language.hint`, `profile.language.error` (`$localize`),
    `admin.users.column.language` ("Language"), `admin.user.language` ("Language", dialog label),
    `admin.user.languageDefault` ("Browser default", `$localize`).
  - Deviations: profile hint text added (not in the plan text). Existing components keep their change
    detection (they are not `OnPush` today; not changed in this step).

### Step 4 — Backend error keys
- **Status:** done (reviewed 2026-11-29)
- **What:** `apperr` constructors take an `errorKey` and optional params (e.g. `apperr.Validation(key,
  params, format, args...)` or a small params type — choose a clear signature, document it); `ErrNotFound`,
  `ErrTooLarge`, internal etc. map to generic keys. `httpapi.WriteError(w, status, errorKey, msg)` (and a
  variant with params) writes `{"errorKey", "msg", "params"}` (no `params` if empty). Go through every call
  site (grep in *Context*): own keys for user-reachable errors, generic keys for technical ones; Google/Immich/
  Synology detail as param `detail`; quota bytes as raw numbers; login block minutes as number. Keep the
  English `msg` texts unchanged. Frontend `errorMessage()` reads `msg` instead of `error` (UI stays English);
  fix comments that mention the `error` key. Write the list of all keys with their params into the plan Notes
  (input for step 5).
- **Acceptance criteria:** build + vet OK; wrong login → 401 `{"errorKey":"auth.invalidLogin","msg":...}`;
  quota error has raw byte params; the UI shows the same English messages as before.
- **Notes:**
  - Verification: `cd backend && go build ./... && go vet ./...` OK; `cd frontend && npx ng build` OK. Grep
    check: no `apperr.Validation/Conflict/TooManyRequests/Upstream(` call and no `WriteError(` call without a
    key remains. The curl/UI acceptance tests are part of the developer's live test.
  - **Error body** (`httpapi.ErrorResponse`): `{"errorKey": "<key>", "msg": "<English>", "params": {...}}`;
    `params` omitted when empty (`omitempty`). The key `error` is gone.
  - **`apperr` signatures** (documented in the package comment of `backend/internal/apperr/apperr.go`):
    - `type Params map[string]any`; `type Detail struct{ Key, Message string; Params Params }`.
    - `Validation(key string, params Params, format string, args ...any) error` (400),
      `Conflict(...)` (409, matches `ErrConflict`), `TooManyRequests(...)` (429, matches
      `ErrTooManyRequests`), `Upstream(...)` (502; `%w` wraps) — all the same shape; `params` may be `nil`.
    - `WithKey(key string, params Params, err error) error` — gives a client error (e.g. of the Immich /
      Synology / Google client) a key; no status of its own; message = `err.Error()`; unwraps to `err`.
    - `UpstreamFrom(err error) error` — marks a client error as upstream, same message; key/params from the
      outermost keyed error in the chain (`DetailOf`), else `upstream` with param `detail` = `err.Error()`.
    - `DetailOf(err) (Detail, bool)`; `AsConflict` / `AsTooManyRequests` now return `(Detail, bool)`;
      `ValidationError` and `UpstreamError` embed `Detail` (`v.Message`, `v.Key`, `v.Params`).
    - Generic key constants: `apperr.KeyInvalidRequest`, `KeyInvalidJSON`, `KeyUnsupportedMediaType`,
      `KeyTooLarge`, `KeyNotFound`, `KeyConflict`, `KeyTooManyRequests`, `KeyUpstream`, `KeyInternal`,
      `KeyUnauthorized`, `KeyForbidden`.
  - **`httpapi`**: `WriteError(w, status, errorKey, message string)`,
    `WriteErrorParams(w, status, errorKey, message string, params apperr.Params)`. `WriteServiceError` writes
    the `Detail` of validation/conflict/429/upstream errors; sentinels map to generic keys (table).
  - **Client error mapping:** Immich client: `apperr.WithKey` on `StatusError` / unreachable / not-JSON;
    Synology and Google services' `upstream(err)` map `*APIError` / `*StatusError` with an `errorKey()`
    method, else `apperr.UpstreamFrom`. `auth.ValidatePassword` and `auth.NormalizeUsername` now return
    `apperr.Validation` errors directly (same text; CLI output unchanged); callers no longer re-wrap.
    `imaging.ErrUnreadable/ErrTypeMismatch/ErrNoPixelSize(…, upstream bool)` share the `image.*` keys between
    upload (400) and import (502). `photo.importAssetFailed` nests the reason (see table).
  - **Not covered (no API error body, stay English):** Google pick status `error` text in the pick DTO
    (`msgSigninExpired`, `msgSigninTimeout`, `msgPickerTimeout`, `msgPickerExpired`, `"Sign-in failed: <reason>."`)
    and the OAuth callback HTML failure page; connector test result `error` string (`TestResult.Error`, 200
    response); `web.go` plain-text 404/405 outside `/api`. Avatar/upload too large → sentinel `ErrTooLarge` →
    generic `request.tooLarge` (message "request body too large", as before).
  - **All error keys** (116: 11 generic + 105 own). Params are JSON numbers unless marked string. `{x}` in
    the message = param `x`; `<…>` = text built from params as noted.

    Generic keys:

    | errorKey | HTTP | params | English msg | where |
    |---|---|---|---|---|
    | `request.invalid` | 400 | — | many technical texts (e.g. "invalid id", "page must be a number", "photos must be a list", "language is required", "isAdmin, isActive, maxStorageBytes and language are required", "config is required", "connector 3 is not an Immich connector") | `httpapi.PathID`, collage/photo/connector services, Immich/Synology/Google kind+service+handler, admin/profile handlers |
    | `request.invalidJson` | 400 | — | invalid JSON body | `httpapi.DecodeJSON` |
    | `request.unsupportedMediaType` | 415 | — | Content-Type must be application/json | `httpapi.RequireJSON` |
    | `request.tooLarge` | 413 | — | request body too large | `httpapi.DecodeJSON`, `WriteServiceError` (`ErrTooLarge`, `MaxBytesError`; avatar/photo upload too large) |
    | `notFound` | 404 | — | not found | `WriteServiceError` (`ErrNotFound`), router unknown `/api/` path |
    | `conflict` | 409 | — | conflict | `WriteServiceError` (plain `ErrConflict`) |
    | `tooManyRequests` | 429 | — | too many requests | `WriteServiceError` (plain `ErrTooManyRequests`; unused today) |
    | `upstream` | 502 | `detail` (string) | {detail} (raw client text) | `apperr.UpstreamFrom` without keyed cause (decode errors etc. of Immich/Synology/Google clients) |
    | `internal` | 500 | — | internal server error | `WriteServiceError`, `httpapi.Recover`, auth handler |
    | `auth.unauthorized` | 401 | — | unauthorized | `auth.RequireAuth`, `RequireAdmin` |
    | `auth.forbidden` | 403 | — | forbidden | `auth.RequireAdmin` |

    Own keys:

    | errorKey | HTTP | params | English msg | where |
    |---|---|---|---|---|
    | `auth.invalidLogin` | 401 | — | invalid username or password | `auth/handler.go` login |
    | `auth.loginBlocked` | 429 | `minutes` | Too many failed logins. Try again in {minutes} minutes. | `auth/handler.go` (`blockedLoginError`; login + password change) |
    | `auth.wrongCurrentPassword` | 400 | — | current password is wrong | `auth/passwordchange.go` |
    | `auth.passwordTooShort` | 400 | `min` | password must be at least {min} characters | `auth/password.go` (password change, admin create/update) |
    | `auth.passwordTooLong` | 400 | `max` | password must be at most {max} bytes | `auth/password.go` |
    | `auth.usernameEmpty` | 400 | — | username must not be empty | `auth/password.go` (admin create) |
    | `auth.usernameTooLong` | 400 | `max` | username must be at most {max} characters | `auth/password.go` |
    | `auth.languageInvalid` | 400 | `allowed` (string, "en, de") | language must be one of {allowed} or null | `auth/language.go` (profile, admin) |
    | `admin.selfAdmin` | 409 | — | you cannot change your own admin role | `admin/service.go` |
    | `admin.selfActive` | 409 | — | you cannot deactivate your own account | `admin/service.go` |
    | `admin.selfPassword` | 409 | — | you cannot set your own password here; use the Profile page | `admin/service.go` |
    | `admin.selfDelete` | 409 | — | you cannot delete your own account | `admin/service.go` |
    | `admin.lastAdmin` | 409 | — | at least one active admin must remain | `admin/service.go` |
    | `admin.usernameTaken` | 409 | `username` (string) | username "{username}" is already taken (Go `%q`) | `admin/service.go` |
    | `admin.maxStorageNegative` | 400 | — | maxStorageBytes must be 0 (unlimited) or more | `admin/service.go` |
    | `settings.maxUserStorageNegative` | 400 | — | maxUserStorageBytes must be 0 (unlimited) or more | `settings/service.go` |
    | `quota.full` | 409 | `usedBytes`, `limitBytes` (int64) | storage limit reached: <used> of <limit> used | `quota/service.go` `FullError` |
    | `quota.photo` | 409 | `usedBytes`, `limitBytes`, `neededBytes` (int64) | storage limit reached: <used> of <limit> used, the photo needs <needed> | `quota/service.go` `PhotoError` |
    | `quota.copy` | 409 | `usedBytes`, `limitBytes`, `neededBytes` (int64) | storage limit reached: <used> of <limit> used, the copy needs <needed> | `quota/service.go` `CopyError` |
    | `collage.nameRequired` | 400 | — | name is required | `collage/service.go` |
    | `collage.nameTooLong` | 400 | `max` | name must be at most {max} characters | `collage/service.go` |
    | `connector.nameRequired` | 400 | — | name is required | `connector/service.go` |
    | `connector.nameTooLong` | 400 | `max` | name must be at most {max} characters | `connector/service.go` |
    | `upload.empty` | 400 | — | the uploaded file is empty | `photo/service.go`, `profile/service.go` |
    | `image.unsupported` | 400 / 502 | — | unsupported image format; use JPEG, PNG or WebP | `imaging/imaging.go` |
    | `image.unreadable` | 400 / 502 | `detail` (string) | unreadable image: {detail} | `imaging/imaging.go`, `photo/preview.go` (502), `photo/process.go` (502) |
    | `image.typeMismatch` | 400 / 502 | `decoded` (string, e.g. "png"), `contentType` (string, e.g. "image/jpeg") | image data is {decoded}, but Content-Type is {contentType} | `imaging/imaging.go`, `photo/preview.go` (502) |
    | `image.noPixelSize` | 400 / 502 | — | image has no pixel size | `imaging/imaging.go`, `photo/preview.go` (502) |
    | `image.tooManyPixels` | 400 / 502 | `maxMegapixels` | image has more than {maxMegapixels} megapixels | `imaging/imaging.go` (502 via `photo/process.go` for originals) |
    | `photo.tooManyAssets` | 400 | `max` | at most {max} assets can be imported at once | `photo/service.go` |
    | `photo.importAssetFailed` | 502 | `assetId` (string), `detail` (string, English reason msg), `reasonKey` (string), `reasonParams` (object, omitted if empty) | import of asset "{assetId}" failed: {detail} | `photo/service.go` `assetError` (wraps any upstream key below) |
    | `photo.previewTypeUnsupported` | 502 | `contentType` (string) | unsupported image type "{contentType}" (expected image/jpeg or image/webp) | `photo/preview.go` |
    | `photo.originalTypeUnsupported` | 502 | `contentType` (string) | unsupported image type "{contentType}" in original size (expected JPEG, PNG or WebP) | `photo/process.go` |
    | `photo.downloadFailed` | 502 | `detail` (string) | download failed: {detail} | `photo/process.go`, `photo/preview.go` |
    | `photo.imageTooLarge` | 502 | `maxMiB` | image is larger than {maxMiB} MiB | `photo/process.go`, `photo/preview.go` |
    | `photo.imageEmpty` | 502 | — | image is empty | `photo/process.go` |
    | `immich.apiKeyRequired` | 400 | — | API key is required | `immich/kind.go` |
    | `immich.urlRequired` | 400 | — | URL is required | `immich/kind.go` |
    | `immich.urlInvalid` | 400 | — | URL must be an http or https URL, e.g. https://immich.example.com | `immich/kind.go` |
    | `immich.urlExtraParts` | 400 | — | URL must not contain a user name, query or fragment | `immich/kind.go` |
    | `immich.unreachable` | 502 | `detail` (string) | cannot reach the Immich server: {detail} | `immich/client.go` |
    | `immich.rejected` | 502 | `status` | Immich rejected the request: invalid API key or missing permission (HTTP {status}) | `immich/client.go` (`StatusError` 401/403) |
    | `immich.requestFailed` | 502 | `method`, `path` (string), `status` | Immich request {method} {path} failed with HTTP {status} | `immich/client.go` (`StatusError`) |
    | `immich.notJson` | 502 | `url` (string) | unexpected answer from {url} (not JSON): check that the URL is the Immich server URL | `immich/client.go` |
    | `immich.noImage` | 502 | `assetId`, `contentType` (string) | Immich returned no image for asset "{assetId}" (Content-Type "{contentType}") | `immich/service.go` |
    | `immich.originalPermission` | 502 | — | Original size needs the permission asset.download on the Immich API key | `immich/service.go` |
    | `synology.accountRequired` | 400 | — | account is required | `synology/kind.go` |
    | `synology.passwordRequired` | 400 | — | password is required | `synology/kind.go` |
    | `synology.urlRequired` | 400 | — | URL is required | `synology/kind.go` |
    | `synology.urlInvalid` | 400 | — | URL must be an http or https URL, e.g. https://nas.example.com:5001 | `synology/kind.go` |
    | `synology.urlExtraParts` | 400 | — | URL must not contain a user name, query or fragment | `synology/kind.go` |
    | `synology.unreachable` | 502 | `detail` (string) | cannot reach the Synology NAS: {detail} | `synology/client.go` `reachError` |
    | `synology.unreachableCertificate` | 502 | `detail` (string) | cannot reach the Synology NAS: {detail} (for a self-signed certificate, enable "Skip TLS certificate verification") | `synology/client.go` `reachError` |
    | `synology.notJson` | 502 | `url` (string) | unexpected answer from {url} (not JSON): check that the URL is the DSM address of the NAS, e.g. https://nas.example.com:5001 | `synology/client.go` |
    | `synology.badUrl` | 502 | — | synology: cannot build the request: check the NAS URL | `synology/client.go` |
    | `synology.noSession` | 502 | — | Synology login failed: the NAS returned no session | `synology/client.go` |
    | `synology.noFile` | 502 | `api` (string) | Synology request {api} returned no file | `synology/client.go` |
    | `synology.httpFailed` | 502 | `api` (string), `status` | Synology request {api} failed with HTTP {status} | `synology/client.go` `StatusError` |
    | `synology.loginWrongPassword` | 502 | `code` | Synology login failed: wrong account or password | `synology/client.go` `APIError` (login) |
    | `synology.loginDisabled` | 502 | `code` | Synology login failed: the account is disabled | same |
    | `synology.loginDenied` | 502 | `code` | Synology login failed: the account has no permission to log in | same |
    | `synology.login2fa` | 502 | `code` | Synology login failed: the account uses 2-factor authentication; use an account without 2-factor authentication | same |
    | `synology.loginBlockedIp` | 502 | `code` | Synology login failed: the NAS blocked the IP address of this server (auto-block); unblock it in DSM | same |
    | `synology.loginPasswordExpired` | 502 | `code` | Synology login failed: the password of the account has expired or must be changed | same |
    | `synology.loginFailed` | 502 | `code` | Synology login failed: error code {code} | same (other codes) |
    | `synology.noPermission` | 502 | `api` (string), `code` | the Synology account has no permission for {api} (error code {code}) | `synology/client.go` `APIError` |
    | `synology.sessionInvalid` | 502 | `code` | the Synology session is no longer valid (error code {code}) | same |
    | `synology.apiNotSupported` | 502 | `api` (string), `code` | the NAS does not support {api} (error code {code}): Synology Photos on DSM 7 is needed | same |
    | `synology.requestFailed` | 502 | `api` (string), `code` | Synology request {api} failed (error code {code}) | same (other codes) |
    | `synology.noImage` | 502 | `itemId`, `contentType` (string) | the NAS returned no image for item {itemId} (Content-Type "{contentType}") | `synology/service.go` |
    | `synology.tooManyEntries` | 502 | `max` | the NAS returned more than {max} entries | `synology/service.go` `listAll` |
    | `googlePhotos.clientIdRequired` | 400 | — | client ID is required | `googlephotos/kind.go` |
    | `googlePhotos.clientSecretRequired` | 400 | — | client secret is required | `googlephotos/kind.go` |
    | `googlePhotos.redirectUriRequired` | 400 | — | redirect URI is required | `googlephotos/kind.go` |
    | `googlePhotos.redirectUriNotAbsolute` | 400 | — | redirect URI must be an absolute URL | `googlephotos/kind.go` |
    | `googlePhotos.redirectUriExtraParts` | 400 | — | redirect URI must not contain a user name, query or fragment | `googlephotos/kind.go` |
    | `googlePhotos.redirectUriPath` | 400 | `path` (string) | redirect URI must have the path {path} | `googlephotos/kind.go` |
    | `googlePhotos.redirectUriScheme` | 400 | — | redirect URI must use https (http only for localhost) | `googlephotos/kind.go` |
    | `googlePhotos.oauthTimeout` | 502 | — | Google cannot be reached: timeout | `googlephotos/kind.go` `unreachableError` (code exchange) |
    | `googlePhotos.oauthUnreachable` | 502 | `detail` (string) | Google cannot be reached: {detail} | same |
    | `googlePhotos.oauthUnreachableUnknown` | 502 | — | Google cannot be reached | same |
    | `googlePhotos.stateInvalid` | 400 | — | the sign-in link is invalid or expired | `googlephotos/service.go` (callback → HTML page) |
    | `googlePhotos.signinCancelled` | 400 | — | the sign-in was cancelled | same |
    | `googlePhotos.oauthError` | 400 | `detail` (string) | Google answered "{detail}" | same |
    | `googlePhotos.noCode` | 400 | — | Google sent no authorization code | same |
    | `googlePhotos.connectorGone` | 400 | — | the connector does not exist any more | same |
    | `googlePhotos.selectionClosed` | 400 | — | the selection was closed | same |
    | `googlePhotos.signinRefused` | 502 | `detail` (string) | Google refused the sign-in ({detail}) | `googlephotos/service.go` `exchange` |
    | `googlePhotos.signinRefusedStatus` | 502 | `status` | Google refused the sign-in (HTTP {status}) | same |
    | `googlePhotos.noAccessToken` | 502 | — | Google sent no access token | same |
    | `googlePhotos.selectionExpired` | 400 | — | The Google Photos selection expired. Pick the photos again. | `googlephotos/service.go` import |
    | `googlePhotos.importSigninExpired` | 400 | — | The Google sign-in expired. Pick the photos again. | `googlephotos/service.go` import, thumbnail |
    | `googlePhotos.noImage` | 502 | `contentType` (string) | Google Photos returned no image (Content-Type "{contentType}") | `googlephotos/service.go` |
    | `googlePhotos.tooManyPicks` | 429 | — | Too many open Google Photos selections. Close the import dialog and try again. | `googlephotos/state.go` |
    | `googlePhotos.signinRejected` | 502 | — | Google rejected the sign-in (HTTP 401). Start again. | `googlephotos/client.go` `APIError` |
    | `googlePhotos.noGooglePhotos` | 502 | — | This Google account has no Google Photos. | same |
    | `googlePhotos.rateLimited` | 502 | — | Google Photos: too many requests or open picker sessions. Wait a moment and try again. | same |
    | `googlePhotos.forbidden` | 502 | — | Google refused the request (HTTP 403). Check that the Google Photos Picker API is enabled in the Google Cloud project. | same |
    | `googlePhotos.requestFailedStatus` | 502 | `op` (string), `status`, `googleStatus` (string) | Google Photos: {op} failed with HTTP {status} ({googleStatus}) | same |
    | `googlePhotos.requestFailed` | 502 | `op` (string), `status` | Google Photos: {op} failed with HTTP {status} | same |
    | `googlePhotos.notJson` | 502 | `op` (string) | Google Photos: unexpected answer to {op} (not JSON) | `googlephotos/client.go` |
    | `googlePhotos.timeout` | 502 | `op` (string) | Google Photos cannot be reached ({op}): timeout | `googlephotos/client.go` `transportError` |
    | `googlePhotos.cancelled` | 502 | `op` (string) | Google Photos: {op} was cancelled | same |
    | `googlePhotos.unreachable` | 502 | `op`, `detail` (string) | Google Photos cannot be reached ({op}): {detail} | same |
    | `googlePhotos.unreachableUnknown` | 502 | `op` (string) | Google Photos cannot be reached ({op}) | same |

    Notes for step 5: `<used>/<limit>/<needed>` = bytes formatted like `quota.FormatBytes` (decimal units) →
    use `shared/storage-size.ts`. Google `op` values are English operation names (`create picker session`,
    `get picker session`, `delete picker session`, `list picked photos`, `download photo`) — treat as raw
    detail. For `photo.importAssetFailed`, translate `reasonKey` with `reasonParams` if known, else show
    `detail`. Keys reached only by the OAuth callback (`stateInvalid` … `noAccessToken`, `oauth*`) end in the
    HTML failure page / pick status, not in a JSON body today; a frontend text is optional for them.

### Step 5 — Frontend error texts
- **Status:** done (reviewed 2026-11-29)
- **What:** in `frontend/src/app/shared/` a map `errorKey → (params) => $localize text` (IDs
  `@@error.<errorKey>`), bytes with `storage-size.ts` formatting, numbers with the locale. `errorMessage()`:
  known key → mapped text; unknown key → `msg`; status 0 → network text (as today); else fallback.
  Also (decision log "User-visible backend texts outside error bodies"): backend `TestResult` (connector
  test) and the Google Photos pick status DTO get `errorKey` + `params` fields next to the English text;
  the frontend shows them through the same key map (one shared function for "key + params + English
  fallback", used by `errorMessage()` too).
- **Acceptance criteria:** build OK; the UI shows the English texts from the map (same meaning as before);
  an unknown key shows `msg`; connector test failure and Google pick error show mapped texts.
- **Notes:**
  - Verification: `cd backend && go build ./... && go vet ./...` OK; `cd frontend && npx ng build` OK (no
    warnings). Ad-hoc check: all 116 keys of the step 4 table and every `"<domain>.<key>"` string literal of
    the backend are keys of the frontend map (125 unique `@@error.*` IDs = 116 + 9 new keys below). The UI
    acceptance tests are part of the developer's live test.
  - **Backend, connector test:** `connector.TestResult` (`backend/internal/connector/kind.go`) has new
    fields `ErrorKey string` (`json:"errorKey,omitempty"`) and `Params apperr.Params`
    (`json:"params,omitempty"`) next to `Error` (English, unchanged). New helper
    `connector.FailedTest(err error) TestResult`: message/key/params = `apperr.DetailOf(apperr.UpstreamFrom(err))`
    (same as the error body of that error; no keyed error → `upstream` + `detail`). Immich `Kind.Test` uses
    it for both checks (keeps `serverVersion` on the album check); Synology `Kind.Test` uses
    `FailedTest(upstream(err))` (same `APIError`/`StatusError` key mapping as the service); Google
    `Kind.Test` uses `FailedTest(unreachableError(err))` for network errors (keys
    `googlePhotos.oauthTimeout` / `oauthUnreachable` / `oauthUnreachableUnknown`).
  - **New keys (deviation: the Google test and pick messages had no error-body key):**

    | errorKey | params | English msg | where |
    |---|---|---|---|
    | `googlePhotos.testClientInvalid` | — | Client ID or client secret is wrong | `googlephotos/kind.go` `Test` |
    | `googlePhotos.testRedirectUriNotRegistered` | — | Redirect URI is not registered in Google Cloud | same |
    | `googlePhotos.testHttpStatus` | `status` | Google answered with HTTP status {status} | same |
    | `googlePhotos.testAnswer` | `detail` (string, Google error code) | Google answered: {detail} | same |
    | `googlePhotos.pickSigninExpired` | — | Google sign-in expired. Start again. | `googlephotos/service.go` poll |
    | `googlePhotos.pickSigninTimeout` | — | The Google sign-in was not finished in time. Start again. | `googlephotos/state.go` sweep |
    | `googlePhotos.pickPickerTimeout` | — | The Google Photos picker timed out. Start again. | `googlephotos/service.go` poll |
    | `googlePhotos.pickPickerExpired` | — | The Google Photos picker session expired. Start again. | same |
    | `googlePhotos.signinFailed` | `detail` (string, reason without final period), `reasonKey` (string; `internal` for an unexpected error), `reasonParams` (object, omitted if empty) | Sign-in failed: {detail}. | `googlephotos/service.go` `Callback` → `signinFailedDetail(err)` |

  - **Backend, Google pick status:** the `msg*` constants are now `apperr.Detail` vars
    (`pickSigninExpired`, `pickSigninTimeout`, `pickPickerTimeout`, `pickPickerExpired`);
    `state.failPick(pickID string, detail apperr.Detail)`; `pick.errMsg` → `pick.errDetail apperr.Detail`;
    `pickView.Error` and `PickStatus.Error` are `apperr.Detail`. A non-transient poll failure stores
    `apperr.DetailOf(upstream(err))` (same key as an error body). The pick DTO `pickResponse`
    (`googlephotos/handler.go`) has `error` (English, unchanged), new `errorKey` (`omitempty`) and `params`
    (`omitempty`). The OAuth callback HTML page is unchanged (English, `signinFailureReason`).
  - **Frontend DTOs:** new `frontend/src/app/core/models/api-error.ts`: `ApiErrorBody {errorKey, msg,
    params?}`, `ErrorParams` (index type of `ErrorParamValue` = string | number | boolean | null | nested
    `ErrorParams`). `ConnectorTestResult` (`core/models/connector.ts`) and `GooglePhotosPick`
    (`core/models/google-photos.ts`) got `errorKey?: string` and `params?: ErrorParams`.
  - **Frontend map:** new `frontend/src/app/shared/error-texts.ts`: private `ERROR_TEXTS` (errorKey →
    `(p: ErrorParamReader) => string`, every text a `$localize` with ID `@@error.<errorKey>`, e.g.
    `@@error.quota.full`), exported `localizeError(errorKey, params, englishFallback)`. Param reader:
    `raw(name)` (string unchanged, number without grouping: ids, HTTP status, error codes, `detail`, `op`),
    `num(name)` (`Intl.NumberFormat($localize.locale ?? 'en')`: `minutes`, `min`, `max`, `maxMegapixels`,
    `maxMiB`), `bytes(name)` (`formatStorageSize` of `shared/storage-size.ts`: MB below 1 GB, GB from 1 GB,
    decimal), `reason()` (nested `reasonKey` / `reasonParams` resolved recursively through the same map,
    fallback `detail`; used by `photo.importAssetFailed` and `googlePhotos.signinFailed`). Unknown/missing
    key or a missing/wrong-typed param → the English fallback. Generic keys have one generic text each (the
    English technical detail of `msg` is no longer shown for them).
  - **Use sites:** `errorMessage()` (`shared/error-message.ts`) parses the body (`apiErrorBody`) →
    `localizeError(errorKey, params, msg)`; status 0 → network text; no body → fallback (as before).
    `ConnectorsPage.test()` (`features/connectors/connectors.page.ts`) replaces `result.error` of a failed
    test with `localizeError(result.errorKey, result.params, result.error ?? '')` (template unchanged).
    `GooglePhotosImportDialog` (`features/editor/import/google-photos-import-dialog.ts`) status `error` →
    `localizeError(pick.errorKey, pick.params, pick.error || errorMessage(null))`.
  - English texts: sentences with upper case start and final period, same meaning as `msg`; texts that end
    with raw `{detail}` or a nested reason have no extra final period. `photo.importAssetFailed` says
    "photo" instead of "asset". `auth.loginBlocked` keeps "minutes" (no plural form, as before).
  - For step 6: translate all 125 `error.*` IDs (re-extract `messages.json`); placeholders are named
    (`{$used}`-style in the extracted JSON, e.g. `detail`, `reason`, `used`, `limit`, `needed`, `status`,
    `code`, `api`, `op`, `max`, `min`, `minutes`); keep them exactly. Generic key texts are plain sentences.

### Step 6 — Full German translation
- **Status:** done (reviewed 2026-11-29)
- **What:** re-extract `src/locale/messages.json`; translate every ID into `src/locale/messages.de.json`
  (Swiss spelling `ss`, keep all placeholders like `{$INTERPOLATION}` / ICU parts exactly). Check once with
  an ad-hoc command that both files have the same ID set (no committed script).
- **Acceptance criteria:** build OK; ID sets equal; no `ß` in the file; German UI everywhere (login, collages,
  editor, dialogs, connectors, profile, admin, about, error messages).
- **Notes:**
  - Re-extracted `frontend/src/locale/messages.json` with
    `npx ng extract-i18n --format json --output-path src/locale` (700 messages, **623 unique IDs**, incl. 125
    `error.*` IDs and 4 numeric ICU IDs). `frontend/src/locale/messages.de.json` has all 623 IDs in the same
    order as `messages.json`. The 18 entries of step 2 are kept unchanged.
  - Ad-hoc node check (not committed): ID sets equal (no missing, no extra); 0 × `ß`; per ID the set of
    `{$...}` placeholders equal; the 4 ICU messages (`VAR_PLURAL`) have the same case keys and
    `{INTERPOLATION}` parts. 50 entries are equal to the source on purpose (brand/format names, `Admin`,
    `Avatar`, `Status`, `Name`, `Text`, `Format`, `OK`, `Zoom`, `Original`, `Linear`, `Radial`, `Sepia`,
    pure placeholder texts). `npx ng build` OK, no warnings.
  - Form of address: **du** (as the existing step-2 entries, e.g. `login.contact`, `login.errorGeneric`).
    Swiss spelling (`ss`), Swiss quotation marks `«…»` for quoted names and button names.
  - Leading/trailing spaces and trailing `\n` of the source texts are kept.
  - Terminology:

    | English | German |
    |---|---|
    | collage / collages | Collage / Collagen |
    | connector | Konnektor |
    | import / Import (button) | Import / Importieren |
    | upload | Hochladen (`hochgeladen`) |
    | export | Export / Exportieren |
    | avatar | Avatar |
    | storage / storage limit / used | Speicherplatz / Speicherlimit / belegt |
    | photo storage (admin) | Fotospeicher |
    | user / account | Benutzer / Konto |
    | sign in / log out | Anmelden / Abmelden |
    | Retry / Try again | Nochmals versuchen |
    | Browser default | Browser-Standard |
    | API key | API-Schlüssel |
    | client ID / client secret / redirect URI | Client-ID / Client-Secret / Weiterleitungs-URI |
    | preview size / original size | Vorschaugrösse / Originalgrösse |
    | page size / portrait / landscape | Seitengrösse / Hochformat / Querformat |
    | Re-arrange | Neu anordnen |
    | Arrangement / Appearance | Anordnung / Darstellung |
    | Grid / Center / Random heap / Masonry (modes) | Raster / Zentrum / Zufälliger Stapel / Mauerwerk |
    | centre photo | Zentrumsfoto |
    | Snap grid | Fangraster |
    | border / shadow / outline | Rahmen / Schatten / Kontur |
    | tint / adjustments / crop | Tönung / Anpassungen / Zuschneiden |
    | colour / opacity / blur / offset | Farbe / Deckkraft / Unschärfe / Versatz |
    | gradient / overlay | Verlauf / Überlagerung |
    | aspect (heap) | Seitenverhältnis |
    | Google Photos picker / selection | Google-Photos-Auswahl |
    | timeout | Zeitüberschreitung |
    | Personal Space / Shared Space (Synology) | Persönlicher Bereich / Gemeinsamer Bereich |

  - Kept English: brand/product names (Immich, Synology, Synology Photos, DSM, Google Photos, Google Cloud,
    Google Photos Picker API, Collage-o-mat, Polaroid models), formats (JPEG, PNG, WebP, JPG, AVIF), the
    paper size `Letter`, `Content-Type`, Immich permission names, the README section name
    'Connect Google Photos' (README stays English).

### Step 7 — Docs
- **Status:** done (reviewed 2026-11-29)
- **What:** `doc/architecture.md`: frontend i18n (runtime translation, language resolution, reload rules),
  error body `{errorKey, msg, params}`, `users.language`, user DTO, `PUT /api/profile/language`, admin DTO.
  `doc/development.md`: translation workflow (extract command, edit `messages.de.json`, `ss` spelling, new
  error keys need a frontend text).
- **Acceptance criteria:** docs match the code.
- **Notes:**
  - Only doc changes, no code changes.
  - `doc/architecture.md`: new section "Error responses" (body `{errorKey, msg, params}`, own vs. generic
    keys, `detail` param, `apperr` constructors, `httpapi.WriteError` / `WriteErrorParams`, frontend
    `errorMessage` → `localizeError`, unknown key → `msg`, `errorKey`/`params` in connector `TestResult` and
    Google pick status; points to `backend/internal/apperr/apperr.go` and `shared/error-texts.ts`, no key
    table). Backend rule "Errors" and the storage quota error example use the new body. Package rows
    updated: `auth` (language), `profile` (language setting), `admin` (language), `apperr`, `httpapi`
    (`Nullable[T]`, error body). Google connection test: results have an `errorKey`. Frontend: the line
    "build-time Angular i18n" replaced by the new section "UI language (runtime i18n)" (resolution,
    loading, format locales, dynamic app import, full reloads, files); table rows `core/i18n/`,
    `core/models/` (`api-error.ts`), admin, profile, shared. Data model: `users.language`. API: `language`
    in `/me` DTO, new `PUT /api/profile/language`, admin list/create/PATCH `language`, connector test result
    shape, pick status `errorKey`/`params`, unknown `/api` path → `notFound`.
  - `doc/development.md`: new section "Translations" (mark, extract, translate in `messages.de.json`
    with `ss`/"du"/placeholders, new error keys in `error-texts.ts`, how to test German); i18n convention
    line points to it.
  - Doc search (`grep '"error"'`, "English", "i18n", "server message" in `doc/*.md`, `README.md`,
    `AGENTS.md`, `doc/deployment.md`): only the two `{"error": ...}` places and the "shows the server
    message" sentence in `architecture.md` were wrong (fixed). `AGENTS.md` "All UI texts are English and
    marked for i18n" is still correct (source texts) and was not changed. README and `deployment.md` have no
    affected statements.

## Open questions

- Risk: without a check script, a new UI text without a German entry shows in English (console warning only).

## Current state / Next action

All steps 1–7 are implemented and the developer approved the feature after a live test on 2026-11-29.
Plan status `done`, moved to `doc/agent-plans/done/`. Nothing half-finished, no temporary changes.
