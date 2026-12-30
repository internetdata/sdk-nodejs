// The account calls: what each sends, how each answer is read, and what is sent again, hidden or refused.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspect } from 'node:util';

import { InternetData, InternetDataError } from '../dist/index.js';
import * as shapes from '../dist/accountShapes.js';
import { withoutBackoff } from './backoff.mjs';

const BASE = 'https://api.example.test';
const AT = '2026-12-30T06:00:00Z';
const ID = '1f0c2c6e-6a43-4a57-9d55-9d4a5a1a0b11';
const D = `/api/v1/iam/delivery/destinations`;

const WIRE_DESTINATION = {
    id: ID, kind: 'webhook', name: 'n', state: 'draft', next: 'test', target: 't', config: { url: 'u', pathStyle: true },
    mode: null, retention_days: 7,
    files: [{ dataset_id: 'd', format: 'csvgz', build: 'b', sha256: 's', path: 'p', delivered: AT }],
    host_key_fingerprints: ['f'], paused_reason: 'user', failing_since: AT, last_error: 'e', last_success: AT,
    verified: AT, set_up_by: { type: 'apikey', id: 'k', name: null }, created: AT, updated: AT,
};
const DESTINATION = {
    id: ID, kind: 'webhook', name: 'n', state: 'draft', next: 'test', target: 't', config: { url: 'u', pathStyle: true },
    mode: null, retentionDays: 7,
    files: [{ datasetId: 'd', format: 'csvgz', build: 'b', sha256: 's', path: 'p', delivered: AT }],
    hostKeyFingerprints: ['f'], pausedReason: 'user', failingSince: AT, lastError: 'e', lastSuccess: AT,
    verified: AT, setUpBy: { type: 'apikey', id: 'k', name: null }, created: AT, updated: AT,
};
const RESULT = [
    { rc: 'SUCCESS', destination: WIRE_DESTINATION, setup: { trust_policy: { Version: '1' } }, signing_secret: 'whsec_A' },
    { rc: 'SUCCESS', destination: DESTINATION, setup: { trust_policy: { Version: '1' } }, signingSecret: 'whsec_A' },
];
const HISTORY = [
    {
        rc: 'SUCCESS', total: 3, attempts: [{
            id: 'a', destination_id: ID, destination_name: 'n', kind: 's3', dataset_id: null, format: 'mmdb',
            build: 'b', outcome: 'failed', trigger: 'new_build', error_code: 'X', error: 'e', bytes: 5, duration_ms: 6,
            created: AT,
        }],
    },
    {
        rc: 'SUCCESS', total: 3, attempts: [{
            id: 'a', destinationId: ID, destinationName: 'n', kind: 's3', datasetId: null, format: 'mmdb',
            build: 'b', outcome: 'failed', trigger: 'new_build', errorCode: 'X', error: 'e', bytes: 5, durationMs: 6,
            created: AT,
        }],
    },
];
const ALERT = { id: ID, name: '', label: '70%', threshold_pct: 70, created: AT, updated: AT };
const ALERT_OUT = { id: ID, name: '', label: '70%', thresholdPct: 70, created: AT, updated: AT };
const KEY_ANSWER = [
    {
        rc: 'SUCCESS', id: ID, name: 'n', key: 'ak_secret', key_prefix: 'ak_', allowed_cidrs: ['1.2.3.0/24'],
        allowed_scopes: ['ip.lookup'], expires: null,
    },
    {
        rc: 'SUCCESS', id: ID, name: 'n', key: 'ak_secret', keyPrefix: 'ak_', allowedCidrs: ['1.2.3.0/24'],
        allowedScopes: ['ip.lookup'], expires: null,
    },
];
const PLANS = [
    {
        rc: 'SUCCESS', currency: 'USD', current: { key: 'k', name: 'n', interval: null },
        scheduled: { key: 'k', name: 'n', interval: 'month', effective_at: null }, blocked_by: 'SOMETHING_NEW',
        plans: [{
            key: 'k', name: 'n', tier: 't', requests_per_month: 10, overage_cents_per_1000: 1.5,
            prices: [{ interval: 'month', amount_cents: 100, payment_url: null }],
        }],
    },
    {
        rc: 'SUCCESS', currency: 'USD', current: { key: 'k', name: 'n', interval: null },
        scheduled: { key: 'k', name: 'n', interval: 'month', effectiveAt: null }, blockedBy: 'SOMETHING_NEW',
        plans: [{
            key: 'k', name: 'n', tier: 't', requestsPerMonth: 10, overageCentsPer1000: 1.5,
            prices: [{ interval: 'month', amountCents: 100, paymentUrl: null }],
        }],
    },
];
const RC = [{ rc: 'SUCCESS' }, undefined];

