/*!
 * Copyright (c) 2019-2026 Digital Bazaar, Inc. All rights reserved.
 */
import * as bedrock from '@bedrock/core';
import * as brAccount from '@bedrock/account';
import * as brZCapStorage from '@bedrock/zcap-storage';
import * as handlers from './handlers.js';
import * as validators from '../schemas/bedrock-account-http.js';
import {
  authorizeAccountCreation,
  authorizeZcapInvocation,
  authorizeZcapRevocation
} from './middleware.js';
import {ensureAuthenticated, optionallyAuthenticated} from '@bedrock/passport';
import {asyncHandler} from '@bedrock/express';
import {authorizeRegistration} from './authorizations.js';
import boolParser from 'express-query-boolean';
import {createValidateMiddleware} from '@bedrock/validation';
import intParser from 'express-query-int';
import {logger} from './logger.js';
import {randomUUID} from 'node:crypto';

const {config, util: {BedrockError}} = bedrock;

// load config defaults
import './config.js';

const {_HANDLERS: HANDLERS} = handlers;

bedrock.events.on('bedrock.init', () => {
  // fail at startup, not on the first registration, if the setting is invalid
  _shouldAutoLoginNewAccount();
  // apply `accountPolicies` through `getPolicy()`, so every caller sees them
  config.account.policyManagement ??= {};
  const {policyManagement} = config.account;
  policyManagement.policyAssignments ??= {};
  policyManagement.policyAssignments.accounts = _mergeAccountPolicies({
    accountPolicies: config['account-http'].accountPolicies,
    accounts: policyManagement.policyAssignments.accounts
  });
});

const MULTIFACTOR_STRATEGY = 'bedrock-authn-token.multifactor';

// record an account's first completed login; these login strategies only
// return a user once every required authentication method has passed, and
// they are not `auto` strategies, so they do not run on ordinary requests
// (auto-login does not emit this event)
const LOGIN_STRATEGIES = new Set([
  'bedrock-authn-token',
  MULTIFACTOR_STRATEGY
]);
bedrock.events.on(
  'bedrock-passport.authenticate', async ({strategy, user} = {}) => {
    const id = user?.account?.id;
    if(!LOGIN_STRATEGIES.has(strategy) || typeof id !== 'string') {
      return;
    }
    try {
      await _setFirstAuthenticated({id, email: user.account.email, strategy});
    } catch(e) {
      // do not fail the login over the marker
      logger.error('Could not record first authentication.', {id, error: e});
    }
  });

bedrock.events.on('bedrock-session-http.session.get', (req, session) => {
  // if user is authenticated, include account ID in session
  if(req.user?.account) {
    session.account = {id: req.user.account.id};
  }
});

