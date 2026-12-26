# Login page: passkey as a direct alternative

**Ticket/Source:** none (rough idea of the developer, 2026-12-25)
**Branch:** none
**Status:** closed (obsolete, 2026-12-26): no code change. The login page already has "Sign in with passkey" on
step 1 without a username, as the developer wants it. The 2-step login stays (see [passkeys.md](passkeys.md)).

## Goal

A user who signs in with a passkey does not enter a username. The login page shows "Sign in with passkey"
directly, as an alternative to the login with username and password. The app identifies the user by the selected
passkey.

Developer's original wording: "passkey login: when using a passkey, it is not necessary to enter a username
first. put the "login with passkey" option directly on the login page as alternative method to
username/password login - and identify the user by the selected passkey."

## Facts from the code (2026-12-25)

**A large part exists already:**

- `frontend/src/app/features/login/login.page.html` has a 2-step login. Step 1 shows the username field, "Next"
  and, below "or", the button "Sign in with passkey". This button works without a username
  (`passkeyLogin(false)`).
- Step 2 shows the password field, "Sign in" and a second button "Use passkey" (`passkeyLogin(true)`). This one
  sends the typed username, and the passkey must belong to this user.
- The passkey buttons are hidden if the browser does not support passkeys (`isWebAuthnSupported()`).
- Backend: `POST /api/auth/passkey/begin` and `/finish` always use a discoverable login. `Service.FinishLogin`
  (`backend/internal/passkey/service.go`) finds the user by the credential ID and checks the user handle. The
  `username` in the finish request is optional.
- All passkeys are registered as discoverable credentials (`residentKey: required`), so they work without a
  username.

**What is probably left to do:** only the login page. One step with username, password and "Sign in", and
"Sign in with passkey" as the alternative. Step 2 and "Use passkey" are then not necessary. The backend can stay
as it is.

## Related

- [passkeys.md](passkeys.md): passkey plan with the decision for the 2-step login. This idea replaces that
  decision. Conditional UI (passkey autofill) was rejected there because of the extra complexity.

## Open questions (for the grilling)

1. Is the goal a 1-step login page (username + password + passkey button), or is the existing button on step 1
   only not visible enough?
2. Position of the passkey button: above or below the username / password form?
3. Remove the optional `username` from the finish request and the backend check, or keep it unused?
4. Add conditional UI (the browser offers the passkeys in the username field)? The field already has
   `autocomplete="username webauthn"`, but no code starts such a request.

## To check in the research

- Rate limit: a passkey login without a username uses the key `LoginKey("", ClientIP(r))`, so all these logins
  from one IP address share one counter. Is this sufficient if it is the only passkey login?
- Password managers: with username and password in one form, the hidden username field of step 2 is not necessary.
- Update the login page text in `doc/architecture.md` and the unused i18n texts (`login.next`,
  `login.changeUsername`, `login.usePasskey`).

## Next step

None. The plan is closed; the open questions above are not relevant anymore.
