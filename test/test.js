/*!
 * Copyright (c) 2016-2026 Digital Bazaar, Inc.
 */
import {passport} from '@bedrock/passport';
import sinon from 'sinon';
global.passportStub = sinon.stub(passport, 'authenticate');

import * as bedrock from '@bedrock/core';
import '@bedrock/account';
import '@bedrock/account-http';
import '@bedrock/mongodb';
import '@bedrock/security-context';
import '@bedrock/test';
import '@bedrock/zcap-storage';

bedrock.start();