const REQUEST = {
    kind: 's3', name: 'n', config: { roleArn: 'r' }, secret: { accessKeyId: 'a' }, sasUrl: 'https://sas', mode: 'archive',
    retentionDays: null, files: [{ datasetId: 'd', format: 'mmdb' }],
};
const WIRE_REQUEST = {
    kind: 's3', name: 'n', config: { roleArn: 'r' }, secret: { accessKeyId: 'a' }, sas_url: 'https://sas',
    mode: 'archive', retention_days: null, files: [{ dataset_id: 'd', format: 'mmdb' }],
};
const { kind: _kind, ...WIRE_UPDATE } = WIRE_REQUEST;

// Every method: the call, what it sends, what the stub answers and what comes back. `reads` marks the retried ones.
const CALLS = [
    ['delivery.list', (c) => c.delivery.list(), 'GET', D, undefined, [
        { rc: 'SUCCESS', destinations: [WIRE_DESTINATION], limits: { s3_compatible: { max: 2, used: 1 } } },
        { rc: 'SUCCESS', destinations: [DESTINATION], limits: { s3_compatible: { max: 2, used: 1 } } },
    ], true],
    ['delivery.get', (c) => c.delivery.get(ID), 'GET', `${D}/${ID}`, undefined, RESULT, true],
    ['delivery.create', (c) => c.delivery.create(REQUEST), 'POST', D, WIRE_REQUEST, RESULT],
    ['delivery.update', (c) => c.delivery.update(ID, { ...REQUEST, resetHostKey: true }), 'PUT', `${D}/${ID}`,
        { ...WIRE_UPDATE, reset_host_key: true }, RESULT],
    ['delivery.delete', (c) => c.delivery.delete(ID), 'DELETE', `${D}/${ID}`, undefined, RC],
    ['delivery.test', (c) => c.delivery.test(ID), 'POST', `${D}/${ID}/test`, undefined, [
        {
            rc: 'SUCCESS', ok: false, steps: [{ step: 's', ok: false, warning: true, code: 'C', detail: 'd' }],
            fingerprints: ['f'],
        },
        {
            rc: 'SUCCESS', ok: false, steps: [{ step: 's', ok: false, warning: true, code: 'C', detail: 'd' }],
            fingerprints: ['f'],
        },
    ]],
    ['delivery.activate', (c) => c.delivery.activate(ID), 'POST', `${D}/${ID}/activate`, undefined, RESULT],
    ['delivery.pause', (c) => c.delivery.pause(ID), 'POST', `${D}/${ID}/pause`, undefined, RESULT],
    ['delivery.resume', (c) => c.delivery.resume(ID), 'POST', `${D}/${ID}/resume`, undefined, RESULT],
    ['delivery.deliverNow', (c) => c.delivery.deliverNow(ID), 'POST', `${D}/${ID}/deliver`, undefined,
        [{ rc: 'SUCCESS', due: 0 }, { rc: 'SUCCESS', due: 0 }]],
    ['delivery.deliverNow full', (c) => c.delivery.deliverNow(ID, { full: true }), 'POST', `${D}/${ID}/deliver`,
        { full: true }, [{ rc: 'SUCCESS' }, { rc: 'SUCCESS' }]],
    ['delivery.history', (c) => c.delivery.history(), 'GET', '/api/v1/iam/delivery/history', undefined, HISTORY, true],
    ['delivery.history of one', (c) => c.delivery.history({ destinationId: ID, page: 0, pageSize: 1000 }), 'GET',
        `${D}/${ID}/history?page=0&page_size=1000`, undefined, HISTORY, true],
    ['delivery.webhookAttempts', (c) => c.delivery.webhookAttempts(ID, { limit: -1, iterator: 'a+b&c' }), 'GET',
        `${D}/${ID}/webhook-attempts?limit=-1&iterator=a%2Bb%26c`, undefined, [
            {
                rc: 'SUCCESS', next: null, attempts: [{
                    id: 'a', msg_id: 'm', event_type: null, dataset: 'd', status_code: 500, status: 2, response: 'r',
                    created: AT,
                }],
            },
            {
                rc: 'SUCCESS', next: null, attempts: [{
                    id: 'a', msgId: 'm', eventType: null, dataset: 'd', statusCode: 500, status: 2, response: 'r',
                    created: AT,
                }],
            },
        ], true],
    ['delivery.resendWebhook', (c) => c.delivery.resendWebhook(ID, 'msg 1'), 'POST',
        `${D}/${ID}/webhook-attempts/msg%201/resend`, undefined, RC],
    ['delivery.secret', (c) => c.delivery.secret(ID), 'GET', `${D}/${ID}/secret`, undefined,
        [{ rc: 'SUCCESS', secret: 'whsec_B' }, 'whsec_B'], true],
    ['delivery.rotateSecret', (c) => c.delivery.rotateSecret(ID), 'POST', `${D}/${ID}/secret/rotate`, undefined,
        [{ rc: 'SUCCESS', signing_secret: 'whsec_C' }, 'whsec_C']],
    ['delivery.rotateSecret unread', (c) => c.delivery.rotateSecret(ID), 'POST', `${D}/${ID}/secret/rotate`,
        undefined, [{ rc: 'SUCCESS' }, undefined]],
    ['usage.series', (c) => c.usage.series({ since: new Date(AT), until: '2026-12-30T07:00:00+01:00', by: 'new' }),
        'GET', '/api/v1/iam/usage?since=2026-12-30T06%3A00%3A00.000Z&until=2026-12-30T07%3A00%3A00%2B01%3A00&by=new',
        undefined, [
            {
                rc: 'SUCCESS', since: AT, until: AT, grain: 'hour', exact: false, total: 2,
                series: [{ value: 'v', label: 'l', total: 2, points: [{ time: AT, count: 2 }] }],
            },
            {
                rc: 'SUCCESS', since: AT, until: AT, grain: 'hour', exact: false, total: 2,
                series: [{ value: 'v', label: 'l', total: 2, points: [{ time: AT, count: 2 }] }],
            },
        ], true],
    ['usage.top', (c) => c.usage.top({ by: 'client_ip' }), 'GET', '/api/v1/iam/usage/top?by=client_ip', undefined, [
        {
            rc: 'SUCCESS', since: AT, until: AT, by: 'client_ip', total: null, through: '2026-12-29',
            rows: [{ value: 'v', label: 'l', count: 1 }],
        },
        {
            rc: 'SUCCESS', since: AT, until: AT, by: 'client_ip', total: null, through: '2026-12-29',
            rows: [{ value: 'v', label: 'l', count: 1 }],
        },
    ], true],
    ['usage.listAlerts', (c) => c.usage.listAlerts(), 'GET', '/api/v1/iam/usage/alerts', undefined,
        [{ rc: 'SUCCESS', alerts: [ALERT], max: 5 }, { rc: 'SUCCESS', alerts: [ALERT_OUT], max: 5 }], true],
    ['usage.createAlert', (c) => c.usage.createAlert({ name: 'n', thresholdPct: 80 }), 'POST',
        '/api/v1/iam/usage/alerts', { name: 'n', threshold_pct: 80 }, [{ rc: 'SUCCESS', alert: ALERT }, ALERT_OUT]],
    ['usage.updateAlert', (c) => c.usage.updateAlert(ID, { name: '' }), 'PUT', `/api/v1/iam/usage/alerts/${ID}`,
        { name: '' }, [{ rc: 'SUCCESS', alert: ALERT }, ALERT_OUT]],
    ['usage.deleteAlert', (c) => c.usage.deleteAlert(ID), 'DELETE', `/api/v1/iam/usage/alerts/${ID}`, undefined, RC],
    ['apiKeys.create', (c) => c.apiKeys.create({
        name: 'n', allowedScopes: ['ip.lookup'], allowedCidrs: ['1.2.3.0/24'], expires: null,
    }), 'POST', '/api/v1/iam/apikeys',
    { name: 'n', allowed_scopes: ['ip.lookup'], allowed_cidrs: ['1.2.3.0/24'], expires: null }, KEY_ANSWER],
    ['apiKeys.create dated', (c) => c.apiKeys.create({ name: 'n', expires: new Date(AT) }), 'POST',
        '/api/v1/iam/apikeys', { name: 'n', expires: '2026-12-30T06:00:00.000Z' }, KEY_ANSWER],
    ['apiKeys.rotateSelf', (c) => c.apiKeys.rotateSelf(), 'POST', '/api/v1/iam/apikeys/self/rotate', undefined,
        KEY_ANSWER],
    ['apiKeys.revokeSelf', (c) => c.apiKeys.revokeSelf(), 'POST', '/api/v1/iam/apikeys/self/revoke', undefined, RC],
    ['billing.plans', (c) => c.billing.plans(), 'GET', '/api/v1/iam/billing/plans', undefined, PLANS, true],
];

