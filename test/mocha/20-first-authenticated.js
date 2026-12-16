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

async function insertAccount({requiredAuthenticationMethods} = {}) {
  const account = {
    id: 'urn:uuid:' + randomUUID(),
    email: `first-authn-${randomUUID()}@digitalbazaar.com`
  };
  const meta = {};
  if(requiredAuthenticationMethods) {
    meta['bedrock-authn-token'] = {requiredAuthenticationMethods};
  }
  await brAccount.insert({account, meta});
  return account;
}

function emitAuthenticate({strategy, id, email}) {
  return bedrock.events.emit('bedrock-passport.authenticate', {
    strategy, options: {}, user: {account: {id, email}}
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

  const EMAIL_METHOD = 'login-email-challenge';
  const SMS_METHOD = 'login-sms-challenge';
  const MULTIFACTOR = 'bedrock-authn-token.multifactor';

  async function withConfig({
    policyManagement, newAccountAuthentication,
    emailAuthenticationMethods = [EMAIL_METHOD]
  }, fn) {
    const saved = config.account.policyManagement;
    const cfg = config['account-http'];
    const savedAuthn = cfg.newAccountAuthentication;
    const savedMethods = cfg.emailAuthenticationMethods;
    if(policyManagement) {
      config.account.policyManagement = structuredClone(policyManagement);
    }
    cfg.newAccountAuthentication = newAccountAuthentication;
    cfg.emailAuthenticationMethods = emailAuthenticationMethods;
    try {
      return await fn();
    } finally {
      config.account.policyManagement = saved;
      cfg.newAccountAuthentication = savedAuthn;
      cfg.emailAuthenticationMethods = savedMethods;
    }
  }

  it('should store the policy in the same update as the marker',
    async function() {
      const {id, email} = await insertAccount({
        requiredAuthenticationMethods: [EMAIL_METHOD]
      });
      const before = await brAccount.get({id});
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
      }, async () => {
        await emitAuthenticate({strategy: MULTIFACTOR, id, email});
      });
      const {meta} = await brAccount.get({id});
      meta.firstAuthenticated.should.be.a('number');
      meta.policy.should.eql({id: LEGACY_ID});
      meta.sequence.should.equal(before.meta.sequence + 1);
    });

  it('should use the default policy unless new accounts must log in',
    async function() {
      const {id, email} = await insertAccount({
        requiredAuthenticationMethods: [EMAIL_METHOD]
      });
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: null
      }, async () => {
        await emitAuthenticate({strategy: MULTIFACTOR, id, email});
      });
      const {meta} = await brAccount.get({id});
      meta.policy.should.eql({id: FREE_ID});
    });

  // the email selects the policy only if the login is sure to have proved it
  const proofCases = [{
    title: 'the email policy when email and another method are required',
    required: [EMAIL_METHOD, 'totp'], policyId: LEGACY_ID
  }, {
    title: 'the email policy when every method in a choice proves the email',
    required: [[EMAIL_METHOD, 'login-email-link']],
    methods: [EMAIL_METHOD, 'login-email-link'], policyId: LEGACY_ID
  }, {
    title: 'the default policy when only SMS is required',
    required: [SMS_METHOD], policyId: FREE_ID
  }, {
    title: 'the default policy when email or SMS is required',
    required: [[EMAIL_METHOD, SMS_METHOD]], policyId: FREE_ID
  }, {
    title: 'the default policy when a choice is empty',
    required: [[]], policyId: FREE_ID
  }, {
    title: 'the default policy when no methods are required',
    policyId: FREE_ID
  }, {
    title: 'the default policy when the login is not multifactor',
    required: [EMAIL_METHOD], strategy: 'bedrock-authn-token',
    policyId: FREE_ID
  }, {
    title: 'the default policy when no methods prove the email',
    required: [EMAIL_METHOD], methods: [], policyId: FREE_ID
  }];
  for(const {
    title, required, strategy = MULTIFACTOR, methods, policyId
  } of proofCases) {
    it(`should use ${title}`, async function() {
      const {id, email} = await insertAccount({
        requiredAuthenticationMethods: required
      });
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login',
        emailAuthenticationMethods: methods
      }, async () => {
        await emitAuthenticate({strategy, id, email});
      });
      const {meta} = await brAccount.get({id});
      meta.firstAuthenticated.should.be.a('number');
      meta.policy.should.eql({id: policyId});
    });
  }

  it('should keep an existing policy', async function() {
    const account = {
      id: 'urn:uuid:' + randomUUID(),
      email: `first-authn-${randomUUID()}@digitalbazaar.com`
    };
    await brAccount.insert({account, meta: {policy: {id: FREE_ID}}});
    await withConfig({
      policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
    }, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', ...account});
    });
    const {meta} = await brAccount.get({id: account.id});
    meta.firstAuthenticated.should.be.a('number');
    meta.policy.should.eql({id: FREE_ID});
  });

  it('should use the legacy policy before the legacy cutoff',
    async function() {
      // matches no email pattern, so it would otherwise get the default
      const id = 'urn:uuid:' + randomUUID();
      const email = `first-authn-${randomUUID()}@example.com`;
      await brAccount.insert({account: {id, email}, meta: {}});
      const policyManagement = structuredClone(POLICIES_CONFIG);
      policyManagement.defaultPolicies.legacy = {
        createdBefore: Date.now() + 60000, policyId: LEGACY_ID
      };
      await withConfig({
        policyManagement, newAccountAuthentication: 'login'
      }, async () => {
        await emitAuthenticate({strategy: 'bedrock-authn-token', id, email});
      });
      const {meta} = await brAccount.get({id});
      meta.policy.should.eql({id: LEGACY_ID});
    });

  it('should use the default policy for an account with no email',
    async function() {
      const id = 'urn:uuid:' + randomUUID();
      const telephone = `+1555${Date.now().toString().slice(-7)}`;
      await brAccount.insert({account: {id, telephone}, meta: {}});
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
      }, async () => {
        // the token strategy gives `null` when the account has no email
        await emitAuthenticate({
          strategy: 'bedrock-authn-token', id, email: null
        });
      });
      const {meta} = await brAccount.get({id});
      meta.firstAuthenticated.should.be.a('number');
      meta.policy.should.eql({id: FREE_ID});
    });

  it('should store nothing if the email changed since the login completed',
    async function() {
      const {id, email} = await insertAccount({
        requiredAuthenticationMethods: [EMAIL_METHOD]
      });
      await withConfig({
        policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
      }, async () => {
        // does not throw, so the login is not affected
        await emitAuthenticate({
          strategy: MULTIFACTOR, id, email: `old-${email}`
        });
        const {meta} = await brAccount.get({id});
        should.not.exist(meta.firstAuthenticated);
        should.not.exist(meta.policy);

        // the next login tries again
        await emitAuthenticate({strategy: MULTIFACTOR, id, email});
      });
      const {meta} = await brAccount.get({id});
      meta.firstAuthenticated.should.be.a('number');
      meta.policy.should.eql({id: LEGACY_ID});
    });

  it('should keep an existing policy with no ID', async function() {
    const account = {
      id: 'urn:uuid:' + randomUUID(),
      email: `first-authn-${randomUUID()}@digitalbazaar.com`
    };
    const policy = {meters: {create: {'urn:uuid:product-a': true}}};
    await brAccount.insert({account, meta: {policy}});
    await withConfig({
      policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
    }, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', ...account});
    });
    const {meta} = await brAccount.get({id: account.id});
    meta.firstAuthenticated.should.be.a('number');
    meta.policy.should.eql(policy);
  });

  it('should not assign a policy when policies are off', async function() {
    const {id, email} = await insertAccount();
    await withConfig({newAccountAuthentication: 'login'}, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', id, email});
    });
    const {meta} = await brAccount.get({id});
    meta.firstAuthenticated.should.be.a('number');
    should.not.exist(meta.policy);
  });

  it('should not assign a policy on a later login', async function() {
    const {id, email} = await insertAccount();
    await emitAuthenticate({strategy: 'bedrock-authn-token', id, email});
    await withConfig({
      policyManagement: POLICIES_CONFIG, newAccountAuthentication: 'login'
    }, async () => {
      await emitAuthenticate({strategy: 'bedrock-authn-token', id, email});
    });
    const {meta} = await brAccount.get({id});
    should.not.exist(meta.policy);
  });
});