bedrock.events.on('bedrock-express.configure.routes', app => {
  const cfg = config['account-http'];
  const {basePath} = cfg.routes;
  const accountPath = basePath + '/:account';
  const revocationsPath = `${basePath}/zcaps/revocations/:revocationId`;
  const {baseUri} = bedrock.config.server;

  app.post(
    `${accountPath}/meters`,
    ensureAuthenticated,
    createValidateMiddleware({bodySchema: validators.createMeter()}),
    asyncHandler(async (req, res) => {
      const {account: accountId} = req.params;
      _checkAccount({req, id: accountId});

      if(!HANDLERS.createMeter) {
        throw new BedrockError(
          'Meter creation not supported.', {
            name: 'NotSupportedError',
            details: {httpStatusCode: 400, public: true}
          });
      }

      const meter = req.body.meter;
      const productId = meter.product.id;
      // includes any per-account override
      const policy = await brAccount.getPolicy({id: accountId});
      const grants = policy.meters?.create;
      const productAllowed = grants && Object.hasOwn(grants, productId) &&
        grants[productId];

      if(!productAllowed) {
        throw new BedrockError(
          `Creation of a meter for product "${productId}" by account ` +
          `"${accountId}" is not allowed.`, {
            name: 'NotAllowedError',
            details: {httpStatusCode: 403, public: true}
          });
      }

      // pass meter to create meter handler
      const response = await HANDLERS.createMeter({meter});

      return res.status(200).json(response);
    }));

  app.post(
    basePath,
    // only check authn to establish whether to auto-login or not; anyone can
    // create a new account
    optionallyAuthenticated,
    createValidateMiddleware({bodySchema: validators.create()}),
    // a request that invokes a zcap from `accountCreationAllowList` sets
    // `req.accountCreator`; an invalid invocation is rejected
    authorizeAccountCreation({
      authorize: authorizeZcapInvocation({
        async getExpectedValues() {
          return {
            host: config.server.host,
            // expect root invocation target to match this route; the root
            // zcap will have its controller dynamically set to the account
            // creation allow list
            rootInvocationTarget: `${config.server.baseUri}${basePath}`
          };
        },
        async getRootController() {
          const cfg = bedrock.config['account-http'];
          // root controller(s) for account creation is found in its allow
          // list
          return cfg.accountCreationAllowList;
        }
      })
    }),
    asyncHandler(async (req, res, next) => {
      const account = {id: 'urn:uuid:' + randomUUID()};
      // either identifier stands on its own; the body schema has already
      // required at least one of them
      if(req.body.email !== undefined) {
        account.email = req.body.email;
      }
      if(req.body.telephone !== undefined) {
        account.telephone = req.body.telephone;
      }
      const meta = {};
      const {accountCreator} = req;

      if(accountCreator) {
        // a signed creation counts as registration authorization
        meta.creator = accountCreator;
      } else if(cfg.registration.authorizationRequired.length > 0) {
        await authorizeRegistration({req});
      }

      // check before insert so an invalid setting creates no account; a
      // signed creation always logs the new account in
      const autoLogin = _shouldAutoLoginNewAccount() || !!accountCreator;

      // anyone may create a new account; must be rate limited via another
      // means if necessary
      await brAccount.insert({account, meta});

      // get location for new account
      const location = `${baseUri}/${encodeURIComponent(account.id)}`;

      if(req.user || !autoLogin) {
        // if user already logged into another account or auto-login disabled,
        // do not auto-login the new account
        res.status(201).location(location).json(account);
        return;
      }

      // auto-login
      const user = {account};
      // TODO: if passport supports promises or this can be safely promisified
      // then do that in the future; (note that passport's `logIn` signature
      // actually takes 3 params with one being optional and is not used here)
      // ...include using promises within the callback here
      req.logIn(user, err => {
        if(err) {
          return next(err);
        }
        // emit auto-login event for extensions to implement additional
        // behavior after first account login
        bedrock.events.emit('bedrock-account-http.autoLogin', {
          req, res, account
        }).then(
          () => res.status(201).location(location).json(account),
          next);
      });
    }));

  // insert a revocation of a zcap for account creation
  app.post(
    revocationsPath,
    authorizeZcapRevocation(),
    asyncHandler(async (req, res) => {
      const {
        body: capability,
        zcapRevocation: {delegator, capabilityChain}
      } = req;

      // record revocation
      const rootTarget = capabilityChain[0].invocationTarget;
      await brZCapStorage.revocations.insert(
        {delegator, rootTarget, capability});

      // success, no response body
      res.status(204).end();
    }));

  app.get(
    basePath,
    boolParser(),
    intParser({parser: _parseQueryInt}),
    optionallyAuthenticated,
    createValidateMiddleware({querySchema: validators.get()}),
    asyncHandler(async (req, res) => {
      /**
       * @function getAccounts
       * @param {object} req - The request.
       * @param {object} res - The response.
       * @param {object} req.query - The request query.
       * @param {string} req.query.email - Required to acces this route.
       * @param {boolean} req.query.exists - Used by registration.
       * @param {string} req.query.cursor - An account id.
       * @description Gets account records (or checks for their existence).
       * Visitors (not logged in) can confirm an email exists
       * Authenticated account can get its own account info via email
       * ZCAP-authorized can list accounts by email (Not implemented).
       */
      if(req.query.exists === true) {
        // allow anyone to check for account existence
        const {email, telephone} = req.query;
        const exists = await brAccount.exists({email, telephone});

        if(exists) {
          return res.status(200).end();
        }
        throw new BedrockError(
          'Account does not exist.', 'NotFoundError', {
            httpStatusCode: 404,
            public: true,
          });
      }

      // unauthenticated users must pass `exists` param
      if(!(req.user && req.user.account)) {
        throw new BedrockError(
          'The "exists" query parameter must be passed.',
          'NotAllowedError', {
            httpStatusCode: 403,
            public: true
          });
      }

      const {email, telephone/*, after = null*/} = req.query;
      const query = email !== undefined ?
        {'account.email': email} : {'account.telephone': telephone};
      // only support searches on authenticated account
      query['account.id'] = req.user.account.id;
      /*if(after) {
        query['account.id'] = {$gt: after};
      }*/
      const options = {
        sort: {'account.id': -1},
        projection: {
          _id: 0,
          account: 1,
          'meta.created': 1,
          'meta.sequence': 1,
          'meta.status': 1
        }
      };
      const records = await brAccount.getAll({query, options});
      res.json(records);
    }));

  app.post(
    `${accountPath}/status`,
    ensureAuthenticated,
    createValidateMiddleware({bodySchema: validators.setStatus()}),
    asyncHandler(async (req, res) => {
      /**
       * @function setStatus
       * @param {object} req - The request.
       * @param {object} res - The response.
       * @description - Takes an account id from the route
       * and a status in the req.body and
       * changes that status in the account's meta
       * possible statuses are active, disabled, and deleted.
       */
      const {account: id} = req.params;
      _checkAccount({req, id});
      const {status} = req.body;
      await brAccount.setStatus({status, id});
      res.status(204).send();
    })
  );

  app.post(
    accountPath,
    ensureAuthenticated,
    createValidateMiddleware({bodySchema: validators.update()}),
    asyncHandler(async (req, res) => {
      /**
      * @function accountUpdateHandler
      * @param {object} req - The request.
      * @param {object} res - The response.
      * @param {Function} next
      * @description Posts to /:account result in an updated account
      * The body needs to contains the new account and existing account
      * sequence.
      */
      const {account: id} = req.params;
      _checkAccount({req, id});
      const updater = {id, ...req.body};
      await brAccount.update(updater);
      res.status(204).send();
    }));

  app.get(
    accountPath,
    ensureAuthenticated,
    asyncHandler(async (req, res) => {
      const {account: id} = req.params;
      _checkAccount({req, id});
      const {account, meta} = await brAccount.get({id});
      const record = {account, meta};
      res.json(record);
    }));

  app.get(
    `${accountPath}/policy`,
    ensureAuthenticated,
    asyncHandler(async (req, res) => {
      const {account: id} = req.params;
      _checkAccount({req, id});
      const policy = await brAccount.getPolicy({id});
      res.json(policy);
    }));

  app.delete(
    accountPath,
    ensureAuthenticated,
    asyncHandler(async (req, res) => {
      const {account: id} = req.params;
      _checkAccount({req, id});
      await brAccount.setStatus({status: 'deleted', id});
      res.status(204).send();
    }));
});

