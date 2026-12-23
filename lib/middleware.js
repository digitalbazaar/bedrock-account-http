/*!
 * Copyright (c) 2026 Digital Bazaar, Inc.
 */
import * as bedrock from '@bedrock/core';
import * as brZCapStorage from '@bedrock/zcap-storage';
import * as Ed25519Multikey from '@digitalbazaar/ed25519-multikey';
import {
  authorizeZcapInvocation as _authorizeZcapInvocation,
  authorizeZcapRevocation as _authorizeZcapRevocation
} from '@digitalbazaar/ezcap-express';
import {documentLoader as brDocLoader} from '@bedrock/jsonld-document-loader';
import {didIo} from '@bedrock/did-io';
import {
  Ed25519Signature2020
} from '@digitalbazaar/ed25519-signature-2020';

const {config, util: {BedrockError}} = bedrock;

// calls ezcap-express's authorizeZcapInvocation w/constant params, exposing
// only those params that change in this module
export function authorizeZcapInvocation({
  getExpectedValues, getRootController
}) {
  const {authorizeZcapInvocationOptions} = bedrock.config['account-http'];
  return _authorizeZcapInvocation({
    documentLoader, getExpectedValues, getRootController,
    getVerifier,
    inspectCapabilityChain,
    onError,
    suiteFactory,
    ...authorizeZcapInvocationOptions
  });
}

/**
 * Creates middleware for signed account creation. A request that has no zcap
 * invocation headers passes through unchanged. A request that has them must
 * pass `authorize`, or it is rejected with a 403; it never falls back to
 * unsigned account creation. On success, `req.accountCreator` is set to
 * `{controller, invoker}`, where `controller` is the allow-listed root
 * controller and `invoker` is the controller of the key that signed the
 * request.
 *
 * @param {object} options - Options to use.
 * @param {Array<Function>} options.authorize - The middleware returned by
 *   `authorizeZcapInvocation()` for the account creation route.
 *
 * @returns {Function} An Express.js style middleware route handler.
 */
export function authorizeAccountCreation({authorize}) {
  const [parseInvocation, verifyInvocation] = authorize;
  return function authorizeAccountCreationMiddleware(req, res, next) {
    if(!_hasZcapInvocation({req})) {
      return next();
    }
    if(config['account-http'].accountCreationAllowList.length === 0) {
      return next(new BedrockError(
        'Signed account creation is not enabled.', 'NotAllowedError', {
          httpStatusCode: 403,
          public: true,
        }));
    }
    parseInvocation(req, res, err => {
      if(err) {
        return next(err);
      }
      verifyInvocation(req, res, err => {
        if(err) {
          return next(err);
        }
        _setAccountCreator({req}).then(() => next(), next);
      });
    });
  };
}

// creates middleware for revocation of zcaps for account creation
export function authorizeZcapRevocation() {
  return _authorizeZcapRevocation({
    documentLoader,
    expectedHost: config.server.host,
    async getRootController() {
      // root controller(s) for account creation is found in its allow list
      return config['account-http'].accountCreationAllowList;
    },
    getVerifier,
    inspectCapabilityChain,
    onError,
    suiteFactory
  });
}

async function documentLoader(url) {
  let document;
  if(url.startsWith('did:')) {
    document = await didIo.get({did: url});
    return {
      contextUrl: null,
      documentUrl: url,
      document
    };
  }

  // finally, try the bedrock document loader
  return brDocLoader(url);
}

// hook used to verify zcap invocation HTTP signatures
async function getVerifier({keyId, documentLoader}) {
  const {document} = await documentLoader(keyId);
  const key = await Ed25519Multikey.from(document);
  const verificationMethod = await key.export(
    {publicKey: true, includeContext: true});
  const verifier = key.verifier();
  return {verifier, verificationMethod};
}

async function inspectCapabilityChain({
  capabilityChain, capabilityChainMeta
}) {
  // if capability chain has only root, there's nothing to check as root
  // zcaps cannot be revoked
  if(capabilityChain.length === 1) {
    return {valid: true};
  }

  // collect capability IDs and delegators for all delegated capabilities in
  // chain (skip root) so they can be checked for revocation
  const capabilities = [];
  for(const [i, capability] of capabilityChain.entries()) {
    // skip root zcap, it cannot be revoked
    if(i === 0) {
      continue;
    }
    const [{purposeResult}] = capabilityChainMeta[i].verifyResult.results;
    if(purposeResult && purposeResult.delegator) {
      capabilities.push({
        capabilityId: capability.id,
        delegator: purposeResult.delegator.id,
      });
    }
  }

  const revoked = await brZCapStorage.revocations.isRevoked({capabilities});
  if(revoked) {
    return {
      valid: false,
      error: new Error(
        'One or more capabilities in the chain have been revoked.')
    };
  }

  return {valid: true};
}

function onError({error}) {
  if(!(error instanceof BedrockError)) {
    // always expose cause message and name; expose cause details as
    // BedrockError if error is marked public
    let details = {};
    if(error.details && error.details.public) {
      details = error.details;
    }
    error = new BedrockError(
      error.message,
      error.name || 'NotAllowedError', {
        ...details,
        public: true,
      }, error);
  }
  throw new BedrockError(
    'Authorization error.', 'NotAllowedError', {
      httpStatusCode: 403,
      public: true,
    }, error);
}

// hook used to create suites for verifying zcap delegation chains
async function suiteFactory() {
  return new Ed25519Signature2020();
}

function _hasZcapInvocation({req}) {
  const authorization = req.get('authorization');
  return req.get('capability-invocation') !== undefined ||
    (typeof authorization === 'string' &&
      authorization.toLowerCase().startsWith('signature '));
}

// sets `req.accountCreator` from a verified zcap invocation
async function _setAccountCreator({req}) {
  const {dereferencedChain, invoker} = req.zcap;
  let controller = invoker;
  if(dereferencedChain.length > 1) {
    // the first delegated zcap was delegated by the root controller; get
    // that controller from its delegation proof's verification method
    const proofs = [].concat(dereferencedChain[1].proof);
    const proof = proofs.find(p => p.proofPurpose === 'capabilityDelegation');
    const {document} = await documentLoader(proof.verificationMethod);
    controller = document.controller;
  }
  // the root zcap's controller is the allow list, so this always passes
  // once the zcap invocation has been verified
  const {accountCreationAllowList} = config['account-http'];
  if(!accountCreationAllowList.includes(controller)) {
    throw new BedrockError(
      'Authorization error.', 'NotAllowedError', {
        httpStatusCode: 403,
        public: true,
      });
  }
  req.accountCreator = {controller, invoker};
}
