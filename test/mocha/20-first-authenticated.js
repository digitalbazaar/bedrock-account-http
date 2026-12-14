/*!
 * Copyright (c) 2026 Digital Bazaar, Inc. All rights reserved.
 */
import * as bedrock from '@bedrock/core';
import * as brAccount from '@bedrock/account';
import {create} from 'apisauce';
import https from 'node:https';
import {randomUUID} from 'node:crypto';

const {config} = bedrock;

const baseURL =
 `https://${config.server.host}${config['account-http'].routes.basePath}`;

async function insertAccount() {
  const account = {
    id: 'urn:uuid:' + randomUUID(),
    email: `first-authn-${randomUUID()}@digitalbazaar.com`
  };
  await brAccount.insert({account, meta: {}});
  return account;
}

function emitAuthenticate({strategy, id}) {
  return bedrock.events.emit('bedrock-passport.authenticate', {
    strategy, options: {}, user: {account: {id}}
  });
}

describe('first authentication marker', function() {
  it('should be set by a login and kept by later logins', async function() {
    const {id} = await insertAccount();
    const before = await brAccount.get({id});
    should.not.exist(before.meta.firstAuthenticated);

    await emitAuthenticate({strategy: 'bedrock-authn-token', id});
    const after1 = await brAccount.get({id});
    after1.meta.firstAuthenticated.should.be.a('number');
    after1.meta.sequence.should.equal(before.meta.sequence + 1);

    await emitAuthenticate({strategy: 'bedrock-authn-token.multifactor', id});
    const after2 = await brAccount.get({id});
    after2.meta.firstAuthenticated.should.equal(
      after1.meta.firstAuthenticated);
    after2.meta.sequence.should.equal(after1.meta.sequence);
  });

  it('should not be set by session authentication', async function() {
    const {id} = await insertAccount();
    await emitAuthenticate({strategy: 'session', id});
    const {meta} = await brAccount.get({id});
    should.not.exist(meta.firstAuthenticated);
  });

  it('should not be set by other strategies', async function() {
    const {id} = await insertAccount();
    await emitAuthenticate({strategy: 'some-api-key-strategy', id});
    const {meta} = await brAccount.get({id});
    should.not.exist(meta.firstAuthenticated);
  });

  it('should be set once by concurrent logins', async function() {
    const {id} = await insertAccount();
    await Promise.all([
      emitAuthenticate({strategy: 'bedrock-authn-token', id}),
      emitAuthenticate({strategy: 'bedrock-authn-token', id}),
      emitAuthenticate({strategy: 'bedrock-authn-token', id})
    ]);
    const {meta} = await brAccount.get({id});
    meta.firstAuthenticated.should.be.a('number');
    meta.sequence.should.equal(1);
  });

  it('should not fail the login when the account is missing',
    async function() {
      await emitAuthenticate({
        strategy: 'bedrock-authn-token', id: 'urn:uuid:' + randomUUID()
      });
    });

  it('should not be set by auto-login', async function() {
    const cfg = config['account-http'];
    const saved = cfg.newAccountAuthentication;
    cfg.newAccountAuthentication = 'none';
    try {
      const api = create({
        baseURL,
        httpsAgent: new https.Agent({rejectUnauthorized: false})
      });
      const email = `first-authn-auto-${randomUUID()}@digitalbazaar.com`;
      const result = await api.post('/', {email});
      result.status.should.equal(201);
      result.headers['set-cookie'].some(
        c => c.startsWith('bedrock.sid=')).should.equal(true);
      const {meta} = await brAccount.get({email});
      should.not.exist(meta.firstAuthenticated);
    } finally {
      cfg.newAccountAuthentication = saved;
    }
  });
});

describe('policy assignment at first login', function() {
  const FREE_ID = 'urn:uuid:3b9f6a52-2f4e-4c7a-8b1d-0c9e8f7a6d01';
  const LEGACY_ID = 'urn:uuid:3b9f6a52-2f4e-4c7a-8b1d-0c9e8f7a6d02';
  const POLICIES_CONFIG = {
    policyDefinitions: {
      [FREE_ID]: {id: FREE_ID, name: 'Free', policy: {free: true}},
      [LEGACY_ID]: {id: LEGACY_ID, name: 'Legacy', policy: {}}
    },
    defaultPolicies: {default: FREE_ID},
    policyAssignments: {
      emailPatterns: [
        {pattern: '@digitalbazaar\\.com$', policyId: LEGACY_ID}
      ],
      accounts: {}
    }
  };

  async function withConfig({policyManagement, newAccountAuthentication}, fn) {
    const saved = config.account.policyManagement;
    const cfg = config['account-http'];
    const savedAuthn = cfg.newAccountAuthentication;
    if(policyManagement) {
      config.account.policyManagement = structuredClone(policyManagement);
    }
    cfg.newAccountAuthentication = newAccountAuthentication;
    try {
      return await fn();
    } finally {
      config.account.policyManagement = saved;
      cfg.newAccountAuthentication = savedAuthn;
    }
  }

  it('should store the policy in the same update as the marker',
    async function() {
      const {id} = await insertAccount();
      const before = await brAccount.get({id});
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
      }, async () => {
        await emitAuthenticate({strategy: 'bedrock-authn-token', id});
      });
      const {meta} = await brAccount.get({id});
      meta.firstAuthenticated.should.be.a('number');
      meta.policyId.should.equal(LEGACY_ID);
      meta.sequence.should.equal(before.meta.sequence + 1);
    });

  it('should use the default policy unless new accounts must log in',
    async function() {
      const {id} = await insertAccount();
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: null
      }, async () => {
        await emitAuthenticate({strategy: 'bedrock-authn-token', id});
      });
      const {meta} = await brAccount.get({id});
      meta.policyId.should.equal(FREE_ID);
    });

  it('should keep an existing policy', async function() {
    const account = {
      id: 'urn:uuid:' + randomUUID(),
      email: `first-authn-${randomUUID()}@digitalbazaar.com`
    };
    await brAccount.insert({account, meta: {policyId: FREE_ID}});
    await withConfig({
      policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
    }, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', id: account.id});
    });
    const {meta} = await brAccount.get({id: account.id});
    meta.firstAuthenticated.should.be.a('number');
    meta.policyId.should.equal(FREE_ID);
  });

  it('should not assign a policy when policies are off', async function() {
    const {id} = await insertAccount();
    await withConfig({newAccountAuthentication: 'login'}, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', id});
    });
    const {meta} = await brAccount.get({id});
    meta.firstAuthenticated.should.be.a('number');
    should.not.exist(meta.policyId);
  });

  it('should not assign a policy on a later login', async function() {
    const {id} = await insertAccount();
    await emitAuthenticate({strategy: 'bedrock-authn-token', id});
    await withConfig({
      policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
    }, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', id});
    });
    const {meta} = await brAccount.get({id});
    should.not.exist(meta.policyId);
  });
});