function _checkAccount({req, id}) {
  if(req.user?.account?.id !== id) {
    throw new BedrockError(
      'The authenticated account does not match the target account.',
      'NotAllowedError', {
        httpStatusCode: 403,
        public: true
      });
  }
}

/**
 * Merges `accountPolicies` into the `policyAssignments.accounts` map. An
 * account in both keeps its `accounts` entry, and a warning is logged.
 *
 * @param {object} options - The options to use.
 * @param {object} [options.accountPolicies={}] - Account ID => policy.
 * @param {object} [options.accounts={}] - Account ID => policy.
 *
 * @returns {object} The merged account ID => policy map.
 */
function _mergeAccountPolicies({accountPolicies = {}, accounts = {}} = {}) {
  const merged = {...accounts};
  for(const [id, policy] of Object.entries(accountPolicies)) {
    if(Object.hasOwn(merged, id)) {
      logger.warning(
        `Account "${id}" is in both "config['account-http'].accountPolicies" ` +
        'and "config.account.policyManagement.policyAssignments.accounts"; ' +
        'the "accounts" entry is used.', {id});
      continue;
    }
    merged[id] = policy;
  }
  return merged;
}

// true when account policies are defined
function _policiesEnabled() {
  const definitions =
    config.account?.policyManagement?.policyDefinitions ?? {};
  return Object.keys(definitions).length > 0;
}

