// The published package looking an address, an AS and a domain up against the
// live API: keyless on prod and staging, and on staging with the CI key, whose
// organization is on the free plan, so its answer carries every field while the
// organization's full answers for the UTC day last, and past them the call raises
// quota_exceeded with the basics as its result.
//
// What a served answer must satisfy whatever the plan: every member the spec
// requires; a member the plan leaves out is ABSENT, never false or empty; an
// empty detail object means its flag is false.

import assert from 'node:assert/strict';
import { test } from 'node:test';

// A namespace import, because a named import of an export the installed version
// lacks fails the whole file at link time instead of skipping.
import * as internetdata from '@internetdata/internetdata';

import { skipForNoKey, stagingKey } from '../lib/key.mjs';
import { INSTALLED_VERSION, needsVersion, requestFacts } from '../lib/staging.mjs';

const NOT_YET = needsVersion('3.0.0', 'a capped answer raising');
const NO_KEY = NOT_YET || skipForNoKey();

const PROD_API = 'https://api.internetdata.io';
const STAGING_API = 'https://api-staging.internetdata.io';

// A stable hosting address, and the one the README teaches.
const PROBE = '146.70.116.130';

const FLAGS = ['is_bogon', 'is_tor', 'is_relay', 'is_anycast'];
// Paid plans and a free key's full answers only: absent from the basics, the eight flags, `company` and
// `abuse` among them.
const PAID = [
    'is_vpn', 'is_hosting', 'vpn', 'hosting', 'whois', 'rwhois', 'reverse_ip', 'hosted_domains', 'is_bot', 'is_carrier',
    'is_satellite', 'is_ssh', 'is_smtp', 'is_web', 'is_dns_resolver', 'is_bittorrent', 'company', 'abuse',
];
const PAID_IN = { location: ['city', 'latitude'] };

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

function clientFor(baseUrl, key, onRequest = () => {}) {
    return new internetdata.InternetData({
        ...(baseUrl === undefined ? {} : { baseUrl: baseUrl }),
        ...(key === '' ? {} : { apiKey: key }),
        fetch: async (...args) => {
            onRequest({ ...requestFacts(args, key), ips: await batchAddresses(args) });
            return fetch(...args);
        },
    });
}

// The addresses a POST carried, read off a CLONE so the request still sends its
// body. Addresses are the one part of a body worth remembering, and no secret.
async function batchAddresses(args) {
    const input = args[0];
    if (typeof input === 'string' || input.method !== 'POST') {
        return undefined;
    }
    return JSON.parse(await input.clone().text()).ips;
}

function assertBasics(result, label) {
    assert.equal(result.ip, PROBE, label);
    for (const flag of FLAGS) {
        assert.equal(typeof result[camel(flag)], 'boolean', `${label}: ${flag} is required`);
    }
    assert.equal(result.isBogon, false, label);
    for (const member of PAID) {
        assert.ok(!(member in result.raw), `${label}: ${member} is served without a key`);
        assert.ok(!(camel(member) in result), `${label}: ${member} must be absent, not false or empty`);
    }
    for (const [object, members] of Object.entries(PAID_IN)) {
        for (const member of members) {
            assert.ok(!(member in result[object]), `${label}: ${object}.${member} must be absent`);
        }
    }
    assert.deepEqual(result.tor, result.isTor ? result.tor : {}, `${label}: tor is {} when is_tor is false`);
}

// The key's organization usually has its day's full lookups spent, so a keyed lookup either answers with every
// field and `cap_reached` false, or raises quota_exceeded whose result is the basics with it true. Never a count
// or a fixed field set: which one a run sees depends on how many lookups the day has had.
async function fullOrCapped(call, label) {
    let answer;
    let capped;
    try {
        answer = await call();
    } catch (err) {
        assert.ok(err instanceof internetdata.InternetDataError, `${label}: ${err}`);
        assert.equal(err.kind, 'quota_exceeded', `${label}: ${err.message}`);
        assert.equal(err.status, 200, label);
        assert.equal(err.retryable, false, label);
        assert.equal(err.result.capReached, true, `${label}: the error carries the answer with the basics`);
        capped = err.result;
    }
    return { answer: answer, capped: capped };
}

for (const [env, baseUrl] of [['prod', undefined], ['staging', STAGING_API]]) {
    test(`a keyless lookup on ${env} answers the basics`, { skip: NOT_YET }, async () => {
        const sent = [];
        const keyless = clientFor(baseUrl, '', (fact) => sent.push(fact));

        assertBasics(await keyless.lookup(PROBE), env);
        assert.deepEqual(sent.map((f) => `${f.origin}${f.path}`), [`${baseUrl ?? PROD_API}/${PROBE}`]);
        console.log(`testing @internetdata/internetdata@${INSTALLED_VERSION} against ${baseUrl ?? PROD_API}`);
    });

    test(`a keyless AS and domain lookup on ${env} leave the paid members out`, { skip: NOT_YET }, async () => {
        const keyless = clientFor(baseUrl, '');

        const asn = await keyless.lookupAsn(9009);
        assert.equal(asn.asn, 9009);
        assert.equal(typeof asn.registry, 'string');
        for (const member of ['numIps', 'whois', 'prefixes']) {
            assert.ok(!(member in asn), `${env}: ${member} must be absent without a key`);
        }
        const domain = await keyless.lookupDomain('example.com');
        assert.equal(domain.domain, 'example.com');
        assert.equal(typeof domain.isRegistered, 'boolean');
        for (const member of ['isDisposable', 'dns', 'ipRanges']) {
            assert.ok(!(member in domain), `${env}: ${member} must be absent without a key`);
        }
    });

    test(`myIp on ${env} answers the address it saw`, { skip: NOT_YET }, async () => {
        const me = await clientFor(baseUrl, '').myIp();
        assert.equal(typeof me.ip, 'string');
        assert.equal(me.isBogon, false);
    });
}