function stub(reply, options = {}) {
    const sent = [];
    const fetch = async (input) => {
        const text = await input.clone().text();
        sent.push({
            method: input.method, url: input.url, authorization: input.headers.get('authorization'),
            body: text === '' ? undefined : JSON.parse(text),
        });
        return reply(input);
    };
    return { sent: sent, client: new InternetData({ apiKey: 'test-key', baseUrl: BASE, fetch: fetch, ...options }) };
}

function json(body, status = 200, headers = {}) {
    return () => new Response(JSON.stringify(body), {
        status: status, headers: { 'content-type': 'application/json', ...headers },
    });
}

async function failure(promise) {
    try {
        await promise;
    } catch (err) {
        assert.ok(err instanceof InternetDataError, `${err}`);
        return err;
    }
    assert.fail('the call did not fail');
}

test('each account call sends its request and reads every member of its answer', async () => {
    for (const [name, call, method, path, body, [wire, expected]] of CALLS) {
        const c = stub(json(wire, name === 'delivery.create' ? 201 : 200));
        assert.deepEqual(await call(c.client), expected, name);
        assert.deepEqual(c.sent, [{
            method: method, url: `${BASE}${path}`, authorization: 'Bearer test-key', body: body,
        }], name);
    }
});

test('a call that reads is retried, and every other is sent once, whatever fails', async () => {
    for (const [name, call, , , , , reads] of CALLS) {
        for (const reply of [json({ rc: 'UNAVAILABLE' }, 503), () => { throw new TypeError('fetch failed'); }]) {
            const c = stub(reply);
            await withoutBackoff(() => failure(call(c.client)));
            assert.equal(c.sent.length, reads ? 3 : 1, name);
        }
    }
});

