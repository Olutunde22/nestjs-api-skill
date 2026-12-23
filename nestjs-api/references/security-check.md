# Security check

A review gate, not a layer. It runs the `security-audit` skill on a change before it merges,
and falls back to the checklist below when that skill isn't installed.

## When to run it

Before merging any change that touches:

- authentication, authorization or the second factor (guards, strategies, `@Public()`,
  permissions, MFA, sessions, tokens, cookies)
- input handling (DTOs, pipes, parsers, uploads, anything that builds a query or a path)
- persistence (entities, migrations, raw queries, read-only sources)
- config and secrets (`configuration.ts`, `validation.ts`, `.env.example`, key handling)
- CORS, CSRF, headers, rate limits, trust proxy
- outbound calls (HTTP clients, webhooks, email and SMS senders)
- file handling (reads, writes, downloads, exports)

A change that touches none of these (copy, a doc file, a pure view of existing data) skips it.
Say "no security-relevant surface" in the PR rather than leaving the box unticked.

## Two modes

| Mode | When | Scope |
|---|---|---|
| **Guidance** (focused review) | Every qualifying change | The diff and the trust boundaries it touches. No report files. |
| **Full audit** | Before the first production release, and after any auth or MFA redesign | Whole codebase, all phases, report artifacts. |

Guidance mode is what the skill does by default. Ask for the full audit by name; it writes a
report and costs far more, so it is not a per-PR step.

## Running it

Scope the request to the diff and name the boundaries, so the skill reviews the change rather
than the repository:

```
/security-audit focused review of <branch or diff>: trust boundaries touched by this change
  - what a caller can now send (routes, DTO fields, headers)
  - what the change reads or writes (tables, files, outbound hosts)
  - which guard or check is meant to stop a lower-trust caller
Not in scope: files the diff does not touch.
```

- Give it the list from `git diff --name-only <base>...HEAD`, plus the guards and strategy the
  changed routes run through, since a route is only as safe as its guard order.
- Name the decision-gate answers that matter (auth mechanism, second factor, authorization).
  The skill cannot guess deployment controls that live outside the repository.
- For a full audit: "/security-audit full audit of this repository".

## Pass bar

- **No confirmed finding at critical, high or medium.** Fix it before merge.
- **Lows and informational** are recorded in the PR description with a one-line reason each,
  or fixed.
- **A lead the skill marks needs-validation** is resolved (the missing fact is found and the
  lead confirmed or rejected) or explicitly accepted in the PR by the author and reviewer, with
  the unresolved fact written down. It is never silently dropped.
- A fix is re-reviewed on its own diff. A security fix that adds a new route or guard is itself
  a qualifying change.

| Severity | Anchor |
|---|---|
| Critical | An unauthenticated caller gains code execution, full data-store access, or takeover of arbitrary accounts. |
| High | A caller fully defeats an explicit control with real consequences: authentication bypass, cross-tenant read or write, stored script reaching other users, authenticated code execution. |
| Medium | A real boundary violation with limited blast radius, uncommon preconditions, or a narrow set of resources. |
| Low | Disclosure of non-secret internals, or an effect needing sustained effort for minimal gain. |

If you can't state the concrete damage, the severity is lower than it feels. A missing best
practice with no reachable boundary violation is not a finding.

## Without the skill

If `security-audit` isn't installed, answer every question below for the diff and **say so in
the PR** ("security-audit skill not installed; checklist run instead"). Each is yes/no; any
"no" is a finding to fix or justify.

### Authentication and authorization

1. Does every new route authenticate by default, and is each `@Public()` one deliberate?
   (`common/guards/jwt-auth.guard.ts`, the controller)
2. Does every new route that reads or changes data carry `@RequirePermissions(...)`, and is
   the key in the registry and its seed? (`common/permissions.ts`, the controller)
3. Is the guard order still throttle, auth, MFA, permissions, fresh proof?
   (`app.module.ts`)
4. Does the service check that the caller may touch **this** record (owner, tenant), not only
   that they hold the permission? (the service)
5. Does `validate()` reload the user or check a token version, so deactivation applies at
   once? (`modules/auth/jwt.strategy.ts`)

### Second factor (skip if decision gate 12 is "none")

Items marked **Blocks merge** are MFA bypasses: no justification is accepted, fix them.

6. **Blocks merge.** Does a pending session reach only routes marked `@AllowPendingMfa()`, and
   is a missing or unknown `mfa` claim treated as pending? (`common/guards/mfa.guard.ts`, `jwt.strategy.ts`)
7. **Blocks merge.** Is a verified token issued fresh on success, never a pending one upgraded in place or
   state taken from the request? (the verify and confirm services)
8. Is the TOTP secret encrypted at rest with a validated key list, and the step stored to
   refuse replay with a conditional update? (`common/security/secret-box.ts`,
   `modules/auth/mfa/totp.ts`)
9. **Blocks merge.** Are recovery codes hashed, single-use, consumed atomically, and unable to set
   `freshProofAt`? (`modules/auth/mfa/recovery-codes.ts`, the recovery service)
10. Do verify, confirm and recovery routes have `@StrictThrottle()` and a per-account failure
    lockout? (the controller, the service)
11. Do the sensitive routes in `references/mfa.md` carry `@RequireFreshProof()`?
    (the controller)
12. Are passkey refusal reasons logged and never returned? (the passkey service)
13. Does refresh reload the user, confirm the second factor still exists, and never copy or
    renew `fpa`? (the refresh service, `modules/auth/jwt.strategy.ts`)
14. Do staging and production refuse the published development `MFA_ENCRYPTION_KEYS`, and does
    every deploy set `APP_ENV`? (`config/validation.ts`)
15. Do verify, recovery and forgot routes answer identically for an unknown user, a wrong code
    and a locked account (no user enumeration)? (the controller, the service)
16. Does a provisioned account enrol through a one-time invite or verified link, not the
    password alone? (the enrolment service)

### Input and persistence

17. Does every body and query use a concrete DTO class with validators, imported by value?
    (`dto/*.ts`, the controller)
18. Is user input never concatenated into SQL, a file path, a URL or a shell command?
    (the service, any raw query)
19. Can a client set a field it shouldn't (role, owner, status) because the DTO or the update
    lets it through? (`dto/update-*.dto.ts`, the service)
20. Does the migration avoid `synchronize`, and are read-only sources never written?
    (`database/database.module.ts`)

### Config, headers, transport

21. Is every new secret in `config/validation.ts`, required outside development, and read
    only through `configuration.ts`? (`config/`)
22. Is CORS an exact allowlist, and does CSRF trust the same list? (`app.setup.ts`)
23. Are `useSecurityHeaders()` and `enableCsrfProtection()` still called before any
    `app.use()`? (`app.setup.ts`)
24. Does every credential or messaging endpoint have `@StrictThrottle()`? (the controller)

### Output, logs, outbound, files

25. Does a response ever include a hash, secret, token or code, and did someone reach for
    `@ExposeCredentials` to allow it? (the controller, `strip-credentials.ts`)
26. Do logs, audit summaries and error messages carry only ids, never credentials or
    personal data? (the service, `audit.service.ts`)
27. Does the global filter still return a generic message for non-HTTP errors?
    (`common/filters/all-exceptions.filter.ts`)
28. Do outbound calls go through the injected client with a timeout, and is a user-supplied
    URL checked against an allowlist before it is fetched? (the client, the service)
29. Are uploads and exports size-limited, streamed, and kept off user-controlled paths?
    (the controller, the service)
30. Is each state change on a sensitive route audited, including denials?
    (`@Audit`, `common/guards/permissions.guard.ts`)
