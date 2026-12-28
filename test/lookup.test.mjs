// The lookups the shared corpus does not reach: batch concurrency, the shared
// request behind the cache, the self-endpoints, the AS and domain lookups, the
// hosts each call goes to, and what each lookup does with an answer it cannot
// read.
//
// Runs against dist/, which is what actually ships.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { DEFAULT_BASE_URL, InternetData, InternetDataError, isBogon } from '../dist/index.js';
import { withoutBackoff } from './backoff.mjs';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

const IP = '146.70.116.130';
const OTHER = '9.9.9.9';

// A served answer for any address: the free plan's basics, as the corpus spells it.
const FREE = data.lookup.find((c) => c.name === 'free-answer').body;
const served = (ip) => ({ ...FREE, ip: ip });
const ASN = data.lookup.find((c) => c.name === 'asn-free-answer').body;
const DOMAIN = data.lookup.find((c) => c.name === 'domain-free-answer').body;
const ENTITLEMENT = {
    org_id: '85bb51e4-2eb6-4a31-8e4d-02ba8b98fe61',
    apikey: { id: '0ab424cc-7619-4dad-b027-afacdc2cedb0', expires: null, allowed_cidrs: [] },
    plan: { key: 'max', name: 'Max', tier: 'max' },
    usage: {
        requests: 580, quota: 5000000, hard_limit: null,
        window_start: '2026-09-04T07:00:00Z', window_end: '2026-10-04T07:00:00Z',
    },
};

// Answers slowly enough that concurrent calls overlap, and records the peak
// number in flight. Asserting the PEAK is the only way to tell a real limit
// from an option that was accepted and ignored. A batch arrives as one POST per
// chunk, so it is answered from the addresses in the body.
function concurrencyTrackingFetch(delayMs = 20) {
    const state = { inFlight: 0, peak: 0, calls: 0 };
    const fn = async (input, init) => {
        const body = typeof input === 'string' ? (init?.body ?? '') : await input.text();
        state.calls++;
        state.inFlight++;
        state.peak = Math.max(state.peak, state.inFlight);
        await new Promise((r) => setTimeout(r, delayMs));
        state.inFlight--;
        const results = {};
        for (const ip of JSON.parse(body || '{}').ips ?? []) {
            results[ip] = served(ip);
        }
        return Response.json({ results: results, errors: {} });
    };
    return { fetch: fn, state: state };
}

// Enough addresses for seven chunks of the batch endpoint's 1000, so a
// concurrency bound has something to bound: one request per chunk, and only the
// chunks overlap.
const addrs = Array.from(
    { length: 6001 },
    (_, i) => `9.${1 + Math.floor(i / 65536)}.${Math.floor(i / 256) % 256}.${i % 256}`,
);

test('isBogon is on the client and agrees with the standalone export', () => {
    const client = new InternetData();
    for (const c of data.isBogon) {
        assert.equal(client.isBogon(c.ip), c.expect, `${c.ip} (${c.why})`);
        assert.equal(client.isBogon(c.ip), isBogon(c.ip), `${c.ip}: client and export disagree`);
    }
});

test('batch concurrency is configurable per call', async () => {
    const t = concurrencyTrackingFetch();
    const client = new InternetData({ fetch: t.fetch, cache: false });

    await client.lookupBatch(addrs, { concurrency: 3 });

    assert.equal(t.state.calls, 7, 'one request per chunk of 1000');
    assert.ok(t.state.peak <= 3, `peak in flight was ${t.state.peak}, expected at most 3`);
    assert.ok(t.state.peak > 1, 'requests should still overlap');
});

test('a per-call concurrency overrides the client default', async () => {
    const t = concurrencyTrackingFetch();
    // Instance default of 2, raised to 6 for this one batch.
    const client = new InternetData({ fetch: t.fetch, cache: false, concurrency: 2 });

    await client.lookupBatch(addrs, { concurrency: 6 });

    assert.ok(t.state.peak > 2, `override ignored: peak was ${t.state.peak}, expected above 2`);
    assert.ok(t.state.peak <= 6, `peak in flight was ${t.state.peak}, expected at most 6`);
});

test('without an override the client concurrency still applies', async () => {
    const t = concurrencyTrackingFetch();
    const client = new InternetData({ fetch: t.fetch, cache: false, concurrency: 2 });

    await client.lookupBatch(addrs);

    assert.ok(t.state.peak <= 2, `peak in flight was ${t.state.peak}, expected at most 2`);
});

// p-limit would throw a bare TypeError for these; they are the caller's mistake.
test('a per-call concurrency below 1 is refused before any request', async () => {
    let calls = 0;
    const client = new InternetData({
        fetch: async () => {
            calls++;
            throw new Error('the network must not be reached');
        },
    });
    for (const concurrency of [0, -1, 0.5, 1.5, NaN]) {
        const call = () => client.lookupBatch([IP, '10.0.0.1'], { concurrency: concurrency });
        await assert.rejects(call, (err) => {
            assert.ok(err instanceof InternetDataError, `${concurrency}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${concurrency}`);
            assert.equal(err.retryable, false, `${concurrency}`);
            assert.match(err.message, /concurrency/, `${concurrency}`);
            return true;
        });
    }
    assert.equal(calls, 0);
});

test('a client concurrency that is not a whole number from 1 is refused where it is set', () => {
    for (const concurrency of [0, -1, 0.5, 1.5, NaN, 'x', '', '2', {}, [2]]) {
        assert.throws(() => new InternetData({ concurrency: concurrency }), (err) => {
            assert.ok(err instanceof InternetDataError, `${String(concurrency)}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${String(concurrency)}`);
            assert.match(err.message, /concurrency/, `${String(concurrency)}`);
            return true;
        });
    }
});

test('a null concurrency reads as unset, on the client and per call', async () => {
    const t = concurrencyTrackingFetch();
    const client = new InternetData({ fetch: t.fetch, cache: false, concurrency: null });
    await client.lookupBatch(addrs, { concurrency: null });
    // Seven chunks, all in flight under the default of 8.
    assert.equal(t.state.calls, 7);
    assert.equal(t.state.peak, 7);
});

test('retries are configurable per call', async () => {
    let calls = 0;
    const fetchFn = async () => {
        calls++;
        return Response.json({ error: 'lookup failed' }, { status: 500 });
    };
    const client = new InternetData({ fetch: fetchFn, cache: false, retries: 0 });

    await assert.rejects(() => client.lookup(OTHER, { retries: 2 }));
    // 1 initial attempt plus 2 retries, rather than the instance's 0.
    assert.equal(calls, 3);
});

// Through 2.7.3 p-retry checked the count inside the call, so a bad one failed
// every call as `network` with p-retry's own message. A per-call one is refused
// before a bogon or a cache hit can answer it.
test('a per-call retry count that is not a whole number from 0 is refused where it is set', async () => {
    for (const retries of [-1, 1.5, NaN, -Infinity, '2']) {
        const name = String(retries);
        const c = countingFetch(served(IP));
        const client = new InternetData({ fetch: c.fetch, apiKey: 'k' });
        for (const [call, run] of [
            ['lookup', () => client.lookup(IP, { retries: retries })],
            ['a bogon', () => client.lookup('10.0.0.1', { retries: retries })],
            ['myIp', () => client.myIp({ retries: retries })],
            ['myEntitlement', () => client.myEntitlement({ retries: retries })],
            ['lookupBatch', () => client.lookupBatch(['10.0.0.1'], { retries: retries })],
            ['lookupAsn', () => client.lookupAsn(9009, { retries: retries })],
            ['lookupDomain', () => client.lookupDomain('example.com', { retries: retries })],
        ]) {
            await assert.rejects(run, (err) => err.kind === 'bad_request', `${call}, ${name}`);
        }
        assert.equal(c.state.calls, 0, name);
    }
    for (const retries of [0, 3, Infinity, null]) {
        const c = countingFetch(served(IP));
        const client = new InternetData({ fetch: c.fetch, retries: retries });
        await client.lookup(IP, { retries: retries });
    }
});

// A fetch that answers one fixed body and counts calls.
function countingFetch(body) {
    const state = { calls: 0, urls: [] };
    const fn = async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        state.calls++;
        state.urls.push(new URL(url));
        return Response.json(body);
    };
    return { fetch: fn, state: state };
}

test('myIp asks the server which address you are', async () => {
    const t = countingFetch(served('203.0.113.9'));
    const client = new InternetData({ fetch: t.fetch });
    const result = await client.myIp();
    assert.equal(result.ip, '203.0.113.9');
    assert.equal(result.isTor, false);
    assert.equal(t.state.urls[0].pathname, '/myip');
});

// The cache is keyed by address, and which address this is IS the question, so
// a second call has to ask again.
test('myIp is not cached', async () => {
    const t = countingFetch(served('203.0.113.9'));
    const client = new InternetData({ fetch: t.fetch });
    await client.myIp();
    await client.myIp();
    await client.myIp();
    assert.equal(t.state.calls, 3);
});

test('myEntitlement reports the plan and the usage', async () => {
    const t = countingFetch(ENTITLEMENT);
    const client = new InternetData({ fetch: t.fetch, apiKey: 'k' });
    const ent = await client.myEntitlement();
    assert.equal(ent.plan.key, 'max');
    assert.equal(ent.usage.requests, 580);
    // An uncapped plan reports null, which is not zero: zero would read as
    // "stop serving immediately".
    assert.equal(ent.usage.hard_limit, null);
    assert.equal(t.state.urls[0].pathname, '/api/v1/entitlement');
});

// Usage is the whole point, so a cached answer is a wrong one within seconds.
test('myEntitlement is not cached', async () => {
    const t = countingFetch(ENTITLEMENT);
    const client = new InternetData({ fetch: t.fetch, apiKey: 'k' });
    await client.myEntitlement();
    await client.myEntitlement();
    assert.equal(t.state.calls, 2);
});

