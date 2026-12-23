# bedrock-account-http ChangeLog

## 9.6.0 - 2026-12-dd

### Added
- Add signed account creation. A `POST` to the accounts route that invokes a
  zcap whose root controller is in the new
  `config['account-http'].accountCreationAllowList` creates the account and
  always logs it in, whatever `newAccountAuthentication` and
  `autoLoginNewAccounts` say, unless the request is already logged in. It
  counts as registration authorization, so Turnstile is not required. The new
  account's `meta.creator` records `{controller, invoker}`: the allow-listed
  root controller and the controller of the key that signed the request. A
  signed request that fails verification, or whose root controller is not in
  the list, is rejected with a 403. The list is empty by default (it does not
  default to the app identity DID), which rejects every signed request;
  unsigned requests are unchanged.
- Add `POST /accounts/zcaps/revocations/:revocationId` to revoke a zcap
  delegated for account creation. A controller in `accountCreationAllowList`,
  or any controller in the revoked zcap's chain, may revoke it. Signed account
  creation rejects revoked zcaps.
- Add `config['account-http'].authorizeZcapInvocationOptions` for zcap
  verification limits (`maxChainLength`, `maxClockSkew`, `maxDelegationTtl`).
- Add dependencies `@digitalbazaar/ed25519-multikey`,
  `@digitalbazaar/ed25519-signature-2020` and
  `@digitalbazaar/ezcap-express`.
- Add peer dependencies `@bedrock/did-io`, `@bedrock/jsonld-document-loader`
  and `@bedrock/zcap-storage`. The application must also load the zcap and
  Ed25519 contexts into the document loader, e.g., via
  `@bedrock/security-context`.

## 9.5.0 - 2026-12-18

### Added
- Add `GET /accounts/:account/policy`, which returns the account's effective
  policy from `getPolicy()`, including any per-account override. It has the
  same authentication and account check as `GET /accounts/:account`.
- When `config.account.policyManagement.policyDefinitions` has any entries,
  assign an account its policy at its first completed login, in the same
  update that records `meta.firstAuthenticated`. The account's email may
  select the policy only if the login proved it; otherwise the account gets
  the default policy. An account that already has a `meta.policy` keeps it.
  The policy's ID is stored in `meta.policy.id`.
- Add `config['account-http'].emailAuthenticationMethods`, the authentication
  methods that prove an account's email. A first login proves the email when
  `newAccountAuthentication` is `'login'` and the account's required
  authentication methods include one of these. Defaults to an empty list, so
  emails select no policies until it is set.

### Changed
- Require `@bedrock/account@^10.3.1` for account policies,
  `selectPolicyId()` and per-account policies in
  `config.account.policyManagement.policyAssignments.accounts`.
- Apply `accountPolicies` through
  `config.account.policyManagement.policyAssignments.accounts`, so every
  caller of `getPolicy()` sees them, not only the meter route. They are
  merged in at startup. An account listed in both keeps its `accounts`
  entry, and a warning is logged.

## 9.4.0 - 2026-12-11

### Added
- Add `newAccountAuthentication` config option for the authentication a new
  account needs before it gets a session. `'none'` logs the new account in when
  it is created. `'login'` creates no session, so the account holder must log
  in first. The default, `null`, leaves the choice to `autoLoginNewAccounts`,
  so existing deployments see no change. Any other value fails at startup.
- Record an account's first completed login as `meta.firstAuthenticated` (ms
  since epoch). It is set on the first `bedrock-passport.authenticate` event
  for the account from a login strategy (`bedrock-authn-token` or
  `bedrock-authn-token.multifactor`) and never changed after. Other
  strategies, session checks and auto-login do not set it. A failure to write it is
  logged and does not fail the login.

## 9.3.0 - 2026-12-02

### Added
- Allow meter creation to use account policy as the base for per-account
  overrides.

## 9.2.0 - 2026-11-07

### Added
- Accept `telephone` as an account identifier on `POST /accounts`, on the
  `GET /accounts` existence check, on the authenticated `GET /accounts`
  lookup, and on `POST /accounts/:account`. An account may carry an email
  address, a telephone number, or both. Telephone numbers must be in E.164
  form on every write path; the caller normalizes, so only one form of a given
  number can reach storage and uniqueness means what it says. The format comes
  from `@bedrock/validation`'s `telephone` schema.
- `GET /accounts` rejects a request naming both `email` and `telephone`
  with a 400. A lookup resolves one identifier at a time.

### Changed
- Require `@bedrock/account@^10.1.0` for the `telephone` identifier and
  `@bedrock/validation@^7.3.0` for the `telephone` schema. Earlier versions
  of either fail at load time.

### Fixed
- The query integer parser now only coerces `limit`. It previously ran
  `parseInt` over every query parameter, so a value beginning with digits was
  truncated to a number before validation saw it: `007@example.com` became
  `7`, and `+15551234567` became the integer 15551234567, losing the leading
  `+` and the string type.
- A `limit` that is not wholly a string of digits is rejected with a 400. It
  was parsed with `parseInt`, so `1garbage` was read as `1` and `2.5` as `2`.

## 9.1.0 - 2026-02-09

### Added
- Add endpoint to check account ID and product IDs against meter creation policy
  in bedrock configuration.

## 9.0.0 - 2025-03-07

### Changed
- Add module linting.
- Update peer dependencies.
  - **BREAKING**: `@bedrock/account@10`.
    - Updated for `@bedrock/mongodb@11`.
  - `@bedrock/core@6.3.0`.
  - `@bedrock/express@8.3.1`.
  - **BREAKING**: `@bedrock/passport@12`.
    - Updated for `@bedrock/mongodb@11`.
  - `@bedrock/validation@7.1.1`.