test('an answer that cannot be read is a server_error, retried only on a read', async () => {
    for (const [name, call, , , , [wire], reads] of CALLS) {
        const bodies = [{}, [], { ...wire, rc: null }, { ...wire, rc: 1 }];
        for (const bad of bodies) {
            const c = stub(json(bad));
            const err = await withoutBackoff(() => failure(call(c.client)));
            assert.deepEqual([err.kind, err.status], ['server_error', 200], `${name} ${JSON.stringify(bad)}`);
            assert.equal(c.sent.length, reads ? 3 : 1, name);
        }
    }
});

test('a member absent, null, mistyped or wrongly dated fails the answer at any depth', async () => {
    const wrong = [
        { files: [null] }, { files: [{ ...WIRE_DESTINATION.files[0], delivered: 'tomorrow' }] }, { created: '2026-12-30' },
        { name: null }, { name: undefined }, { config: null }, { config: [] }, { retention_days: '7' },
        { host_key_fingerprints: [1] }, { set_up_by: {} }, { next: undefined },
    ];
    for (const change of wrong) {
        const c = stub(json({ rc: 'SUCCESS', destination: { ...WIRE_DESTINATION, ...change }, setup: {} }), { retries: 0 });
        assert.equal((await failure(c.client.delivery.get(ID))).kind, 'server_error', JSON.stringify(change));
    }
    // A nullable member reads as null, and a word the library was not built with comes back as served.
    const c = stub(json({
        rc: 'SUCCESS', setup: {},
        destination: { ...WIRE_DESTINATION, kind: 'carrier_pigeon', state: 'resting', next: null, set_up_by: null },
    }));
    const { destination } = await c.client.delivery.get(ID);
    assert.deepEqual([destination.kind, destination.state, destination.next, destination.setUpBy],
        ['carrier_pigeon', 'resting', null, null]);
});

