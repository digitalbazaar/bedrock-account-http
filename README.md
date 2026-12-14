# bedrock-account-http
HTTP APIs for Bedrock User Accounts

## Account policy

The meter creation route checks `meters.create` in the account's policy,
from `getPolicy()` in `@bedrock/account`, for the requested product ID.
`GET /accounts/:account/policy` returns the same policy to the account
holder.

Per-account overrides belong in `config.account.policyOverrides`.
`accountPolicies` is still read: its entries are merged into
`policyOverrides` at startup, so changes to it after startup have no effect.
If an account is in both, its `policyOverrides` entry is used and a warning
is logged. Each section in an override replaces the matching section of the
account policy.

When `config.account.policies` is set, an account is assigned its policy at
its first completed login, in the same update that records
`meta.firstAuthenticated`. The account's email may select the policy only
when `newAccountAuthentication` is `'login'`, because only then has the
login proved the email; otherwise the account gets the default policy.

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
