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
