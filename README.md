# bedrock-account-http
HTTP APIs for Bedrock User Accounts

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