// The API answers an AS or a domain at the lookup's own path, in a shape the call
// cannot read, so one sent there failed as three retried server errors.
test('lookup refuses what is not an IP address before sending, naming the calls that take it', async () => {
    const t = countingFetch(served(IP));
    const client = new InternetData({ fetch: t.fetch, retries: 2 });
    for (const target of ['AS15169', '15169', 'example.com', '', 'not an address', '1.2.3', '1.2.3.4.5',
        '256.1.1.1', '2001:db8::g', '::ffff:1.2.3.400', 15169, null, undefined]) {
        await assert.rejects(() => client.lookup(target), (err) => {
            assert.ok(err instanceof InternetDataError, `${String(target)}: wrong error type`);
            assert.equal(err.kind, 'bad_request', String(target));
            assert.equal(err.status, undefined, String(target));
            assert.equal(err.message,
                'not an IP address: look up an AS with lookupAsn, and a domain with lookupDomain', String(target));
            return true;
        });
    }
    assert.equal(t.state.calls, 0, 'a refused target was sent');
    for (const ip of [IP, '2606:4700:4700::1111', '::ffff:146.70.116.130']) {
        await client.lookup(ip);
    }
    assert.deepEqual(t.state.urls.map((u) => u.pathname), [`/${IP}`, '/2606%3A4700%3A4700%3A%3A1111']);
});

// The spec names a production host on each lookup operation, which a generator
// may honor over the client's own base URL. Served from a real local origin, so
// nothing but the base URL can decide where a request goes.
test('every lookup goes to the base URL, never the host the spec names for it', async (t) => {
    const seen = [];
    const server = createServer((req, res) => {
        seen.push(`${req.method} ${req.url}`);
        const path = req.url;
        const reply = path === '/batch' ? { results: { [OTHER]: served(OTHER) }, errors: {} }
            : path.startsWith('/asn/') ? ASN
                : path.startsWith('/domain/') ? DOMAIN
                    : path === '/api/v1/entitlement' ? ENTITLEMENT : served(IP);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(reply));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const client = new InternetData({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k' });

    assert.equal((await client.lookup(IP)).ip, IP);
    assert.equal((await client.lookupBatch([OTHER])).get(OTHER).ip, OTHER);
    assert.equal((await client.myIp()).ip, IP);
    assert.equal((await client.lookupAsn(9009)).asn, 9009);
    assert.equal((await client.lookupDomain('example.com')).domain, 'example.com');
    assert.equal((await client.myEntitlement()).plan.key, 'max');
    assert.deepEqual(seen, [
        `GET /${IP}`, 'POST /batch', 'GET /myip', 'GET /asn/9009', 'GET /domain/example.com',
        'GET /api/v1/entitlement',
    ]);
});

// The AS number and the domain go out as given, the domain path-escaped: the API
// normalizes both and refuses what it cannot read.
test('lookupAsn and lookupDomain send what they are given, escaped into the path', async () => {
    const asn = countingFetch(ASN);
    const client = new InternetData({ fetch: asn.fetch });
    const got = await client.lookupAsn(9009);
    assert.equal(got.asn, 9009);
    assert.equal(got.registry, 'ripe');
    assert.equal(asn.state.urls[0].pathname, '/asn/9009');

    const domain = countingFetch(DOMAIN);
    const named = new InternetData({ fetch: domain.fetch });
    assert.equal((await named.lookupDomain('example.com')).isRegistered, true);
    await named.lookupDomain('Bücher.example/x?y#z');
    assert.deepEqual(domain.state.urls.map((u) => u.pathname), [
        '/domain/example.com', '/domain/B%C3%BCcher.example%2Fx%3Fy%23z',
    ]);
    assert.equal(domain.state.urls[1].search, '', 'the domain leaked into the query');
});

test('an AS or domain the API cannot read is its bad_request, sent once', async () => {
    for (const invoke of [(c) => c.lookupAsn(-1), (c) => c.lookupDomain('not a domain')]) {
        let calls = 0;
        const client = new InternetData({
            retries: 2,
            fetch: async () => {
                calls++;
                return Response.json({ error: 'not a valid IP address, AS number or domain' }, { status: 400 });
            },
        });
        await assert.rejects(() => invoke(client), (err) => {
            assert.equal(err.kind, 'bad_request');
            assert.equal(err.message, 'not a valid IP address, AS number or domain');
            return true;
        });
        assert.equal(calls, 1);
    }
});

// Answers after a delay and counts what it was asked, a batch by the addresses in
// its body, so a request shared or sent twice shows in the count.
function sharingFetch(delayMs, refuse = new Set()) {
    const state = { paths: [], batched: [] };
    const fn = async (input, init) => {
        const request = typeof input === 'string' ? new Request(input, init) : input;
        const path = new URL(request.url).pathname;
        state.paths.push(path);
        await new Promise((r) => setTimeout(r, delayMs));
        if (path === '/batch') {
            const ips = JSON.parse(await request.text()).ips;
            state.batched.push(ips);
            const results = {};
            const errors = {};
            for (const ip of ips) {
                if (refuse.has(ip)) {
                    errors[ip] = { status: 403, error: 'forbidden' };
                } else {
                    results[ip] = served(ip);
                }
            }
            return Response.json({ results: results, errors: errors });
        }
        const ip = decodeURIComponent(path.slice(1));
        if (refuse.has(ip)) {
            return Response.json({ error: 'forbidden' }, { status: 403 });
        }
        return Response.json(served(ip));
    };
    return { fetch: fn, state: state };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Long enough that a call started a quarter of it later is still concurrent.
const STAGGER = 400;

test('concurrent misses for one address share one request', async () => {
    const t = sharingFetch(200);
    const client = new InternetData({ fetch: t.fetch });

    const answers = await Promise.all(Array.from({ length: 20 }, () => client.lookup(IP)));

    assert.deepEqual(t.state.paths, [`/${IP}`], `20 callers sent ${t.state.paths.length} requests`);
    for (const answer of answers) {
        assert.equal(answer.ip, IP);
    }
});

test('a shared failure reaches every waiter and is not cached', async () => {
    const refuse = new Set([IP]);
    const t = sharingFetch(200, refuse);
    const client = new InternetData({ fetch: t.fetch, retries: 0 });

    const settled = await Promise.allSettled(Array.from({ length: 5 }, () => client.lookup(IP)));

    assert.equal(t.state.paths.length, 1);
    for (const s of settled) {
        assert.equal(s.status, 'rejected');
        assert.equal(s.reason.kind, 'forbidden');
    }
    refuse.clear();
    assert.equal((await client.lookup(IP)).ip, IP);
    assert.equal(t.state.paths.length, 2, 'the failure was cached');
});

test('a batch awaits a lookup in flight', async () => {
    const t = sharingFetch(STAGGER);
    const client = new InternetData({ fetch: t.fetch });

    const single = client.lookup(IP);
    await sleep(STAGGER / 4);
    const batch = await client.lookupBatch([IP, OTHER]);
    await single;

    assert.equal(batch.get(IP).ip, IP);
    assert.equal(batch.get(OTHER).ip, OTHER);
    assert.deepEqual(t.state.batched, [[OTHER]], 'the batch sent the address in flight again');
    assert.equal(t.state.paths.length, 2);
});

test('a lookup awaits a batch in flight', async () => {
    const t = sharingFetch(STAGGER);
    const client = new InternetData({ fetch: t.fetch });

    const batch = client.lookupBatch([IP, OTHER]);
    await sleep(STAGGER / 4);
    const single = await client.lookup(OTHER);
    await batch;

    assert.equal(single.ip, OTHER);
    assert.deepEqual(t.state.paths, ['/batch']);
});

test('a lookup takes the failure of the batch it joined', async () => {
    const t = sharingFetch(STAGGER, new Set([OTHER]));
    const client = new InternetData({ fetch: t.fetch });

    const batch = client.lookupBatch([IP, OTHER]);
    await sleep(STAGGER / 4);
    await assert.rejects(client.lookup(OTHER), (err) => err.kind === 'forbidden');
    const answers = await batch;

    assert.equal(answers.get(OTHER).kind, 'forbidden');
    assert.deepEqual(t.state.paths, ['/batch']);
});

test('a client without a cache shares nothing', async () => {
    const t = sharingFetch(100);
    const client = new InternetData({ fetch: t.fetch, cache: false });

    await Promise.all([
        ...Array.from({ length: 3 }, () => client.lookup(IP)),
        client.lookupBatch([IP]),
        client.lookupBatch([IP]),
    ]);

    assert.equal(t.state.paths.length, 5);
});

// Answers every call the way its path expects and records each URL.
function urlRecordingFetch() {
    const urls = [];
    const fn = async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const url = new URL(request.url);
        urls.push(url);
        const path = url.pathname;
        if (path.endsWith('oauth-authorization-server')) {
            return Response.json({ issuer: 'x', authorization_endpoint: 'x', token_endpoint: 'x' });
        }
        if (path.endsWith('/list')) {
            return Response.json({ databases: [] });
        }
        if (path === '/batch') {
            return Response.json({ results: { [OTHER]: served(OTHER) }, errors: {} });
        }
        if (path.startsWith('/asn/')) {
            return Response.json(ASN);
        }
        if (path.startsWith('/domain/')) {
            return Response.json(DOMAIN);
        }
        return Response.json(path === '/api/v1/entitlement' ? ENTITLEMENT : served(IP));
    };
    return { fetch: fn, urls: urls };
}

async function everyCall(client) {
    await client.lookup(IP);
    await client.lookupBatch([OTHER]);
    await client.myIp();
    await client.lookupAsn(9009);
    await client.lookupDomain('example.com');
    await client.myEntitlement();
    await client.database.list();
    await client.oauth.metadata();
}

// Every lookup and database call goes to the API host, and the oauth calls to
// the apex, where the authorization server is.
test('a client without a base URL looks up at the API host and signs in at the apex', async () => {
    const stub = urlRecordingFetch();
    await everyCall(new InternetData({ apiKey: 'k', fetch: stub.fetch }));

    assert.equal(DEFAULT_BASE_URL, 'https://api.internetdata.io');
    assert.deepEqual(stub.urls.map((u) => u.origin), [
        ...Array(7).fill('https://api.internetdata.io'), 'https://internetdata.io',
    ]);
    assert.deepEqual(stub.urls.map((u) => u.pathname), [
        `/${IP}`, '/batch', '/myip', '/asn/9009', '/domain/example.com', '/api/v1/entitlement',
        '/api/v2/database/list', '/.well-known/oauth-authorization-server',
    ]);
});

test('the oauth host is the base URL apex, and any other base URL as given, as the corpus says', async () => {
    const cases = data.oauth.apex.cases;
    assert.ok(cases.length >= 12);
    for (const { baseUrl, apex } of cases) {
        const stub = urlRecordingFetch();
        const client = new InternetData({ baseUrl: baseUrl, fetch: stub.fetch });
        await client.lookup(IP);
        await client.oauth.metadata();
        const base = baseUrl.replace(/\/+$/, '');
        assert.equal(stub.urls[0].href, new URL(`${base}/${IP}`).href, baseUrl);
        assert.equal(stub.urls[1].href, new URL(`${apex}/.well-known/oauth-authorization-server`).href, baseUrl);
        assert.ok(
            client.oauth.authorizationUrl('c', 'http://127.0.0.1/cb', 'x').startsWith(`${apex}/oauth/authorize?`),
            baseUrl,
        );
    }
});

// A per-call timeout never answers from the cache before it is checked.
test('a per-call timeoutMs bounds an AS and a domain lookup below the client default', async () => {
    for (const invoke of [(c, o) => c.lookupAsn(9009, o), (c, o) => c.lookupDomain('example.com', o)]) {
        const client = new InternetData({ retries: 0, timeoutMs: 10_000, fetch: () => new Promise(() => {}) });
        const started = Date.now();
        await assert.rejects(() => invoke(client, { timeoutMs: 80 }), (err) => {
            assert.equal(err.kind, 'network');
            assert.match(err.message, /timed out after 80ms/);
            return true;
        });
        assert.ok(Date.now() - started < 2000, 'the per-call deadline did not hold');
    }
});

// Per ATTEMPT, like the client-level one: a retried call gets a fresh budget.
test('a per-call timeoutMs applies to each attempt', async () => {
    let calls = 0;
    const client = new InternetData({
        retries: 0,
        timeoutMs: 10_000,
        cache: false,
        fetch: () => {
            calls++;
            return new Promise(() => {});
        },
    });
    await assert.rejects(
        () => client.lookup(IP, { retries: 1, timeoutMs: 80 }),
        (err) => err instanceof InternetDataError && /timed out after 80ms/.test(err.message),
    );
    assert.equal(calls, 2, 'one attempt plus one retry, each abandoned at its own deadline');
});

// p-retry calls onFailedAttempt before it checks retriesLeft, so a 429's
// Retry-After must not be waited out after the last attempt.
test('a lookup Retry-After is not waited out when no retry follows', async () => {
    const fetch = async () => Response.json(
        { error: 'rate limit for free lookups exceeded' },
        { status: 429, headers: { 'retry-after': '3' } },
    );
    // One retry waits the header once, then p-retry's own 1 s backoff.
    for (const [retries, least, most] of [[0, 0, 1000], [1, 3000, 6000]]) {
        const client = new InternetData({ fetch: fetch, cache: false, retries: retries });
        const started = Date.now();
        await assert.rejects(client.lookup(OTHER), (err) => err.kind === 'rate_limited');
        const elapsed = Date.now() - started;
        assert.ok(elapsed >= least && elapsed < most,
            `retries ${retries} failed after ${elapsed} ms, want ${least} to ${most} ms`);
    }
});

function rawClient(reply, options = {}) {
    const calls = [];
    const fetch = async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        calls.push(request.url);
        return reply(request);
    };
    return {
        calls: calls,
        client: new InternetData({ apiKey: 'test-key', fetch: fetch, retries: 2, cache: false, ...options }),
    };
}

function body(text, type = 'application/json') {
    return () => new Response(text, { status: 200, headers: { 'content-type': type } });
}

// The body stops part way, as when a proxy drops the connection.
function cutOff() {
    return () => new Response(new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode(`{"ip":"${IP}","is_b`));
            controller.error(new TypeError('terminated'));
        },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
}

const without = (object, member) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== member));

