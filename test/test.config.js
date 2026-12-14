/*!
 * Copyright (c) 2012-2022 Digital Bazaar, Inc. All rights reserved.
 */
import {config} from '@bedrock/core';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import '@bedrock/mongodb';
import '@bedrock/express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

config.mocha.tests.push(path.join(__dirname, 'mocha'));

// MongoDB
config.mongodb.name = 'bedrock_account_http_test';
config.mongodb.dropCollections = {};
config.mongodb.dropCollections.onInit = true;
config.mongodb.dropCollections.collections = [];

// enable sessions
config.express.useSession = true;

// per-account policies; account B is in both settings, so its
// `policyManagement.policyAssignments.accounts` entry is used
config['account-http'].accountPolicies = {
  'urn:uuid:5d8c2f0e-6a4b-4e7d-9a3c-1b2e3f4a5b01': {
    meters: {create: {'urn:uuid:product-a': true}}
  },
  'urn:uuid:5d8c2f0e-6a4b-4e7d-9a3c-1b2e3f4a5b02': {
    meters: {create: {'urn:uuid:from-account-policies': true}}
  }
};
config.account.policyManagement.policyAssignments.accounts = {
  'urn:uuid:5d8c2f0e-6a4b-4e7d-9a3c-1b2e3f4a5b02': {
    meters: {create: {'urn:uuid:from-policy-overrides': true}}
  }
};
