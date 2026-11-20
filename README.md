# bedrock-account-http
HTTP APIs for Bedrock User Accounts

## Account policy

Each section in a per-account override replaces the matching section of the
account policy.

The meter creation route checks `meters.create` for the requested product ID.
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