// Each call, a body with its member of the wrong type, and one missing a member it needs.
const CALLS = {
    lookup: [(c) => c.lookup(IP), { ...served(IP), is_tor: 'no' }, without(served(IP), 'is_bogon')],
    myIp: [(c) => c.myIp(), { ...served(IP), ip: 1 }, without(served(IP), 'ip')],
    lookupAsn: [(c) => c.lookupAsn(9009), { ...ASN, asn: '9009' }, without(ASN, 'registry')],
    lookupDomain: [(c) => c.lookupDomain('example.com'), { ...DOMAIN, has_a: 'yes' }, without(DOMAIN, 'has_mx')],
    myEntitlement: [(c) => c.myEntitlement(), { ...ENTITLEMENT, apikey: 'x' }, without(ENTITLEMENT, 'usage')],
};

test('a 2xx a lookup cannot read is a retried server_error carrying its status', async () => {
    for (const [name, [call, wrongType, noMembers]] of Object.entries(CALLS)) {
        const replies = {
            html: body('<html><body>Bad gateway</body></html>', 'text/html'),
            cut: cutOff(),
            empty: body(''),
            null: body('null'),
            array: body('[]'),
            object: body('{}'),
            wrongType: body(JSON.stringify(wrongType)),
            noMembers: body(JSON.stringify(noMembers)),
        };
        for (const [kind, reply] of Object.entries(replies)) {
            const c = rawClient(reply);
            await assert.rejects(() => withoutBackoff(() => call(c.client)), (err) => {
                assert.equal(err.kind, 'server_error', `${name} ${kind}: ${err.message}`);
                assert.equal(err.status, 200, `${name} ${kind}`);
                return true;
            });
            assert.equal(c.calls.length, 3, `${name} ${kind} is retried`);
        }
    }
});

test('a batch chunk it cannot read is retried, and fails every address with the status', async () => {
    const replies = {
        html: body('<html><body>Bad gateway</body></html>', 'text/html'),
        cut: cutOff(),
        empty: body(''),
        null: body('null'),
        array: body('[]'),
        object: body('{}'),
        noErrors: body(JSON.stringify({ results: { [IP]: served(IP) } })),
        wrongType: body('{"results":[],"errors":{}}'),
    };
    await Promise.all(Object.entries(replies).map(async ([kind, reply]) => {
        const c = rawClient(reply);
        const out = await c.client.lookupBatch([IP, OTHER]);
        for (const ip of [IP, OTHER]) {
            assert.equal(out.get(ip).kind, 'server_error', `${kind} ${ip}: ${out.get(ip).message}`);
            assert.equal(out.get(ip).status, 200, `${kind} ${ip}`);
        }
        assert.equal(c.calls.length, 3, `${kind} is retried`);
    }));
});

test('one batch entry it cannot read is that address error alone', async () => {
    for (const entry of [{}, [], 'x', { ip: OTHER }, { ...served(OTHER), is_tor: 'no' }]) {
        for (const map of ['results', 'errors']) {
            const answer = { results: { [IP]: served(IP) }, errors: {} };
            answer[map][OTHER] = entry;
            const c = rawClient(body(JSON.stringify(answer)));
            const out = await c.client.lookupBatch([IP, OTHER]);
            const label = `${map} ${JSON.stringify(entry).slice(0, 40)}`;
            assert.equal(out.get(IP).ip, IP, label);
            assert.equal(out.get(OTHER).kind, 'server_error', label);
            assert.equal(out.get(OTHER).status, 200, label);
            assert.equal(c.calls.length, 1, `${label} is not retried for one entry`);
        }
    }
});

test('an address named like a member of every object reads its own entry', async () => {
    const names = ['__proto__', 'constructor', 'toString'];
    const errors = names.map((name) => `"${name}":{"status":400,"error":"not a valid IP address"}`).join(',');
    const c = rawClient(body(`{"results":{"${IP}":${JSON.stringify(served(IP))}},"errors":{${errors}}}`));
    const out = await c.client.lookupBatch([IP, ...names]);
    assert.equal(out.get(IP).ip, IP);
    for (const name of names) {
        assert.equal(out.get(name).kind, 'bad_request', name);
        assert.equal(out.get(name).status, 400, name);
    }
    assert.equal(c.calls.length, 1);
});

// Every shape the corpus serves is readable, and the readable ones come back whole: a capped one as the
// `result` of the error its call raises.
test('a readable answer still comes back', async () => {
    for (const c of data.lookup) {
        const call = { lookup: (x) => x.lookup(c.target), lookupAsn: (x) => x.lookupAsn(c.target),
            lookupDomain: (x) => x.lookupDomain(c.target) }[c.call];
        const raw = rawClient(body(JSON.stringify(c.body)));
        const failed = (err) => err.result;
        const answer = c.expect.raises === undefined
            ? await call(raw.client)
            : await call(raw.client).then(() => assert.fail(`${c.name}: a capped answer must raise`), failed);
        assert.deepEqual(answer.raw, c.body, c.name);
        assert.equal(raw.calls.length, 1, c.name);
    }
    // A detail object requires no member: `{}` under a false flag, and whatever it carries.
    const partial = { ...PAID, ip: IP, cdn: { provider: 'cloudflare' }, bittorrent: { verified: true } };
    const detail = rawClient(body(JSON.stringify(partial)));
    assert.deepEqual((await detail.client.lookup(IP)).cdn, { provider: 'cloudflare' });
    const ent = rawClient(body(JSON.stringify(ENTITLEMENT)));
    assert.deepEqual(await ent.client.myEntitlement(), ENTITLEMENT);
    const batch = rawClient(body(JSON.stringify({
        results: { [IP]: served(IP) }, errors: { [OTHER]: { status: 429, error: 'spent' } },
    })));
    const out = await batch.client.lookupBatch([IP, OTHER]);
    assert.deepEqual(out.get(IP).raw, served(IP));
    assert.equal(out.get(OTHER).kind, 'quota_exceeded');
    assert.equal(batch.calls.length, 1);
});

