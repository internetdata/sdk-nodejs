// What a capped answer raises, as a class a catch can name: `CappedAnswerError` is an
// `InternetDataError` of kind `quota_exceeded`, whose `result` is the call's answer, and a 429
// `quota_exceeded`, which carries no answer, is not one.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import * as sdk from '../dist/index.js';

const { CappedAnswerError, InternetData, InternetDataError } = sdk;

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
const caseOf = (name) => data.lookup.find((c) => c.name === name);
const CAPPED = caseOf('free-key-basics-answer');
const ASN = caseOf('asn-cap-reached-answer');
const DOMAIN = caseOf('domain-cap-reached-answer');

const serving = (body, options = {}) => new InternetData({
    apiKey: 'key', fetch: async () => Response.json(body), ...options,
});

async function caught(call) {
    try {
        await call();
    } catch (err) {
        return err;
    }
    assert.fail('the call did not raise');
}

function assertCapped(err) {
    assert.ok(CappedAnswerError !== undefined, 'CappedAnswerError is exported');
    assert.ok(err instanceof CappedAnswerError, `raised ${err?.name}`);
    assert.ok(err instanceof InternetDataError);
    assert.equal(err.name, 'CappedAnswerError');
    assert.equal(err.kind, 'quota_exceeded');
    assert.equal(err.retryable, false);
    assert.equal(err.status, 200);
    assert.equal(err.result.capReached, true);
}

test('a capped lookup and myIp raise a CappedAnswerError, with the basics as its result', async () => {
    const lookup = await caught(() => serving(CAPPED.body).lookup(CAPPED.target));
    assertCapped(lookup);
    assert.equal(lookup.result.ip, CAPPED.target);
    assert.equal(lookup.result.isTor, false);
    assert.equal(lookup.result.isVpn, undefined);
    assert.equal(lookup.result.company, undefined);
    const myIp = await caught(() => serving(CAPPED.body).myIp());
    assertCapped(myIp);
    assert.equal(myIp.result.ip, CAPPED.target);
});

test('a capped AS and domain lookup raise a CappedAnswerError carrying their own answer', async () => {
    const asn = await caught(() => serving(ASN.body).lookupAsn(ASN.target));
    assertCapped(asn);
    assert.equal(asn.result.asn, ASN.body.asn);
    const domain = await caught(() => serving(DOMAIN.body).lookupDomain(DOMAIN.target));
    assertCapped(domain);
    assert.equal(domain.result.domain, DOMAIN.body.domain);
});

test('a cache hit and a batch entry on a capped answer are CappedAnswerErrors too', async () => {
    const client = serving(CAPPED.body);
    assertCapped(await caught(() => client.lookup(CAPPED.target)));
    assertCapped(await caught(() => client.lookup(CAPPED.target)));
    const batch = await new InternetData({
        apiKey: 'key', fetch: async () => Response.json({ results: { [CAPPED.target]: CAPPED.body }, errors: {} }),
    }).lookupBatch([CAPPED.target]);
    assertCapped(batch.get(CAPPED.target));
    assert.equal(batch.get(CAPPED.target).result.ip, CAPPED.target);
});

test('a 429 quota_exceeded carries no result and is no CappedAnswerError', async () => {
    const spent = new InternetData({
        retries: 0, fetch: async () => new Response(JSON.stringify({ error: 'quota' }), { status: 429 }),
    });
    const err = await caught(() => spent.lookup(CAPPED.target));
    assert.equal(err.kind, 'quota_exceeded');
    assert.equal(err.status, 429);
    assert.equal(err.result, undefined);
    assert.ok(err instanceof InternetDataError);
    assert.equal(err instanceof CappedAnswerError, false);
});