// sets `meta.firstAuthenticated` once; a repeat or concurrent call is a no-op;
// when account policies are configured, the same update assigns the account
// its policy (`meta.policy.id`) if it has no `meta.policy`; `email` is the
// account's email as read when the login completed
async function _setFirstAuthenticated({id, email, strategy}) {
  while(true) {
    const {account, meta} = await brAccount.get({id});
    if(meta.firstAuthenticated !== undefined) {
      return;
    }
    const newMeta = {
      ...meta,
      firstAuthenticated: Date.now(),
      sequence: meta.sequence + 1
    };
    if(_policiesEnabled() && !meta.policy) {
      // the email may select the policy only if this login proved it; an
      // account might have no email
      const verifiedEmail = email && _loginProvedEmail({meta, strategy}) ?
        email : undefined;
      // throws if the account's email changed since the login completed;
      // nothing is stored then, so the next login tries again
      const policyId = brAccount.selectPolicyId({
        account, meta, verifiedEmail
      });
      newMeta.policy = {id: policyId};
    }
    try {
      await brAccount.update({id, meta: newMeta});
      return;
    } catch(e) {
      if(e.name !== 'InvalidStateError') {
        throw e;
      }
      // another update won; read again and check the marker
    }
  }
}

// returns whether an account's first login is sure to have proved its email
function _loginProvedEmail({meta, strategy}) {
  const {
    emailAuthenticationMethods, newAccountAuthentication
  } = config['account-http'];
  // an account that gets a session without a login could change its email
  // before its first login
  if(newAccountAuthentication !== 'login') {
    return false;
  }
  // only a multifactor login checks the account's required methods
  if(strategy !== MULTIFACTOR_STRATEGY) {
    return false;
  }
  // the login met every entry in the required methods; an entry that is an
  // array is a choice, so each method in it must prove the email
  const required =
    meta['bedrock-authn-token']?.requiredAuthenticationMethods ?? [];
  return required.some(entry => {
    const methods = Array.isArray(entry) ? entry : [entry];
    return methods.length > 0 &&
      methods.every(m => emailAuthenticationMethods.includes(m));
  });
}

// returns whether a new account is logged in when it is created;
// `newAccountAuthentication` wins when set, otherwise `autoLoginNewAccounts`
function _shouldAutoLoginNewAccount() {
  const {newAccountAuthentication, autoLoginNewAccounts} =
    config['account-http'];
  if(newAccountAuthentication === null ||
    newAccountAuthentication === undefined) {
    return autoLoginNewAccounts;
  }
  if(newAccountAuthentication === 'none') {
    return true;
  }
  if(newAccountAuthentication === 'login') {
    return false;
  }
  throw new Error(
    'Invalid "config[\'account-http\'].newAccountAuthentication": ' +
    `"${newAccountAuthentication}"; it must be "none", "login" or null.`);
}

/* `limit` is the only integer query parameter. Returning NaN for the rest
leaves them strings, so `+15551234567` keeps its leading `+` and
`007@example.com` is not truncated to `7` before validation sees it. */
function _parseQueryInt(value, radix, name) {
  /* `parseInt('1garbage')` is 1 and `parseInt('2.5')` is 2, so a malformed
  limit would pass the schema; only a whole string of digits is a number
  here. `Number` is no better: it takes `' 5 '`, `'0x10'` and `'1e2'`. */
  return name === 'limit' && /^[0-9]+$/.test(value) ?
    parseInt(value, radix) : NaN;
}