const PAID = data.lookup.find((c) => c.name === 'paid-services').body;
const ASN_PAID = data.lookup.find((c) => c.name === 'asn-paid-answer').body;
const DOMAIN_PAID = data.lookup.find((c) => c.name === 'domain-paid-answer').body;

// A paid domain answer's hosting, co-hosted domains, home page, redirects and
// backlinks come back on their camelCase names, and a free answer has none.
test('a paid domain answer carries its hosting, home page and linking domains; a free one none', async () => {
    const paid = await rawClient(body(JSON.stringify(DOMAIN_PAID))).client.lookupDomain('example.com');
    assert.deepEqual(paid.hosting, DOMAIN_PAID.hosting);
    assert.equal(paid.hosting[1].asn.prefix, '2001:db8::/32');
    assert.deepEqual(paid.reverseIp, DOMAIN_PAID.reverse_ip);
    assert.deepEqual(paid.cohostedDomains, DOMAIN_PAID.cohosted_domains);
    assert.deepEqual(paid.reverseNs, DOMAIN_PAID.reverse_ns);
    assert.deepEqual(paid.reverseMx, DOMAIN_PAID.reverse_mx);
    assert.deepEqual(paid.company, DOMAIN_PAID.company);
    assert.deepEqual(paid.web, DOMAIN_PAID.web);
    assert.deepEqual(paid.redirects, DOMAIN_PAID.redirects);
    assert.deepEqual(paid.backlinks, DOMAIN_PAID.backlinks);
    const free = await rawClient(body(JSON.stringify(DOMAIN))).client.lookupDomain('example.com');
    for (const member of ['hosting', 'reverseIp', 'cohostedDomains', 'reverseNs', 'reverseMx', 'company', 'web',
        'redirects', 'backlinks']) {
        assert.equal(member in free, false, member);
    }
});

// The ranges of a company with two domains: each domain it is listed under, with its own counts, and each range's
// domain where the answer names one. An answer without them reads absence, never an empty list or "".
const GROUPED_RANGES = {
    domain: 'example.com', redirects_to: '', total: 3, ipv4: 768,
    domains: [
        { domain: 'example.com', total: 2, ipv4: 512 },
        { domain: 'example.net', total: 1, ipv4: 256 },
    ],
    ranges: [
        { range: '192.0.2.0/24', name: 'EXAMPLE-NET', country: 'US', domain: 'example.com' },
        { range: '198.51.100.0/24', name: 'EXAMPLE-NET', country: 'US', domain: 'example.com' },
        { range: '203.0.113.0/24', name: 'EXAMPLE-TWO', country: 'US' },
    ],
};

test('a paid domain answer reads the domains its ip_ranges are listed under, and each range\'s domain', async () => {
    const answer = { ...DOMAIN_PAID, ip_ranges: GROUPED_RANGES };
    const result = await rawClient(body(JSON.stringify(answer))).client.lookupDomain('example.com');
    assert.deepEqual(result.ipRanges.domains, GROUPED_RANGES.domains);
    assert.equal(result.ipRanges.domains.length, 2);
    assert.equal(result.ipRanges.domains[1].domain, 'example.net');
    assert.equal(result.ipRanges.domains[1].total, 1);
    assert.equal(result.ipRanges.domains[1].ipv4, 256);
    assert.deepEqual(result.ipRanges.ranges.map((r) => r.domain), ['example.com', 'example.com', undefined]);
    assert.equal('domain' in result.ipRanges.ranges[2], false);
    assert.deepEqual(result.ipRanges, GROUPED_RANGES);
    assert.deepEqual(result.raw.ip_ranges, GROUPED_RANGES);
});

test('a paid domain answer without ip_ranges.domains or a range\'s domain reads them absent', async () => {
    // The corpus's answer carries both, so the answer here is a copy with them deleted.
    const ungrouped = structuredClone(DOMAIN_PAID);
    delete ungrouped.ip_ranges.domains;
    for (const range of ungrouped.ip_ranges.ranges) {
        delete range.domain;
    }
    assert.equal('domains' in ungrouped.ip_ranges, false);
    assert.equal(ungrouped.ip_ranges.ranges.some((range) => 'domain' in range), false);
    const result = await rawClient(body(JSON.stringify(ungrouped))).client.lookupDomain('example.com');
    assert.equal('domains' in result.ipRanges, false);
    assert.equal(result.ipRanges.domains, undefined);
    assert.equal('domain' in result.ipRanges.ranges[0], false);
    assert.equal(result.ipRanges.ranges[0].domain, undefined);
    assert.equal(result.ipRanges.total, DOMAIN_PAID.ip_ranges.total);
    // An empty list is the answer's own, and stays one.
    const empty = { ...ungrouped, ip_ranges: { ...ungrouped.ip_ranges, domains: [] } };
    const read = await rawClient(body(JSON.stringify(empty))).client.lookupDomain('example.com');
    assert.deepEqual(read.ipRanges.domains, []);
});

// The members that replace hosted_domains and cohosted_domains come back beside them, the old ones as before.
test('a paid answer carries reverse IP and reverse ASN beside the deprecated hosted_domains', async () => {
    const address = await rawClient(body(JSON.stringify({ ...PAID, ip: IP }))).client.lookup(IP);
    assert.deepEqual(address.reverseIp, PAID.reverse_ip);
    assert.equal(address.reverseIp.total, 23427);
    assert.deepEqual(address.hostedDomains, PAID.hosted_domains);
    const asn = await rawClient(body(JSON.stringify(ASN_PAID))).client.lookupAsn(9009);
    assert.deepEqual(asn.reverseAsn, ASN_PAID.reverse_asn);
    assert.equal(asn.reverseAsn.total, 51759);
    assert.deepEqual(asn.hostedDomains, ASN_PAID.hosted_domains);
    const free = await rawClient(body(JSON.stringify(ASN))).client.lookupAsn(9009);
    assert.equal('reverseAsn' in free, false);
    assert.equal('reverseIp' in await rawClient(body(JSON.stringify(served(IP)))).client.lookup(IP), false);
});

// The address a bogon is answered for carries the paid shape's empty reverse IP, as its deprecated twin.
test('a bogon answer carries an empty reverse_ip', async () => {
    const r = await rawClient(body('{}')).client.lookup('10.0.0.1');
    assert.deepEqual(r.reverseIp, { total: 0, domains: [] });
    assert.deepEqual(r.raw.reverse_ip, { total: 0, domains: [] });
    assert.deepEqual(r.hostedDomains, { total: 0, domains: [] });
});

// An ISP proxy is a paid plan's answer: `is_ispproxy` and `ispproxy` read as served, a free key's answer lacks both,
// a bogon carries both empty, and a `confidence` the spec does not list yet comes back as served, as a bot's does.
const ISP = data.lookup.find((c) => c.name === 'paid-every-detail').body;

test('an ISP proxy reads as served, a free answer lacks it, and a bogon carries it empty', async () => {
    assert.equal(ISP.is_ispproxy, true);
    for (const result of await readTwice({ ...ISP, ip: IP })) {
        assert.equal(result.isIspproxy, true);
        assert.deepEqual(result.ispproxy, ISP.ispproxy);
        assert.equal(result.raw.is_ispproxy, true);
        assert.deepEqual(Object.keys(result.ispproxy).sort(),
            ['confidence', 'first_seen', 'last_seen', 'provider', 'provider_name']);
    }
    for (const result of await readTwice(leanAnswer({}, true))) {
        assert.equal('isIspproxy' in result, false);
        assert.equal('ispproxy' in result, false);
        assert.equal('is_ispproxy' in result.raw, false);
        assert.equal('ispproxy' in result.raw, false);
    }
    const flagOff = { ...PAID, ip: IP, is_ispproxy: false, ispproxy: {} };
    for (const result of await readTwice(flagOff)) {
        assert.equal(result.isIspproxy, false);
        assert.deepEqual(result.ispproxy, {});
    }
    const bogon = await new InternetData().lookup('10.0.0.1');
    assert.equal(bogon.isIspproxy, false);
    assert.deepEqual(bogon.ispproxy, {});
    assert.equal(bogon.raw.is_ispproxy, false);
    assert.deepEqual(bogon.raw.ispproxy, {});
    for (const confidence of ['high', 'low', 'certain', '']) {
        const answer = { ...ISP, ip: IP, ispproxy: { ...ISP.ispproxy, confidence: confidence } };
        for (const result of await readTwice(answer)) {
            assert.equal(result.ispproxy.confidence, confidence);
        }
    }
});

// IP Place is a paid plan's answer: `is_place` and `place` read as served, a free key's answer lacks both and a
// bogon carries both empty. The place's point is a double, or `null` where it is not known, and is never read as 0.
const PLACE = ISP.place;