test('a TOO_SOON is a rate limit that carries its wait and is never waited out', async () => {
    const soon = new Date(Date.now() + 3600_000).toISOString();
    const cases = [
        [{ rc: 'TOO_SOON', retry_after: soon }, {}, 3590, 3600],
        [{ rc: 'TOO_SOON', retry_after: soon }, { 'retry-after': '7' }, 7, 7],
        [{ rc: 'TOO_SOON', retry_after: '2020-01-01T00:00:00Z' }, {}, 0, 0],
        [{ rc: 'TOO_SOON' }, { 'retry-after': '9' }, 9, 9],
    ];
    for (const [body, headers, low, high] of cases) {
        for (const call of [(c) => c.usage.top({ by: 'status' }), (c) => c.delivery.test(ID)]) {
            const c = stub(json(body, 429, headers));
            const started = Date.now();
            const err = await failure(call(c.client));
            assert.deepEqual([err.kind, err.message, err.status], ['rate_limited', 'TOO_SOON', 429]);
            assert.ok(err.retryAfterSeconds >= low && err.retryAfterSeconds <= high, `${err.retryAfterSeconds}`);
            assert.equal(c.sent.length, 1);
            assert.ok(Date.now() - started < 500);
        }
    }
    const bare = await failure(stub(json({ rc: 'TOO_SOON' }, 429)).client.usage.series());
    assert.deepEqual([bare.kind, bare.retryAfterSeconds], ['rate_limited', undefined]);
    // Any other 429 keeps its reading: a spent quota without the header, a retried rate limit with it.
    const spent = stub(json({ rc: 'OVER_QUOTA', retry_after: soon }, 429));
    assert.equal((await failure(spent.client.usage.series())).kind, 'quota_exceeded');
    assert.equal(spent.sent.length, 1);
    const throttled = stub(json({ rc: 'RATE_LIMITED' }, 429, { 'retry-after': '1' }));
    assert.equal((await withoutBackoff(() => failure(throttled.client.usage.series()))).kind, 'rate_limited');
    assert.equal(throttled.sent.length, 3);
});

test('what was refused is on the error, and in its text', async () => {
    const invalid = await failure(stub(json({ rc: 'INVALID', errors: ['url:BAD_URL', 'files:MISSING'] }, 400))
        .client.delivery.create(REQUEST));
    assert.deepEqual([invalid.kind, invalid.message, invalid.errors, invalid.limit],
        ['bad_request', 'INVALID', ['url:BAD_URL', 'files:MISSING'], undefined]);
    assert.equal(String(invalid), 'InternetDataError: INVALID (url:BAD_URL, files:MISSING)');
    const exceeds = await failure(stub(json({ rc: 'EXCEEDS_KEY', errors: ['allowed_scopes:delivery.manage'] }, 403))
        .client.apiKeys.create({ name: 'n' }));
    assert.deepEqual([exceeds.kind, exceeds.errors], ['forbidden', ['allowed_scopes:delivery.manage']]);
    const full = await failure(stub(json({ rc: 'LIMIT_REACHED', limit: 1 }, 409)).client.delivery.create(REQUEST));
    assert.deepEqual([full.kind, full.message, full.limit, full.errors], ['bad_request', 'LIMIT_REACHED', 1, undefined]);
    for (const body of [{ rc: 'INVALID', errors: 'url', limit: '1' }, { rc: 'INVALID', errors: [1], limit: 1.5 }]) {
        const err = await failure(stub(json(body, 400)).client.delivery.list());
        assert.deepEqual([err.message, err.errors, err.limit, String(err)],
            ['INVALID', undefined, undefined, 'InternetDataError: INVALID']);
    }
    // A lookup's and a database call's error stays as it was.
    const other = stub(json({ rc: 'INVALID', errors: ['id:BAD'], limit: 1 }, 400));
    for (const call of [() => other.client.lookup('8.8.8.8'), () => other.client.database.list()]) {
        const err = await failure(call());
        assert.ok(!('errors' in err) && !('limit' in err));
    }
});

