# bedrock-account-http
HTTP APIs for Bedrock User Accounts

## Signed account creation

An application or service can create accounts for others by invoking a zcap
on `POST /accounts`. List the controllers (e.g., DIDs) that may do this in
`accountCreationAllowList`:

```js
config['account-http'].accountCreationAllowList = [
  'did:key:z6Mk...'
];
```

The root zcap's invocation target is the accounts route
(`${config.server.baseUri}/accounts`) and the action is `write`. A listed
controller can invoke it directly or delegate it, e.g., with a short
`expires`.

To revoke a delegated zcap, send it as the body of
`POST /accounts/zcaps/revocations/:revocationId`, where `:revocationId` is the
URL-encoded zcap ID, invoking a zcap for that URL. A listed controller or any
controller in the revoked zcap's chain may do this. Revocations are stored
with `@bedrock/zcap-storage` and checked on every signed request.

A signed request:

- creates the account and logs it in, whatever `newAccountAuthentication` and
  `autoLoginNewAccounts` say, unless the request is already logged in to
  another account;
- counts as registration authorization, so `registration.authorizationRequired`
  (e.g., Turnstile) is not checked;
- records `meta.creator = {controller, invoker}` on the new account, where
  `controller` is the listed root controller and `invoker` is the controller
  of the key that signed the request (they differ with a delegated zcap).

A request with zcap invocation headers that fails verification, or whose root
controller is not listed, is rejected with a 403; it is never handled as an
unsigned request.

The list is empty by default, so every signed request is rejected and
unsigned requests work as before. Unlike `meterCreationAllowList` in
`@bedrock/meter-http`, it does not default to the `@bedrock/app-identity`
development DID: that DID's seed is published, so any deployment that kept
the default would let anyone create accounts that are logged in and skip
registration authorization. To let the application's own identity create
accounts, add its DID in the deployment's config:

```js
config['account-http'].accountCreationAllowList = [
  config['app-identity'].seeds.app.id
];
```

The application must load the zcap and Ed25519 contexts into the document
loader, e.g., by importing `@bedrock/security-context`.

## Account policy

The meter creation route checks `meters.create` in the account's policy,
from `getPolicy()` in `@bedrock/account`, for the requested product ID.
`GET /accounts/:account/policy` returns the same policy to the account
holder.

Per-account overrides belong in
`config.account.policyManagement.policyAssignments.accounts`.
`accountPolicies` is still read: its entries are merged into that map at
startup, so changes to it after startup have no effect. If an account is in
both, its `policyAssignments.accounts` entry is used and a warning is
logged. Each section in an override replaces the matching section of the
account policy.

When `config.account.policyManagement.policyDefinitions` has any entries, an
account is assigned its policy at its first completed login, in the same
update that records `meta.firstAuthenticated`. The account's email may select
the policy only if that login proved the email; otherwise the account gets the
default policy. The login counts as proof when all of these are true:

- `newAccountAuthentication` is `'login'`, and was when the account was
  created.
- It was a multifactor login, which checks the account's required
  authentication methods.
- The required methods include one listed in `emailAuthenticationMethods`. If
  an entry is a choice of methods, such as email or SMS, all of them must be
  listed.

`emailAuthenticationMethods` is empty by default, so emails select no policies
until it is set, e.g., to `['login-email-challenge']`. Anyone can ask for a
login code with any method name, so list only methods whose codes the
application always sends to the account's email. Do not list a method that
sends codes to a recovery email.

For a deployment with existing accounts, turn on `'login'` before or together
with policies, and set `defaultPolicies.legacy` in `policyManagement` with
`createdBefore` at the time policies are turned on. Older accounts then get the
legacy policy. Without it, an older account's email might be matched without
being proved, and an account that had already logged in would never be assigned
a policy.

The commented `accounts` section illustrates a possible future policy.

```js
config['account-http'].accountPolicies = {
  '<accountId>': {
    // Future example:
    // accounts: {
    //   create: {},
    //   update: {}
    // },
    meters: {
      create: {
        '<productId>': true
      }
    }
  }
};
```