test('a place reads as served, its point a double or null, and a free answer and a bogon read as sent', async () => {
    assert.equal(ISP.is_place, true);
    assert.equal(typeof PLACE.latitude, 'number');
    assert.equal(typeof PLACE.longitude, 'number');
    for (const result of await readTwice({ ...ISP, ip: IP })) {
        assert.equal(result.isPlace, true);
        assert.deepEqual(result.place, PLACE);
        assert.equal(result.place.latitude, PLACE.latitude);
        assert.equal(result.place.longitude, PLACE.longitude);
        assert.equal(result.raw.is_place, true);
        assert.deepEqual(Object.keys(result.place).sort(),
            ['brand', 'category', 'city', 'confidence', 'coord_precision', 'country', 'iata', 'latitude', 'longitude',
                'name', 'region']);
    }
    const points = {
        'no known point': { latitude: null, longitude: null },
        'a known latitude alone': { latitude: 51.4775, longitude: null },
        'a known longitude alone': { latitude: null, longitude: -0.46139 },
        'whole degrees': { latitude: 51, longitude: -1 },
        'the equator and the meridian': { latitude: 0, longitude: 0 },
        'the extremes': { latitude: -90, longitude: 180 },
        'a double to its last digit': { latitude: 1.0000000000000002, longitude: -0.1 },
    };
    for (const [name, point] of Object.entries(points)) {
        const place = { ...PLACE, ...point };
        for (const result of await readTwice({ ...ISP, ip: IP, place: place })) {
            assert.deepEqual(result.place, place, name);
            assert.strictEqual(result.place.latitude, point.latitude, `${name}: latitude`);
            assert.strictEqual(result.place.longitude, point.longitude, `${name}: longitude`);
            assert.deepEqual(result.raw.place, place, name);
        }
    }
    const unplaced = { ...PLACE, latitude: null, longitude: null };
    for (const result of await readTwice({ ...ISP, ip: IP, place: unplaced })) {
        assert.notEqual(result.place.latitude, 0);
        assert.notEqual(result.place.longitude, 0);
        assert.equal(result.place.latitude ?? 'unknown', 'unknown');
    }
    // A tier without the point leaves both out, and every member of a place is optional.
    const { latitude: _latitude, longitude: _longitude, ...pointless } = PLACE;
    for (const result of await readTwice({ ...ISP, ip: IP, place: pointless })) {
        assert.equal('latitude' in result.place, false);
        assert.equal('longitude' in result.place, false);
        assert.equal(result.place.latitude, undefined);
        assert.deepEqual(result.place, pointless);
    }
    for (const result of await readTwice({ ...ISP, ip: IP, place: { category: 'airport' } })) {
        assert.deepEqual(result.place, { category: 'airport' });
    }
    for (const result of await readTwice({ ...PAID, ip: IP, is_place: false, place: {} })) {
        assert.equal(result.isPlace, false);
        assert.deepEqual(result.place, {});
    }
    for (const result of await readTwice(leanAnswer({}, true))) {
        assert.equal('isPlace' in result, false);
        assert.equal('place' in result, false);
        assert.equal('is_place' in result.raw, false);
        assert.equal('place' in result.raw, false);
    }
    const bogon = await new InternetData().lookup('10.0.0.1');
    assert.equal(bogon.isPlace, false);
    assert.deepEqual(bogon.place, {});
    assert.equal(bogon.raw.is_place, false);
    assert.deepEqual(bogon.raw.place, {});
    for (const confidence of ['high', 'low', 'certain', '']) {
        const answer = { ...ISP, ip: IP, place: { ...PLACE, confidence: confidence } };
        for (const result of await readTwice(answer)) {
            assert.equal(result.place.confidence, confidence);
        }
    }
});

// The paid plan's flags a keyless answer lacks since 2026-11-26, seven of them and `is_bot`.
const HELD = [
    'is_carrier', 'is_satellite', 'is_ssh', 'is_smtp', 'is_web', 'is_dns_resolver', 'is_bittorrent',
];
const PAID_FLAGS = ['is_bot', ...HELD];