test('a bogon is answered without touching the network', { skip: NOT_YET }, async () => {
    const offline = new internetdata.InternetData({
        fetch: () => {
            throw new Error('the bogon path reached the network');
        },
    });

    const r = await offline.lookup('10.0.0.1');

    assert.equal(r.isBogon, true);
    assert.equal(r.isVpn, false);
    assert.deepEqual(r.vpn, {});
    assert.deepEqual(r.web, []);
    assert.equal(internetdata.isBogon('10.0.0.1'), true, 'the standalone export must agree');
});

test('a keyless batch is refused as unauthorized, once, and its bogon still answered', { skip: NOT_YET }, async () => {
    const sent = [];
    const keyless = clientFor(STAGING_API, '', (fact) => sent.push(fact));

    // Two addresses on the wire: a keyless batch of one is answered as its lookup.
    const got = await keyless.lookupBatch([PROBE, '8.8.8.8', '10.0.0.1']);

    assert.equal(got.get('10.0.0.1').isBogon, true);
    for (const ip of [PROBE, '8.8.8.8']) {
        const refused = got.get(ip);
        assert.ok(refused instanceof internetdata.InternetDataError, `${ip}: a batch without a key must fail`);
        assert.equal(refused.kind, 'unauthorized');
        assert.equal(refused.status, 401);
        assert.equal(refused.retryable, false);
    }
    assert.deepEqual(sent.map((f) => f.path), ['/batch'], 'one request, never retried');
    assert.deepEqual([...sent[0].ips].sort(), [PROBE, '8.8.8.8'].sort(), 'the bogon stayed off the wire');
});

// The authorization server is the apex, so a client on the API host signs in there.
test('a client on the API host authenticates at the apex', { skip: NOT_YET }, async () => {
    const sent = [];
    const metadata = await clientFor(STAGING_API, '', (fact) => sent.push(fact)).oauth.metadata();

    assert.equal(metadata.issuer, 'https://staging.internetdata.io');
    assert.deepEqual(sent.map((f) => f.origin), ['https://staging.internetdata.io']);
});

test("the CI key's lookup has every field, or raises quota_exceeded with the basics", { skip: NO_KEY }, async () => {
    const sent = [];
    const keyed = clientFor(STAGING_API, stagingKey(), (fact) => sent.push(fact));

    const { answer, capped } = await fullOrCapped(() => keyed.lookup(PROBE), 'lookup');

    // Without this the answer is indistinguishable from a keyless one.
    assert.ok(sent.length > 0 && sent.every((f) => f.carriedKey), 'the key never reached the wire');
    assert.equal(sent.length, 1, 'a capped answer is never retried');
    assert.ok(!('trial_expired' in (answer ?? capped).raw), 'the API dropped trial_expired');
    if (answer !== undefined) {
        assert.equal(answer.ip, PROBE);
        assert.equal(answer.capReached, false, 'a returned answer is never the capped one');
        assert.equal(answer.raw.cap_reached, false);
        for (const member of ['is_vpn', 'is_bot', 'company', 'abuse']) {
            assert.ok(member in answer.raw, `${member} is served with the full answers`);
        }
        assert.equal('isVpn' in answer, true);
    } else {
        assert.equal(capped.ip, PROBE);
        for (const member of PAID) {
            assert.ok(!(member in capped.raw), `${member} is absent from the basics`);
            assert.ok(!(camel(member) in capped), `${member} reads absent, never false or empty`);
        }
    }
});

test("the CI key's entitlement names its plan and its usage", { skip: NO_KEY }, async () => {
    const sent = [];
    const ent = await clientFor(STAGING_API, stagingKey(), (fact) => sent.push(fact)).myEntitlement();

    assert.ok(sent.length > 0 && sent.every((f) => f.carriedKey), 'the key never reached the wire');
    assert.equal(typeof ent.plan.key, 'string');
    assert.equal(typeof ent.usage.requests, 'number');
    assert.ok(ent.usage.hard_limit === null || typeof ent.usage.hard_limit === 'number');
});

test("the CI key's batch of two is refused as a bad request, once", { skip: NO_KEY }, async () => {
    const sent = [];
    const keyed = clientFor(STAGING_API, stagingKey(), (fact) => sent.push(fact));

    const got = await keyed.lookupBatch([PROBE, '8.8.8.8']);

    for (const ip of [PROBE, '8.8.8.8']) {
        const refused = got.get(ip);
        assert.ok(refused instanceof internetdata.InternetDataError, `${ip}: a free-plan batch of two must fail`);
        assert.equal(refused.kind, 'bad_request');
        assert.equal(refused.status, 402);
        assert.equal(refused.retryable, false);
    }
    assert.deepEqual(sent.map((f) => f.path), ['/batch'], 'one request, never retried');
    assert.ok(sent[0].carriedKey, 'the key never reached the wire');
});

test("the CI key's batch of one is answered, or is its own quota_exceeded", { skip: NO_KEY }, async () => {
    const got = await clientFor(STAGING_API, stagingKey()).lookupBatch(['8.8.4.4']);

    // The entry is the answer with every field, or its own quota_exceeded carrying the basics.
    const entry = got.get('8.8.4.4');
    if (entry instanceof internetdata.InternetDataError) {
        assert.equal(entry.kind, 'quota_exceeded', entry.message);
        assert.equal(entry.status, 200);
        assert.equal(entry.result.capReached, true);
    } else {
        assert.equal(entry.capReached, false);
    }
});
