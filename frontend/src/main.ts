/// <reference types="@angular/localize" />

import { LOCALE_ID, mergeApplicationConfig } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { resolveLanguage } from './app/core/i18n/languages';
import { loadLanguage } from './app/core/i18n/load-language';
import { fetchInitialUser, INITIAL_USER } from './app/core/initial-user';

/**
 * Resolves the UI language before Angular starts: the signed-in user's setting, else the browser
 * preference. The translations must be loaded before any `$localize` text of the app is evaluated
 * (also module-level constants), so the app code is imported dynamically only after this. Keep
 * static imports here free of `$localize`. A language change needs a page reload.
 */
async function start(): Promise<void> {
  const user = await fetchInitialUser();
  const formatLocale = await loadLanguage(resolveLanguage(user?.language));
  const [{ appConfig }, { App }] = await Promise.all([
    import('./app/app.config'),
    import('./app/app'),
  ]);
  await bootstrapApplication(
    App,
    mergeApplicationConfig(appConfig, {
      providers: [
        { provide: LOCALE_ID, useValue: formatLocale },
        { provide: INITIAL_USER, useValue: user },
      ],
    }),
  );
}

start().catch((err) => console.error(err));
