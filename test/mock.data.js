/*!
 * Copyright (c) 2019-2022 Digital Bazaar, Inc. All rights reserved.
 */
import * as helpers from './helpers.js';

export const mockData = {};

const accounts = mockData.accounts = {};

let email = 'will-be-updated@example.com';
accounts[email] = {};
accounts[email].account = helpers.createAccount(email);
accounts[email].meta = {};

email = 'alpha@example.com';
accounts[email] = {};
accounts[email].account = helpers.createAccount(email);
accounts[email].meta = {};

// multiple accounts one email
email = 'multi@example.com';
accounts[email] = {};
accounts[email].account = helpers.createAccount(email);
accounts[email + 2] = {};
accounts[email + 2].account = helpers.createAccount(email);
accounts[email + 3] = {};
accounts[email + 3].account = helpers.createAccount(email);

// accounts with fixed IDs that have per-account policies in `test.config.js`
email = 'policy-a@example.com';
accounts[email] = {};
accounts[email].account = {
  id: 'urn:uuid:5d8c2f0e-6a4b-4e7d-9a3c-1b2e3f4a5b01', email
};
accounts[email].meta = {};

email = 'policy-b@example.com';
accounts[email] = {};
accounts[email].account = {
  id: 'urn:uuid:5d8c2f0e-6a4b-4e7d-9a3c-1b2e3f4a5b02', email
};
accounts[email].meta = {};