// A member of the wrong type, at any depth, a numeric string or a null where the
// spec allows none included, is unreadable.
test('a member of the wrong type is a retried server_error carrying its status', async () => {
    const look = (c) => c.lookup(IP);
    const lookup = { ...PAID, ip: IP };
    const asn = (c) => c.lookupAsn(9009);
    const domain = (c) => c.lookupDomain('example.com');
    const ent = (c) => c.myEntitlement();
    const cases = {
        'is_vpn as "yes"': [look, { ...lookup, is_vpn: 'yes' }],
        'is_bogon as null': [look, { ...lookup, is_bogon: null }],
        ...Object.fromEntries(HELD.flatMap((flag) => [
            [`${flag} as "yes"`, [look, { ...lookup, [flag]: 'yes' }]],
            [`${flag} as null`, [look, { ...lookup, [flag]: null }]],
        ])),
        'an asn type of null': [look, { ...lookup, asn: { ...lookup.asn, type: null } }],
        'an asn type of 1': [look, { ...lookup, asn: { ...lookup.asn, type: 1 } }],
        'a hostname of 1': [look, { ...lookup, hostname: 1 }],
        'a tor detail of "x"': [look, { ...lookup, tor: 'x' }],
        'a cdn provider of 1': [look, { ...lookup, cdn: { ...lookup.cdn, provider: 1 } }],
        'is_ispproxy as "yes"': [look, { ...lookup, is_ispproxy: 'yes' }],
        'ispproxy as "x"': [look, { ...lookup, ispproxy: 'x' }],
        'an ispproxy confidence of 1': [look, { ...lookup, ispproxy: { ...ISP.ispproxy, confidence: 1 } }],
        'a resproxy match of 1': [look, { ...lookup, resproxy: { match: 1 } }],
        'a mobproxy match of null': [look, { ...lookup, mobproxy: { match: null } }],
        'an ispproxy provider of 1': [look, { ...lookup, ispproxy: { ...ISP.ispproxy, provider: 1 } }],
        'is_place as "yes"': [look, { ...lookup, is_place: 'yes' }],
        'place as "x"': [look, { ...lookup, place: 'x' }],
        'a place name of 1': [look, { ...lookup, place: { ...PLACE, name: 1 } }],
        'a place iata of true': [look, { ...lookup, place: { ...PLACE, iata: true } }],
        'a place latitude of "x"': [look, { ...lookup, place: { ...PLACE, latitude: 'x' } }],
        'a place latitude of "51.4775"': [look, { ...lookup, place: { ...PLACE, latitude: '51.4775' } }],
        'a place longitude of "x"': [look, { ...lookup, place: { ...PLACE, longitude: 'x' } }],
        'a place longitude of true': [look, { ...lookup, place: { ...PLACE, longitude: true } }],
        'a place longitude of {}': [look, { ...lookup, place: { ...PLACE, longitude: {} } }],
        'dcproxy hits of "3"': [look, {
            ...lookup, dcproxy: { provider: '', provider_name: '', first_seen: '', last_seen: '', hits: '3',
                hits_days_pct: 1, providers_num: 1 },
        }],
        'a web row with a port of "443"': [look, { ...lookup, web: [{ ...lookup.web[0], port: '443' }] }],
        'web as {}': [look, { ...lookup, web: {} }],
        'web of [null]': [look, { ...lookup, web: [null] }],
        'bittorrent clients of [1]': [look, { ...lookup, bittorrent: { ...lookup.bittorrent, clients: [1] } }],
        'a location latitude of "1"': [look, { ...lookup, location: { ...lookup.location, latitude: '1' } }],
        'a location city of 1': [look, { ...lookup, location: { ...lookup.location, city: 1 } }],
        'a location without its members': [look, { ...lookup, location: {} }],
        'an asn of "5"': [look, { ...lookup, asn: { ...lookup.asn, asn: '5' } }],
        'an asn rpki_status of 1': [look, { ...lookup, asn: { ...lookup.asn, rpki_status: 1 } }],
        'a company type of 1': [look, { ...lookup, company: { ...lookup.company, type: 1 } }],
        'company as null': [look, { ...lookup, company: null }],
        'company as "x"': [look, { ...lookup, company: 'x' }],
        'company as []': [look, { ...lookup, company: [] }],
        'company as {}': [look, { ...lookup, company: {} }],
        'a company without name': [look, { ...lookup, company: without(lookup.company, 'name') }],
        'a company without domain': [look, { ...lookup, company: without(lookup.company, 'domain') }],
        'a company name of null': [look, { ...lookup, company: { ...lookup.company, name: null } }],
        'abuse as null': [look, { ...lookup, abuse: null }],
        'abuse as 1': [look, { ...lookup, abuse: 1 }],
        'abuse as {}': [look, { ...lookup, abuse: {} }],
        'abuse without email': [look, { ...lookup, abuse: without(lookup.abuse, 'email') }],
        'an abuse email of null': [look, { ...lookup, abuse: { ...lookup.abuse, email: null } }],
        'abuse validated as "no"': [look, { ...lookup, abuse: { ...lookup.abuse, validated: 'no' } }],
        'a whois asn of "1"': [look, { ...lookup, whois: { ...lookup.whois, asn: '1' } }],
        'rwhois as {}': [look, { ...lookup, rwhois: {} }],
        'hosted_domains total of 1.5': [look, { ...lookup, hosted_domains: { total: 1.5 } }],
        'reverse_ip total of 1.5': [look, { ...lookup, reverse_ip: { total: 1.5 } }],
        'reverse_ip without total': [look, { ...lookup, reverse_ip: { domains: [] } }],
        'reverse_ip domains of [1]': [look, { ...lookup, reverse_ip: { total: 1, domains: [1] } }],
        'reverse_ip as "x"': [look, { ...lookup, reverse_ip: 'x' }],
        'cap_reached as "true"': [look, { ...lookup, cap_reached: 'true' }],
        'myIp with is_web as 0': [(c) => c.myIp(), { ...lookup, is_web: 0 }],
        'num_ips of "1"': [asn, { ...ASN_PAID, num_ips: '1' }],
        'an AS cap_reached of 1': [asn, { ...ASN_PAID, cap_reached: 1 }],
        'a rank of "341"': [asn, { ...ASN_PAID, rank: '341' }],
        'a tier1 of "false"': [asn, { ...ASN_PAID, tier1: 'false' }],
        'upstreams of ["174"]': [asn, { ...ASN_PAID, upstreams: ['174'] }],
        'downstreams of [null]': [asn, { ...ASN_PAID, downstreams: [null] }],
        'an AS hosted_domains without total': [asn, { ...ASN_PAID, hosted_domains: { domains: [] } }],
        'AS hosted domains of [1]': [asn, { ...ASN_PAID, hosted_domains: { total: 1, domains: [1] } }],
        'a reverse_asn without total': [asn, { ...ASN_PAID, reverse_asn: { domains: [] } }],
        'a reverse_asn total of "1"': [asn, { ...ASN_PAID, reverse_asn: { total: '1', domains: [] } }],
        'reverse_asn domains of [1]': [asn, { ...ASN_PAID, reverse_asn: { total: 1, domains: [1] } }],
        'an AS whois value of 1': [asn, { ...ASN_PAID, whois: { ...ASN_PAID.whois, country: 1 } }],
        'a prefix size of "1024"': [asn, { ...ASN_PAID, prefixes: [{ ...ASN_PAID.prefixes[0], size: '1024' }] }],
        'other_origins of ["1"]': [asn, {
            ...ASN_PAID, prefixes: [{ ...ASN_PAID.prefixes[0], other_origins: ['1'] }],
        }],
        'is_registered as "yes"': [domain, { ...DOMAIN_PAID, is_registered: 'yes' }],
        'a domain cap_reached of "false"': [domain, { ...DOMAIN_PAID, cap_reached: 'false' }],
        'an mx priority of "10"': [domain, {
            ...DOMAIN_PAID, dns: { ...DOMAIN_PAID.dns, mx: [{ ...DOMAIN_PAID.dns.mx[0], priority: '10' }] },
        }],
        'dns without cname': [domain, { ...DOMAIN_PAID, dns: without(DOMAIN_PAID.dns, 'cname') }],
        'ip_ranges ipv4 of "256"': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...DOMAIN_PAID.ip_ranges, ipv4: '256' },
        }],
        'ip_ranges ranges of [null]': [domain, { ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, ranges: [null] } }],
        'an ip_ranges range without name': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, ranges: [without(GROUPED_RANGES.ranges[0], 'name')] },
        }],
        'an ip_ranges range name of 1': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, ranges: [{ ...GROUPED_RANGES.ranges[0], name: 1 }] },
        }],
        'an ip_ranges range domain of 5': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, ranges: [{ ...GROUPED_RANGES.ranges[0], domain: 5 }] },
        }],
        'ip_ranges domains of {}': [domain, { ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: {} } }],
        'ip_ranges domains of "example.com"': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: 'example.com' },
        }],
        'ip_ranges domains of [null]': [domain, { ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [null] } }],
        'ip_ranges domains of ["example.com"]': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: ['example.com'] },
        }],
        'an ip_ranges domains entry without domain': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [without(GROUPED_RANGES.domains[0], 'domain')] },
        }],
        'an ip_ranges domains entry without total': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [without(GROUPED_RANGES.domains[0], 'total')] },
        }],
        'an ip_ranges domains entry without ipv4': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [without(GROUPED_RANGES.domains[0], 'ipv4')] },
        }],
        'an ip_ranges domains entry domain of 5': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [{ ...GROUPED_RANGES.domains[0], domain: 5 }] },
        }],
        'an ip_ranges domains entry total of "2"': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [{ ...GROUPED_RANGES.domains[0], total: '2' }] },
        }],
        'an ip_ranges domains entry ipv4 of 1.5': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [{ ...GROUPED_RANGES.domains[0], ipv4: 1.5 }] },
        }],
        'an ip_ranges domains entry total of null': [domain, {
            ...DOMAIN_PAID, ip_ranges: { ...GROUPED_RANGES, domains: [{ ...GROUPED_RANGES.domains[0], total: null }] },
        }],
        'disposable providers of [1]': [domain, {
            ...DOMAIN_PAID, disposable: { confidence: 'high', providers: [1], first_seen: '', last_seen: '' },
        }],
        'hosting as {}': [domain, { ...DOMAIN_PAID, hosting: {} }],
        'hosting of [null]': [domain, { ...DOMAIN_PAID, hosting: [null] }],
        'a hosting entry without asn': [domain, { ...DOMAIN_PAID, hosting: [without(DOMAIN_PAID.hosting[0], 'asn')] }],
        'a hosting asn of "64496"': [domain, {
            ...DOMAIN_PAID, hosting: [{ ...DOMAIN_PAID.hosting[0], asn: { ...DOMAIN_PAID.hosting[0].asn, asn: '64496' } }],
        }],
        'a hosting asn without prefix': [domain, {
            ...DOMAIN_PAID, hosting: [{ ...DOMAIN_PAID.hosting[0], asn: without(DOMAIN_PAID.hosting[0].asn, 'prefix') }],
        }],
        'a cohosted_domains total of "3"': [domain, {
            ...DOMAIN_PAID, cohosted_domains: { ...DOMAIN_PAID.cohosted_domains, total: '3' },
        }],
        'cohosted_domains without ip': [domain, { ...DOMAIN_PAID, cohosted_domains: without(DOMAIN_PAID.cohosted_domains, 'ip') }],
        'cohosted domains of [1]': [domain, {
            ...DOMAIN_PAID, cohosted_domains: { ...DOMAIN_PAID.cohosted_domains, domains: [1] },
        }],
        'a domain reverse_ip total of "3"': [domain, {
            ...DOMAIN_PAID, reverse_ip: { ...DOMAIN_PAID.reverse_ip, total: '3' },
        }],
        'a domain reverse_ip without ip': [domain, { ...DOMAIN_PAID, reverse_ip: without(DOMAIN_PAID.reverse_ip, 'ip') }],
        'a domain reverse_ip without domains': [domain, {
            ...DOMAIN_PAID, reverse_ip: without(DOMAIN_PAID.reverse_ip, 'domains'),
        }],
        'a domain reverse_ip domains of [1]': [domain, {
            ...DOMAIN_PAID, reverse_ip: { ...DOMAIN_PAID.reverse_ip, domains: [1] },
        }],
        'a reverse_ns total of 1.5': [domain, { ...DOMAIN_PAID, reverse_ns: { ...DOMAIN_PAID.reverse_ns, total: 1.5 } }],
        'reverse_ns without total': [domain, { ...DOMAIN_PAID, reverse_ns: without(DOMAIN_PAID.reverse_ns, 'total') }],
        'reverse_ns domains of [1]': [domain, { ...DOMAIN_PAID, reverse_ns: { total: 1, domains: [1] } }],
        'a reverse_mx total of "1"': [domain, { ...DOMAIN_PAID, reverse_mx: { ...DOMAIN_PAID.reverse_mx, total: '1' } }],
        'reverse_mx without domains': [domain, { ...DOMAIN_PAID, reverse_mx: without(DOMAIN_PAID.reverse_mx, 'domains') }],
        'reverse_mx as []': [domain, { ...DOMAIN_PAID, reverse_mx: [] }],
        'a domain company name of 1': [domain, { ...DOMAIN_PAID, company: { ...DOMAIN_PAID.company, name: 1 } }],
        'a domain company without country': [domain, { ...DOMAIN_PAID, company: without(DOMAIN_PAID.company, 'country') }],
        'a domain company without type': [domain, { ...DOMAIN_PAID, company: without(DOMAIN_PAID.company, 'type') }],
        'web as []': [domain, { ...DOMAIN_PAID, web: [] }],
        'web without last_seen': [domain, { ...DOMAIN_PAID, web: without(DOMAIN_PAID.web, 'last_seen') }],
        'a web title of null': [domain, { ...DOMAIN_PAID, web: { ...DOMAIN_PAID.web, title: null } }],
        'web links without hosts': [domain, {
            ...DOMAIN_PAID, web: { ...DOMAIN_PAID.web, links: without(DOMAIN_PAID.web.links, 'hosts') },
        }],
        'web link hosts of [1]': [domain, {
            ...DOMAIN_PAID, web: { ...DOMAIN_PAID.web, links: { ...DOMAIN_PAID.web.links, hosts: [1] } },
        }],
        'a redirects total of 1.5': [domain, { ...DOMAIN_PAID, redirects: { ...DOMAIN_PAID.redirects, total: 1.5 } }],
        'redirects without domains': [domain, { ...DOMAIN_PAID, redirects: without(DOMAIN_PAID.redirects, 'domains') }],
        'backlinks domains of [null]': [domain, {
            ...DOMAIN_PAID, backlinks: { ...DOMAIN_PAID.backlinks, domains: [null] },
        }],
        'backlinks as "3"': [domain, { ...DOMAIN_PAID, backlinks: '3' }],
        'requests of "5"': [ent, { ...ENTITLEMENT, usage: { ...ENTITLEMENT.usage, requests: '5' } }],
        'a hard_limit of "5"': [ent, { ...ENTITLEMENT, usage: { ...ENTITLEMENT.usage, hard_limit: '5' } }],
        'a tier of 1': [ent, { ...ENTITLEMENT, plan: { key: 'max', name: 'Max', tier: 1 } }],
        'a plan name of 1': [ent, { ...ENTITLEMENT, plan: { key: 'max', name: 1, tier: 'max' } }],
        'a plan without a name': [ent, { ...ENTITLEMENT, plan: { key: 'max', tier: 'max' } }],
        'allowed_cidrs of [1]': [ent, { ...ENTITLEMENT, apikey: { ...ENTITLEMENT.apikey, allowed_cidrs: [1] } }],
        'a window_end of "tomorrow"': [ent, {
            ...ENTITLEMENT, usage: { ...ENTITLEMENT.usage, window_end: 'tomorrow' },
        }],
    };
    // Concurrently, since each sits out the retries' backoff.
    await Promise.all(Object.entries(cases).map(async ([name, [call, answer]]) => {
        const c = rawClient(body(JSON.stringify(answer)));
        await assert.rejects(() => call(c.client), (err) => {
            assert.equal(err.kind, 'server_error', `${name}: ${err.message}`);
            assert.equal(err.status, 200, name);
            return true;
        });
        assert.equal(c.calls.length, 3, `${name} is retried`);
    }));
    // A batch entry it cannot read is that address's error alone, unretried.
    const c = rawClient(body(JSON.stringify({ results: { [IP]: { ...lookup, is_vpn: 'yes' } }, errors: {} })));
    const out = await c.client.lookupBatch([IP]);
    assert.equal(out.get(IP).kind, 'server_error');
    assert.equal(c.calls.length, 1);
});