- Update dev dependencies.
- Update test dependencies.

## 8.1.0 - 2024-10-15

### Changed
- Update dependencies.

## 8.0.0 - 2023-10-24

### Added
- Add optional `authorization` value when registering an account and
  define first instance of it that uses a captcha via the Cloudflare
  Turnstile service.

### Changed
- **BREAKING**: Drop support for Node.js < 18.
- Add `@bedrock/turnstile` peer dependency. This module requires Node.js 18+ and
  must be installed by top-level applications.

## 7.1.2 - 2023-10-24

### Fixed
- Remove `turnstile` related changes released in `7.1.0` and `7.1.1`. Due to
  a Node.js 18+ requirement in related dependencies, this functionality must
  be added in a future major, breaking v8.x release.

## 7.1.1 - 2023-10-20

### Fixed
- Remove unused `@bedrock/https-agent` dep.
- Move `@bedrock/turnstile` into `peerDependencies`.

## 7.1.0 - 2023-10-18

### Added
- Add optional `authorization` value when registering an account and
  define first instance of it that uses a captcha via the Cloudflare
  Turnstile service.

## 7.0.1 - 2023-01-24

### Fixed
- Fix peer dep: `@bedrock/passport@11`.

## 7.0.0 - 2023-01-24

### Added
- Add `post` method for updating accounts. Uses a simple post method that
  requires the full account to use to overwrite the existing one (whereby the
  `id` must continue to match) and the existing `sequence`.

### Changed
- **BREAKING**: Use `@bedrock/account@9`. This update changes the database
  record and layout for accounts in ways that incompatible with any previous
  releases. It also removes the `patch` method for updating, replacing it with
  simple overwrite + `sequence`.
- **BREAKING**: Changed exposed validator names to remove `bedrock` and use
  simple names.

### Removed
- **BREAKING**: Remove `patch` method for updating accounts, replaced with
  simple post for account updating.

## 6.0.0 - 2022-04-29

### Changed
- **BREAKING**: Update peer deps:
  - `@bedrock/core@6`
  - `@bedrock/account@8`
  - `@bedrock/express@8`
  - `@bedrock/passport@10`
  - `@bedrock/validation@7`.

## 5.0.0 - 2022-04-06

### Changed
- **BREAKING**: Rename package to `@bedrock/account-http`.
- **BREAKING**: Convert to module (ESM).
- **BREAKING**: Remove default export.
- **BREAKING**: Require node 14.x.

## 4.2.1 - 2022-03-26

### Changed
- Update peer deps to match those with ESM internals:
  - `bedrock-account@6.3.2`
  - `bedrock-express@6.4.1`
  - `bedrock-passport@8.1.0`
  - `bedrock-validation@^5.6.3`.

### Fixed
- Fix test suite.

## 4.2.0 - 2022-03-23

### Changed
- Update peer deps:
  - `bedrock@4.5`.
  - `bedrock-account@6.3`.

## 4.1.1 - 2022-03-23

### Fixed
- Fix linting errors.

## 4.1.0 - 2022-03-23

### Changed
- Use `esm.js` to transpile internals from ESM to CommonJS. Should be
  a non-breaking change.

## 4.0.0 - 2022-03-07

### Changed
- **BREAKING**: Update peer deps:
  - `bedrock@4.4`
  - `bedrock-validation@5.5`
  - `bedrock-mongodb@8.4`
  - `bedrock-passport@8`
- **BREAKING**: Disable cors on get account route to avoid CSRF attacks.
- **BREAKING**: Remove `schemas` directory from configured schemas, load
  locally only using the new `bedrock-validation@5` model.

### Removed
- **BREAKING**: Remove all usage of `bedrock-permission` including
  roles (e.g., `sysResourceRole`), `actor`, etc. All authz should
  be managed via HTTP (or other) APIs and technologies such as
  zcaps, meters, and oauth2.

## 3.1.0 - 2021-06-08

### Added
- Add `res` to autoLogin event params.

## 3.0.0 - 2021-03-19

### Changed
- **BREAKING**: Use bedrock-validation@5.0.0. Email addresses must be all
  lowercase.

## 2.0.0 - 2021-01-12

### Changed
- **BREAKING**: Remove limit option
- **BREAKING**: Update bedrock-account@5.

## 1.7.0 - 2020-07-07

### Changed
- Update test deps and CI workflow.

## 1.6.0 - 2020-06-29

### Changed
- Update peerDependencies to include bedrock-account@4.
- Update test deps and CI workflow.

## 1.5.1 - 2020-06-17

### Changed
- Update peer and test dependencies related to MongoDB upgrade.

## 1.5.0 - 2020-04-15

### Changed
- Enable CI workflow.
- Simplify package dependencies.

## 1.4.0 - 2020-03-04

### Added
- Add auto-login event for extending new account registration
  behavior.

## 1.3.0 - 2019-12-24

### Added
- Add auto-login feature for new account registrations.

## 1.2.0 - 2019-11-18

### Changed
- Update dependencies.

## 1.1.0 - 2019-02-20

### Added
- API endpoint to get an account's capabilities.
- API endpoint to change an account's status.
- Route for admins to get all accounts associated with an email.
- Route to change an account using JSON patches.
- More tests added to the project for all implemented routes.
- Validation and tests for all working routes.

## 1.0.0 - 2018-09-14

### Added
- Added core files.

- See git history for changes.