test('printing an answer never shows a secret, and the member still holds it', async () => {
    const created = await stub(json(RESULT[0])).client.delivery.create(REQUEST);
    const key = await stub(json(KEY_ANSWER[0])).client.apiKeys.create({ name: 'n' });
    const rotated = await stub(json(KEY_ANSWER[0])).client.apiKeys.rotateSelf();
    for (const [answer, secret] of [[created, 'whsec_A'], [key, 'ak_secret'], [rotated, 'ak_secret']]) {
        for (const printed of [inspect(answer), inspect([{ answer: answer }], { depth: 9 }), `${answer}`]) {
            assert.ok(!printed.includes(secret), printed);
        }
        assert.match(inspect(answer), /\[redacted\]/);
        // `console.dir` skips the hook.
        assert.ok(!inspect(answer, { customInspect: false, depth: 9 }).includes(secret));
        assert.ok(JSON.stringify(answer).includes(secret));
        assert.ok(Object.values({ ...answer }).includes(secret));
    }
    assert.deepEqual([created.signingSecret, key.key], ['whsec_A', 'ak_secret']);
    // Nor does an error, of an answer cut short or a transport that failed, hold any of the body or request.
    const cut = () => new Response('{"rc":"SUCCESS","key":"ak_secret', { status: 200, headers: { 'content-type': 'application/json' } });
    for (const reply of [cut, () => { throw new TypeError('fetch failed'); }]) {
        const err = await failure(stub(reply).client.delivery.create({ ...REQUEST, secret: { password: 'ak_secret' } }));
        assert.ok(!inspect(err, { depth: 9 }).includes('ak_secret'), inspect(err));
    }
});

test('a reset of the host key is sent only when asked for', async () => {
    for (const [resetHostKey, sent] of [[true, { name: 'n', reset_host_key: true }], [false, { name: 'n' }]]) {
        const c = stub(json(RESULT[0]));
        await c.client.delivery.update(ID, { name: 'n', resetHostKey: resetHostKey });
        assert.deepEqual(c.sent[0].body, sent);
    }
});

test('an ID that would ask another path is refused with nothing sent, and any other is escaped', async () => {
    const c = stub(json(RESULT[0]));
    for (const bad of ['', '.', '..', 'a/b', '/', 'a\ud800', undefined, 7]) {
        for (const call of [
            () => c.client.delivery.get(bad), () => c.client.delivery.update(bad, {}), () => c.client.delivery.delete(bad),
            () => c.client.delivery.test(bad), () => c.client.delivery.rotateSecret(bad),
            () => c.client.delivery.resendWebhook(ID, bad), () => c.client.usage.updateAlert(bad, {}),
            () => c.client.usage.deleteAlert(bad),
        ]) {
            assert.equal((await failure(call())).kind, 'bad_request', String(bad));
        }
        if (bad !== undefined) {
            assert.equal((await failure(c.client.delivery.history({ destinationId: bad }))).kind, 'bad_request');
        }
    }
    for (const call of [
        () => c.client.delivery.create(undefined), () => c.client.delivery.create({ ...REQUEST, retentionDays: Number.NaN }),
        () => c.client.usage.series({ since: new Date('x') }), () => c.client.usage.top(),
        () => c.client.apiKeys.create(null), () => c.client.billing.plans({ timeoutMs: 0 }),
    ]) {
        assert.equal((await failure(call())).kind, 'bad_request');
    }
    assert.equal(c.sent.length, 0);
    await c.client.delivery.get('a b?#%2F\\');
    assert.equal(c.sent[0].url, `${BASE}${D}/a%20b%3F%23%252F%5C`);
});

