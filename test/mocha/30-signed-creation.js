/*!
 * Copyright (c) 2026 Digital Bazaar, Inc.
 */
import * as bedrock from '@bedrock/core';
import * as brAccount from '@bedrock/account';
import * as Ed25519Multikey from '@digitalbazaar/ed25519-multikey';
import {_deserializeUser, passport} from '@bedrock/passport';
import {create} from 'apisauce';
import {Ed25519Signature2020} from '@digitalbazaar/ed25519-signature-2020';
import https from 'node:https';
import {randomUUID} from 'node:crypto';
import sinon from 'sinon';
import {ZcapClient} from '@digitalbazaar/ezcap';

const {config} = bedrock;

const autoLoggedIn = new Set();
const httpsAgent = new https.Agent({rejectUnauthorized: false});
const passportStubSettings = {accountId: null};

let url;

async function createDidKey() {
  const keyPair = await Ed25519Multikey.generate();
  const did = `did:key:${keyPair.publicKeyMultibase}`;
  keyPair.controller = did;
  keyPair.id = `${did}#${keyPair.publicKeyMultibase}`;
  const zcapClient = new ZcapClient({
    agent: httpsAgent,
    SuiteClass: Ed25519Signature2020,
    invocationSigner: keyPair.signer(),
    delegationSigner: keyPair.signer()
  });
  return {did, zcapClient};
}

function newEmail() {
  return `signed-${randomUUID()}@example.com`;
}

async function signedCreate({zcapClient, capability, json}) {
  try {
    return await zcapClient.write({url, capability, json});
  } catch(e) {
    return e;
  }
}

function hasSessionCookie(response) {
  const cookies = response.headers.getSetCookie?.() ??
    [response.headers.get('set-cookie')].filter(c => c);
  return cookies.some(c => c.startsWith('bedrock.sid='));
}

async function withConfig(settings, fn) {
  const cfg = config['account-http'];
  const saved = {};
  for(const key of Object.keys(settings)) {
    saved[key] = cfg[key];
    cfg[key] = settings[key];
  }
  try {
    return await fn();
  } finally {
    Object.assign(cfg, saved);
  }
}