// The basics lack the eight flags, `company` and `abuse`, and may lack `asn.type`. Each reads absent, a lookup
// and a batch entry alike, never false or empty, and `raw` is what the API sent.
const camelOf = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

function leanAnswer(flags, withType) {
    const answer = { ...served(IP), asn: { ...FREE.asn } };
    for (const flag of PAID_FLAGS) {
        delete answer[flag];
    }
    delete answer.company;
    delete answer.abuse;
    if (withType) {
        answer.asn.type = 'hosting';
    } else {
        delete answer.asn.type;
    }
    return Object.assign(answer, flags);
}

async function readTwice(answer) {
    const one = await rawClient(body(JSON.stringify(answer))).client.lookup(IP);
    const batch = rawClient(() => Response.json({ results: { [IP]: answer }, errors: {} }));
    return [one, (await batch.client.lookupBatch([IP])).get(IP)];
}

test('an answer without the paid plan flags or asn.type is read, as a lookup and a batch entry', async () => {
    for (const withType of [true, false]) {
        const answer = leanAnswer({}, withType);
        for (const result of await readTwice(answer)) {
            assert.deepEqual(result.raw, answer);
            for (const flag of PAID_FLAGS) {
                assert.equal(camelOf(flag) in result, false, flag);
                assert.equal(flag in result.raw, false, flag);
            }
            for (const member of ['company', 'abuse']) {
                assert.equal(member in result, false, member);
                assert.equal(member in result.raw, false, member);
            }
            assert.equal(result.isAnycast, FREE.is_anycast);
            assert.equal('type' in result.asn, withType);
            assert.equal(result.asn.type, answer.asn.type);
        }
    }
});

test('a flag the answer carries reads as sent, true or false', async () => {
    for (const value of [true, false]) {
        const answer = leanAnswer(Object.fromEntries(PAID_FLAGS.map((flag) => [flag, value])), true);
        for (const result of await readTwice(answer)) {
            for (const flag of PAID_FLAGS) {
                assert.equal(result[camelOf(flag)], value, flag);
                assert.equal(result.raw[flag], value, flag);
            }
        }
    }
});

// A company or an abuse the answer carries reads as sent, its required members alone included; one it lacks
// is absent, while the other of the two still reads.
test('a company or an abuse the answer carries reads as sent, and an absent one is absent', async () => {
    for (const [company, abuse] of [
        [{ name: 'M247', domain: 'm247.ro' }, { email: 'abuse@m247.ro' }],
        [{ name: '', domain: '' }, { email: '' }],
        [{ ...PAID.company }, { ...PAID.abuse }],
    ]) {
        const answer = { ...leanAnswer({}, true), company: company, abuse: abuse };
        for (const result of await readTwice(answer)) {
            assert.deepEqual(result.company, company);
            assert.deepEqual(result.abuse, abuse);
            assert.deepEqual(result.raw.company, company);
            assert.deepEqual(result.raw.abuse, abuse);
        }
    }
    const half = { ...leanAnswer({}, true), company: { name: 'M247', domain: 'm247.ro' } };
    for (const result of await readTwice(half)) {
        assert.deepEqual(result.company, half.company);
        assert.equal(result.abuse, undefined);
        assert.equal('abuse' in result, false);
        assert.equal('abuse' in result.raw, false);
    }
    const noCompany = { ...leanAnswer({}, true), abuse: { email: 'abuse@m247.ro' } };
    for (const result of await readTwice(noCompany)) {
        assert.equal(result.company, undefined);
        assert.equal('company' in result, false);
        assert.deepEqual(result.abuse, noCompany.abuse);
    }
});

// A domain lookup's hosting rows carry the same network, so one without `type` reads too.
test('a domain host whose network lacks type is read, and one whose type is null is not', async () => {
    const host = (type) => ({
        ...DOMAIN_PAID,
        hosting: [{ ...DOMAIN_PAID.hosting[0], asn: { ...DOMAIN_PAID.hosting[0].asn, type: type } }],
    });
    const answer = await rawClient(body(JSON.stringify(host(undefined)))).client.lookupDomain('example.com');
    assert.equal('type' in answer.hosting[0].asn, false);
    await withoutBackoff(() => assert.rejects(
        () => rawClient(body(JSON.stringify(host(null)))).client.lookupDomain('example.com'),
        (err) => err.kind === 'server_error',
    ));
});

// A first or last seen day is the spec's `format: date`, so one that is no
// RFC 3339 full-date on a real day is unreadable, wherever it sits; it stays a
// string. DomainWeb's `last_seen`, BitTorrent's `last_reachable` and Public Proxy
// IP's `last_usable` may be empty, so they are not days.
test('a seen day that is no full-date is a retried server_error', async () => {
    const day = { first_seen: '2026-06-01', last_seen: '2026-11-12' };
    const lookupBodies = [
        data.lookup.find((c) => c.name === 'paid-full-shape').body,
        data.lookup.find((c) => c.name === 'paid-services').body,
        ISP,
        {
            ...PAID, ip: IP, is_resproxy: true, is_pubproxy: true, is_ssh: true, is_smtp: true,
            resproxy: { provider: 'p', provider_name: 'P', ...day, hits: 7, hits_days_pct: 42, providers_num: 2 },
            pubproxy: {
                entry: true, exit: false, protocols: ['socks5'], num_ports: 1, num_proxies: 0, last_seen: '2026-11-12',
                last_usable: '',
            },
            ssh: { port: 22, banner: 'SSH-2.0-OpenSSH_9.6', host_key_fp: 'SHA256:x', session_ok: true, ...day },
            smtp: { port: 25, banner: '220 mx ESMTP', session_ok: true, ...day },
        },
    ];
    const domainBody = {
        ...DOMAIN_PAID, is_disposable: true,
        disposable: { confidence: 'high', providers: ['p'], ...day },
    };
    const calls = [
        ...lookupBodies.map((answer) => [(c) => c.lookup(answer.ip), answer]),
        [(c) => c.lookupAsn(9009), ASN_PAID],
        [(c) => c.lookupDomain('example.com'), domainBody],
    ];
    // Each answer reads as served, then with one day at a time made unreadable.
    const cases = [];
    for (const [call, answer] of calls) {
        const got = await call(rawClient(body(JSON.stringify(answer))).client);
        assert.deepEqual(got.raw, answer);
        const paths = [];
        const walk = (value, path) => {
            if (Array.isArray(value)) {
                value.forEach((element, i) => walk(element, [...path, i]));
            } else if (value !== null && typeof value === 'object') {
                for (const [member, inner] of Object.entries(value)) {
                    const skip = member === 'last_seen' && path.length === 1 && path[0] === 'web' && !Array.isArray(answer.web);
                    if ((member === 'first_seen' || member === 'last_seen') && !skip) {
                        paths.push([...path, member]);
                    } else {
                        walk(inner, [...path, member]);
                    }
                }
            }
        };
        walk(answer, []);
        for (const path of paths) {
            for (const bad of ['x', '', '2026-02-30', '2026-11-5', '2026-11-05T00:00:00Z', '2026-11-05\n']) {
                const copy = structuredClone(answer);
                path.slice(0, -1).reduce((o, k) => o[k], copy)[path.at(-1)] = bad;
                cases.push([`${path.join('.')} of ${JSON.stringify(bad)}`, call, copy]);
            }
        }
    }
    assert.equal(new Set(cases.map(([name]) => name.split(' of ')[0])).size >= 20, true);
    await withoutBackoff(() => Promise.all(cases.map(async ([name, call, answer]) => {
        const c = rawClient(body(JSON.stringify(answer)));
        await assert.rejects(() => call(c.client), (err) => {
            assert.equal(err.kind, 'server_error', `${name}: ${err.message}`);
            assert.equal(err.status, 200, name);
            return true;
        });
        assert.equal(c.calls.length, 3, `${name} is retried`);
    })));
});

const shapes = await import('../dist/shapes.js');
const GENERATED = readFileSync(new URL('../src/generated/types.gen.ts', import.meta.url), 'utf8');

function block(name) {
    return GENERATED.split(`export type ${name} = {\n`)[1].split('\n};')[0];
}