test('a client without a key sends none', async () => {
    const c = stub(json({ rc: 'UNAUTHORIZED' }, 401), { apiKey: undefined });
    assert.equal((await failure(c.client.billing.plans())).kind, 'unauthorized');
    assert.equal(c.sent[0].authorization, null);
});

// Deno's `Request` takes a `client` of its own and throws on any other, which the generated calls would hand it.
test('no account request carries the generated client, on any method', async (t) => {
    const NativeRequest = globalThis.Request;
    t.after(() => {
        globalThis.Request = NativeRequest;
    });
    globalThis.Request = class extends NativeRequest {
        constructor(input, init) {
            if (init?.client !== undefined) {
                throw new TypeError('client must be an HttpClient');
            }
            super(input, init);
        }
    };
    for (const [name, call, , , , [wire, expected]] of CALLS) {
        const c = stub(json(wire));
        assert.deepEqual(await call(c.client), expected, name);
    }
});

// The bound each call runs under, read off the error of a request that never answers.
test('a test of a destination may take 120 seconds, and other calls the client\'s bound', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const never = async () => new Promise(() => {});
    for (const [timeoutMs, call, bound] of [
        [undefined, (c) => c.delivery.test(ID), 120_000],
        [50, (c) => c.delivery.test(ID), 120_000],
        [200_000, (c) => c.delivery.test(ID), 200_000],
        [200_000, (c) => c.delivery.test(ID, { timeoutMs: 10 }), 10],
        [50, (c) => c.delivery.activate(ID), 50],
        [50, (c) => c.delivery.create(REQUEST, { timeoutMs: 70 }), 70],
    ]) {
        const client = new InternetData({ apiKey: 'k', fetch: never, timeoutMs: timeoutMs });
        let settled;
        const done = call(client).then(() => { settled = 'answered'; }, (err) => { settled = err.message; });
        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.tick(bound - 1);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(settled, undefined, `${bound}`);
        t.mock.timers.tick(1);
        await done;
        assert.equal(settled, `request timed out after ${bound}ms`);
    }
});

// The tables are written by hand, so they are held to the generated types, and their date kinds to the spec.
test('each account table is its schema, member by member', () => {
    const types = readFileSync(new URL('../src/generated/types.gen.ts', import.meta.url), 'utf8');
    const spec = readFileSync(new URL('../spec/openapi.yaml', import.meta.url), 'utf8');
    const formats = new Map();
    let schema = null;
    let member = null;
    for (const line of spec.split('\n').slice(spec.split('\n').indexOf('components:'))) {
        schema = /^ {4}([A-Za-z][A-Za-z0-9]*):$/.exec(line)?.[1] ?? schema;
        member = /^ {8}([a-z_0-9]+):$/.exec(line)?.[1] ?? member;
        const format = /^ {10}format: (date|date-time)$/.exec(line)?.[1];
        if (format !== undefined) {
            formats.set(`${schema}.${member}`, format);
        }
    }
    const names = Object.keys(shapes).filter((name) => /^[A-Z0-9_]+$/.test(name) && name !== 'UNREADABLE');
    assert.equal(names.length, 30);
    for (const name of names) {
        const type = name === 'RC' ? 'AccountRc' : name === 'CREATED_API_KEY' ? 'AccountCreatedApikey'
            : name.toLowerCase().replace(/(^|_)([a-z0-9])/g, (_, __, c) => c.toUpperCase());
        const block = new RegExp(`^export type ${type} = \\{\\n([\\s\\S]*?)^\\};`, 'm').exec(types)?.[1];
        assert.ok(block !== undefined, type);
        const declared = Object.fromEntries([...block.matchAll(/^ {4}(\w+)(\?)?: (.*)$/gm)]
            .map(([, key, optional, rest]) => [key, [optional !== undefined, rest.endsWith('| null;')]]));
        const table = Object.fromEntries(Object.entries(shapes[name])
            .map(([key, field]) => [key, [field.optional === true, field.nullable === true]]));
        assert.deepEqual(table, declared, type);
        for (const [key, field] of Object.entries(shapes[name])) {
            const kind = field.kind === 'date' || field.kind === 'date-time' ? field.kind : undefined;
            assert.equal(kind, formats.get(`${type}.${key}`), `${type}.${key}`);
        }
    }
});