describe('signed account creation', function() {
  let allowed;
  let notAllowed;
  let delegate;
  let savedAllowList;
  let authenticateStub;

  before(async function() {
    url = `${config.server.baseUri}${config['account-http'].routes.basePath}`;
    allowed = await createDidKey();
    notAllowed = await createDidKey();
    delegate = await createDidKey();
    const cfg = config['account-http'];
    savedAllowList = cfg.accountCreationAllowList;
    cfg.accountCreationAllowList = [allowed.did];

    bedrock.events.on('bedrock-account-http.autoLogin', ({account}) => {
      autoLoggedIn.add(account.email);
    });

    // log in as `passportStubSettings.accountId` when it is set; the global
    // `passportStub` is restored by an earlier test file
    authenticateStub = sinon.stub(passport, 'authenticate');
    authenticateStub.callsFake((strategyName, options, callback) => {
      // eslint-disable-next-line no-unused-vars
      return async function(req, res, next) {
        req.isAuthenticated = req.isAuthenticated || (() => !!req.user);
        let user = false;
        try {
          const {accountId} = passportStubSettings;
          if(accountId) {
            user = await _deserializeUser({accountId});
          }
        } catch(e) {
          return callback(e);
        }
        callback(null, user);
      };
    });
  });
  after(function() {
    config['account-http'].accountCreationAllowList = savedAllowList;
    authenticateStub.restore();
  });
  afterEach(function() {
    passportStubSettings.accountId = null;
  });

  for(const newAccountAuthentication of ['none', 'login', null]) {
    it('should create and log in an account when ' +
      `"newAccountAuthentication" is ${newAccountAuthentication}`,
    async function() {
      const email = newEmail();
      const response = await withConfig(
        {newAccountAuthentication, autoLoginNewAccounts: false},
        () => signedCreate({zcapClient: allowed.zcapClient, json: {email}}));
      response.status.should.equal(201);
      response.data.email.should.equal(email);
      hasSessionCookie(response).should.equal(true);
      autoLoggedIn.has(email).should.equal(true);
      const {meta} = await brAccount.get({email});
      meta.creator.should.eql({controller: allowed.did, invoker: allowed.did});
    });
  }

  it('should reject a signer that is not on the allow list', async function() {
    const email = newEmail();
    const error = await signedCreate(
      {zcapClient: notAllowed.zcapClient, json: {email}});
    error.status.should.equal(403);
    error.data.type.should.equal('NotAllowedError');
    (await brAccount.exists({email})).should.equal(false);
  });

  it('should reject a signed request when the allow list is empty',
    async function() {
      const email = newEmail();
      const error = await withConfig(
        {accountCreationAllowList: []},
        () => signedCreate({zcapClient: allowed.zcapClient, json: {email}}));
      error.status.should.equal(403);
      error.data.type.should.equal('NotAllowedError');
      (await brAccount.exists({email})).should.equal(false);
    });

  it('should reject a request with an invalid signature', async function() {
    const email = newEmail();
    const api = create({baseURL: url, httpsAgent});
    const result = await api.post('', {email}, {
      headers: {
        authorization: 'Signature keyId="x",headers="",signature="x"',
        'capability-invocation': 'zcap id="urn:zcap:root:x",action="write"'
      }
    });
    result.status.should.equal(403);
    result.data.type.should.equal('NotAllowedError');
    (await brAccount.exists({email})).should.equal(false);
  });

  it('should create an account with a delegated zcap', async function() {
    const capability = await allowed.zcapClient.delegate({
      controller: delegate.did,
      invocationTarget: url,
      allowedActions: ['write']
    });
    const email = newEmail();
    const response = await signedCreate(
      {zcapClient: delegate.zcapClient, capability, json: {email}});
    response.status.should.equal(201);
    hasSessionCookie(response).should.equal(true);
    const {meta} = await brAccount.get({email});
    meta.creator.should.eql({controller: allowed.did, invoker: delegate.did});
  });

  describe('revocation', function() {
    function delegateToDelegate() {
      return allowed.zcapClient.delegate({
        controller: delegate.did,
        invocationTarget: url,
        allowedActions: ['write']
      });
    }

    async function revoke({zcapClient, capability}) {
      const revocationUrl =
        `${url}/zcaps/revocations/${encodeURIComponent(capability.id)}`;
      try {
        return await zcapClient.write({url: revocationUrl, json: capability});
      } catch(e) {
        return e;
      }
    }

    it('should let an allow-listed controller revoke a delegated zcap',
      async function() {
        const capability = await delegateToDelegate();
        const response = await revoke(
          {zcapClient: allowed.zcapClient, capability});
        response.status.should.equal(204);
        const email = newEmail();
        const error = await signedCreate(
          {zcapClient: delegate.zcapClient, capability, json: {email}});
        error.status.should.equal(403);
        error.data.type.should.equal('NotAllowedError');
        (await brAccount.exists({email})).should.equal(false);
      });

    it('should let the delegate revoke its own zcap', async function() {
      const capability = await delegateToDelegate();
      const response = await revoke(
        {zcapClient: delegate.zcapClient, capability});
      response.status.should.equal(204);
      const error = await signedCreate({
        zcapClient: delegate.zcapClient, capability,
        json: {email: newEmail()}
      });
      error.status.should.equal(403);
    });

    it('should not let an unrelated party revoke a zcap', async function() {
      const capability = await delegateToDelegate();
      const error = await revoke(
        {zcapClient: notAllowed.zcapClient, capability});
      error.status.should.equal(403);
      error.data.type.should.equal('NotAllowedError');
      const response = await signedCreate({
        zcapClient: delegate.zcapClient, capability,
        json: {email: newEmail()}
      });
      response.status.should.equal(201);
    });

    it('should not revoke a zcap for another route', async function() {
      const otherTarget = `${config.server.baseUri}/other`;
      const capability = await allowed.zcapClient.delegate({
        controller: delegate.did,
        invocationTarget: otherTarget,
        allowedActions: ['write']
      });
      const error = await revoke(
        {zcapClient: allowed.zcapClient, capability});
      error.status.should.equal(403);
    });
  });

  it('should not require Turnstile for a signed creation', async function() {
    const email = newEmail();
    const response = await withConfig(
      {registration: {authorizationRequired: 'turnstile'}},
      () => signedCreate({zcapClient: allowed.zcapClient, json: {email}}));
    response.status.should.equal(201);
    const {meta} = await brAccount.get({email});
    meta.creator.controller.should.equal(allowed.did);
  });

  it('should still require Turnstile for an unsigned creation',
    async function() {
      const email = newEmail();
      const api = create({baseURL: url, httpsAgent});
      const result = await withConfig(
        {registration: {authorizationRequired: 'turnstile'}},
        () => api.post('', {email}));
      result.status.should.equal(403);
      (await brAccount.exists({email})).should.equal(false);
    });

  it('should not set "meta.creator" for an unsigned creation',
    async function() {
      const email = newEmail();
      const api = create({baseURL: url, httpsAgent});
      const result = await api.post('', {email});
      result.status.should.equal(201);
      const {meta} = await brAccount.get({email});
      should.not.exist(meta.creator);
    });

  it('should not log in a signed creation when already logged in',
    async function() {
      const existing = {
        id: 'urn:uuid:' + randomUUID(),
        email: newEmail()
      };
      await brAccount.insert({account: existing, meta: {}});
      passportStubSettings.accountId = existing.id;
      const email = newEmail();
      const response = await withConfig(
        {newAccountAuthentication: 'none'},
        () => signedCreate({zcapClient: allowed.zcapClient, json: {email}}));
      response.status.should.equal(201);
      // the stubbed login sets a session cookie for the existing account, so
      // check that the new account was not logged in
      autoLoggedIn.has(email).should.equal(false);
      const {meta} = await brAccount.get({email});
      meta.creator.should.eql({controller: allowed.did, invoker: allowed.did});
    });
});
