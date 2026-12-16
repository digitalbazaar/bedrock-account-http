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
