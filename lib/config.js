/*!
 * Copyright (c) 2019-2026 Digital Bazaar, Inc. All rights reserved.
 */
import {config} from '@bedrock/core';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const cfg = config['account-http'] = {
  // account registration options
  registration: {
    // default to false, set name of service as string
    authorizationRequired: false
  }
};

cfg.routes = {
  basePath: '/accounts'
};

// controllers (e.g., DIDs) whose zcaps may create accounts; a `POST` to the
// accounts route that invokes a zcap rooted in one of these creates the
// account, counts as registration authorization and always logs the new
// account in; an empty list disables signed account creation; unlike
// `meter-http.meterCreationAllowList`, this does not default to the
// `app-identity` development DID, whose seed is published; deployments that
// want the app identity to create accounts must list its DID explicitly
cfg.accountCreationAllowList = [];

// options for verifying zcap invocations for signed account creation
cfg.authorizeZcapInvocationOptions = {
  maxChainLength: 10,
  // 300 second clock skew permitted by default
  maxClockSkew: 300,
  // 1 year max TTL by default
  maxDelegationTtl: 1 * 60 * 60 * 24 * 365 * 1000
};

// note that any setting here is only operable when `newAccountAuthentication`
// is set to `null`, otherwise it will take precedence over this
cfg.autoLoginNewAccounts = false;

// authentication a new account needs before it gets a session:
// - 'none': no authentication; the new account is logged in when it is created
// - 'login': no session is created; the account holder must log in
// - null: not set; `autoLoginNewAccounts` decides
cfg.newAccountAuthentication = null;

// authentication methods that prove an account's email, e.g.,
// `['login-email-challenge']`; at an account's first login, its email may
// select its policy only if the login required one of these. Anyone can ask for
// a login code with any method name, so list only methods whose codes the
// application always sends to the account's email (not to a recovery email).
cfg.emailAuthenticationMethods = [];

cfg.accountPolicies = {
  /*
  "<accountId>": {
    "meters": {
      "<policyAction, e.g., `create`>": {
        "<productId>": true|false
      }
    }
  }
  */
};

config.validation.schema.paths.push(path.join(__dirname, '..', 'schemas'));