// The lists are hand-written, so a member the spec makes required, and never null,
// must not be able to go unchecked: read the generated types and compare.
test('each checked lookup member list is every required member of its generated type', () => {
    const required = (name) => [...block(name).matchAll(/^ {4}([a-z][a-z0-9_]*): (.*)$/gm)]
        .filter((m) => !/\| null;$/.test(m[2])).map((m) => m[1]).sort();
    const lists = {
        LookupResponse: shapes.LOOKUP_MEMBERS, WebDetail: shapes.WEB_DETAIL_MEMBERS,
        Location: shapes.LOCATION_MEMBERS,
        Asn: shapes.ASN_MEMBERS, Company: shapes.COMPANY_MEMBERS, AbuseContact: shapes.ABUSE_CONTACT_MEMBERS,
        Whois: shapes.WHOIS_MEMBERS, Rwhois: shapes.RWHOIS_MEMBERS, HostedDomains: shapes.HOSTED_DOMAINS_MEMBERS,
        ReverseIp: shapes.REVERSE_IP_MEMBERS, ReverseAsn: shapes.REVERSE_ASN_MEMBERS,
        AsnLookupResponse: shapes.ASN_LOOKUP_MEMBERS, AsnPrefix: shapes.ASN_PREFIX_MEMBERS,
        DomainLookupResponse: shapes.DOMAIN_LOOKUP_MEMBERS, DomainDns: shapes.DOMAIN_DNS_MEMBERS,
        DnsAddressRecord: shapes.DNS_ADDRESS_RECORD_MEMBERS, DnsMxRecord: shapes.DNS_MX_RECORD_MEMBERS,
        DnsNsRecord: shapes.DNS_NS_RECORD_MEMBERS, DnsCnameRecord: shapes.DNS_CNAME_RECORD_MEMBERS,
        DomainIpRanges: shapes.DOMAIN_IP_RANGES_MEMBERS, DomainIpRangesDomain: shapes.DOMAIN_IP_RANGES_DOMAIN_MEMBERS,
        DomainIpRange: shapes.DOMAIN_IP_RANGE_MEMBERS,
        DomainHost: shapes.DOMAIN_HOST_MEMBERS, CohostedDomains: shapes.COHOSTED_DOMAINS_MEMBERS,
        DomainReverseIp: shapes.DOMAIN_REVERSE_IP_MEMBERS, DomainReverseNs: shapes.DOMAIN_REVERSE_NS_MEMBERS,
        DomainReverseMx: shapes.DOMAIN_REVERSE_MX_MEMBERS, DomainCompany: shapes.DOMAIN_COMPANY_MEMBERS,
        DomainWeb: shapes.DOMAIN_WEB_MEMBERS, DomainWebLinks: shapes.DOMAIN_WEB_LINKS_MEMBERS,
        DomainRedirects: shapes.DOMAIN_REDIRECTS_MEMBERS, DomainBacklinks: shapes.DOMAIN_BACKLINKS_MEMBERS,
        BatchLookupResponse: shapes.BATCH_MEMBERS, UserAgentVerdict: shapes.USER_AGENT_VERDICT_MEMBERS,
        BatchLookupError: shapes.BATCH_ERROR_MEMBERS, Entitlement: shapes.ENTITLEMENT_MEMBERS,
        EntitlementApikey: shapes.ENTITLEMENT_APIKEY_MEMBERS, EntitlementPlan: shapes.ENTITLEMENT_PLAN_MEMBERS,
        EntitlementUsage: shapes.ENTITLEMENT_USAGE_MEMBERS,
    };
    for (const [name, list] of Object.entries(lists)) {
        assert.deepEqual([...list].sort(), required(name), name);
    }
    // Every other member is refused as a null, so each list is exactly what the spec makes nullable.
    const nullable = {
        LookupResponse: [], ClassDetail: [], ProxyDetail: [], IspproxyDetail: [], PubproxyDetail: [],
        CarrierDetail: [], SatelliteDetail: [], SshDetail: [], SmtpDetail: [], WebDetail: [],
        DnsResolverDetail: [], BitTorrentDetail: [], BotDetail: [], PlaceDetail: shapes.PLACE_DETAIL_NULLABLE,
        UserAgentVerdict: [], Location: [], Asn: [], Company: [], AbuseContact: [], Whois: [], Rwhois: [],
        HostedDomains: [], ReverseIp: [], ReverseAsn: [], AsnLookupResponse: [], AsnPrefix: [],
        DomainLookupResponse: [], DomainDns: [], DnsAddressRecord: [], DnsMxRecord: [], DnsNsRecord: [],
        DnsCnameRecord: [], DomainIpRanges: [], DomainIpRangesDomain: [], DomainIpRange: [], DisposableDetail: [],
        DomainHost: [], CohostedDomains: [], DomainReverseIp: [], DomainReverseNs: [], DomainReverseMx: [],
        DomainCompany: [], DomainWeb: [], DomainWebLinks: [], DomainRedirects: [], DomainBacklinks: [],
        BatchLookupError: [], Entitlement: [], EntitlementApikey: shapes.ENTITLEMENT_APIKEY_NULLABLE,
        EntitlementPlan: [], EntitlementUsage: shapes.ENTITLEMENT_USAGE_NULLABLE, Database: shapes.DATABASE_NULLABLE,
        DatabaseVersion: [], DatabaseMetadata: [], DatabaseMetadataColumn: [], DbChecksums: [],
        Download: shapes.DOWNLOAD_NULLABLE,
    };
    for (const [name, list] of Object.entries(nullable)) {
        const declared = [...block(name).matchAll(/^ {4}([a-z][a-z0-9_]*)\??: .*\| null;$/gm)].map((m) => m[1]);
        assert.deepEqual([...list].sort(), declared.sort(), name);
    }
    // A detail object requires nothing, which is what lets `{}` stand under a false flag.
    for (const name of ['ClassDetail', 'ProxyDetail', 'IspproxyDetail', 'PubproxyDetail', 'CarrierDetail',
        'SatelliteDetail', 'SshDetail', 'SmtpDetail', 'DnsResolverDetail', 'BitTorrentDetail', 'DisposableDetail',
        'BotDetail', 'PlaceDetail']) {
        assert.deepEqual(required(name), [], name);
    }
});

// Each type table names every member of its generated type, optional and nullable
// ones included, so a member the spec adds is typed before it can come back unread.
test('each lookup type table covers every member of its generated type', () => {
    const members = (name) => [...block(name).matchAll(/^ {4}([a-z][a-z0-9_]*)\??: /gm)].map((m) => m[1]).sort();
    const tables = {
        LookupResponse: shapes.LOOKUP_TYPES, ClassDetail: shapes.CLASS_DETAIL_TYPES,
        ProxyDetail: shapes.PROXY_DETAIL_TYPES, IspproxyDetail: shapes.ISPPROXY_DETAIL_TYPES,
        PubproxyDetail: shapes.PUBPROXY_DETAIL_TYPES,
        CarrierDetail: shapes.CARRIER_DETAIL_TYPES, SatelliteDetail: shapes.SATELLITE_DETAIL_TYPES,
        SshDetail: shapes.SSH_DETAIL_TYPES, SmtpDetail: shapes.SMTP_DETAIL_TYPES,
        WebDetail: shapes.WEB_DETAIL_TYPES,
        DnsResolverDetail: shapes.DNS_RESOLVER_DETAIL_TYPES, BitTorrentDetail: shapes.BITTORRENT_DETAIL_TYPES,
        BotDetail: shapes.BOT_DETAIL_TYPES, PlaceDetail: shapes.PLACE_DETAIL_TYPES,
        UserAgentVerdict: shapes.USER_AGENT_VERDICT_TYPES, Location: shapes.LOCATION_TYPES, Asn: shapes.ASN_TYPES, Company: shapes.COMPANY_TYPES,
        AbuseContact: shapes.ABUSE_CONTACT_TYPES, Whois: shapes.WHOIS_TYPES, Rwhois: shapes.RWHOIS_TYPES,
        HostedDomains: shapes.HOSTED_DOMAINS_TYPES, ReverseIp: shapes.REVERSE_IP_TYPES,
        ReverseAsn: shapes.REVERSE_ASN_TYPES, AsnLookupResponse: shapes.ASN_LOOKUP_TYPES,
        AsnPrefix: shapes.ASN_PREFIX_TYPES, DomainLookupResponse: shapes.DOMAIN_LOOKUP_TYPES,
        DomainDns: shapes.DOMAIN_DNS_TYPES, DnsAddressRecord: shapes.DNS_ADDRESS_RECORD_TYPES,
        DnsMxRecord: shapes.DNS_MX_RECORD_TYPES, DnsNsRecord: shapes.DNS_NS_RECORD_TYPES,
        DnsCnameRecord: shapes.DNS_CNAME_RECORD_TYPES, DomainIpRanges: shapes.DOMAIN_IP_RANGES_TYPES,
        DomainIpRangesDomain: shapes.DOMAIN_IP_RANGES_DOMAIN_TYPES,
        DomainIpRange: shapes.DOMAIN_IP_RANGE_TYPES, DisposableDetail: shapes.DISPOSABLE_DETAIL_TYPES,
        DomainHost: shapes.DOMAIN_HOST_TYPES, CohostedDomains: shapes.COHOSTED_DOMAINS_TYPES,
        DomainReverseIp: shapes.DOMAIN_REVERSE_IP_TYPES, DomainReverseNs: shapes.DOMAIN_REVERSE_NS_TYPES,
        DomainReverseMx: shapes.DOMAIN_REVERSE_MX_TYPES, DomainCompany: shapes.DOMAIN_COMPANY_TYPES,
        DomainWeb: shapes.DOMAIN_WEB_TYPES, DomainWebLinks: shapes.DOMAIN_WEB_LINKS_TYPES,
        DomainRedirects: shapes.DOMAIN_REDIRECTS_TYPES, DomainBacklinks: shapes.DOMAIN_BACKLINKS_TYPES,
        BatchLookupError: shapes.BATCH_ERROR_TYPES, Entitlement: shapes.ENTITLEMENT_TYPES,
        EntitlementApikey: shapes.ENTITLEMENT_APIKEY_TYPES, EntitlementPlan: shapes.ENTITLEMENT_PLAN_TYPES,
        EntitlementUsage: shapes.ENTITLEMENT_USAGE_TYPES,
    };
    for (const [name, table] of Object.entries(tables)) {
        assert.deepEqual(Object.keys(table).sort(), members(name), name);
    }
    // Each wire member the client maps has a type, and `number` only where the spec says so.
    for (const [name, table] of Object.entries(tables)) {
        for (const [member, kind] of Object.entries(table)) {
            if (kind === 'number' || kind === 'integer') {
                const declared = new RegExp(`^ {4}${member}\\??: (.*);$`, 'm').exec(block(name))?.[1];
                assert.match(declared ?? '', /^number( \| null)?$/, `${name}.${member}`);
            }
        }
    }
});
