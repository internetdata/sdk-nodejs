// The parts of the client the shared corpus does not reach: what goes onto the
// wire, how each response is unwrapped, and what is worth a retry.
//
// Runs against dist/, which is what actually ships.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { test } from 'node:test';
import { inspect } from 'node:util';

import { DEFAULT_BASE_URL, InternetData, InternetDataError, isBogon } from '../dist/index.js';
import { createCore } from '../dist/middleware/index.js';
import { withoutBackoff } from './backoff.mjs';

const KEY = 'test-key';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
const answer = (name) => data.lookup.find((c) => c.name === name).body;
// A served answer for any address: the free plan's basics, as the corpus spells it.
const served = (ip) => ({ ...answer('free-answer'), ip: ip });
const ENTITLEMENT = {
    org_id: 'o', apikey: { id: 'k', expires: null, allowed_cidrs: [] }, plan: { key: 'max', name: 'Max', tier: 'max' },
    usage: { requests: 1, quota: 10, hard_limit: null, window_start: '2026-10-01T00:00:00Z', window_end: '2026-11-01T00:00:00Z' },
};

const CHECKSUMS = {
    md5: 'd41d8cd98f00b204e9800998ecf8427e',
    sha1: 'da39a3ee5e6b4b0d3255bfef95601890afd80709',
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    sha512: 'cf83e1357eefb8bd',
};

const METADATA = {
    id: 'small_v1',
    update_freq: 'daily',
    updated: '2026-09-04',
    entries: 42,
    schema: { csvgz: [{ name: 'asn', type: 'int' }] },
    size: { csvgz: 264 },
};

function stub(replies) {
    const calls = [];
    const queue = Array.isArray(replies) ? [...replies] : null;
    const fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        const headers = input?.headers ?? new Headers(init?.headers ?? {});
        calls.push({ url: new URL(url), authorization: headers.get('authorization') });
        const r = queue === null ? replies : (queue.shift() ?? replies[replies.length - 1]);
        return new Response(JSON.stringify(r.body ?? {}), {
            status: r.status ?? 200,
            headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
        });
    };
    return { calls: calls, fetch: fetch };
}

function clientFor(replies, options = {}) {
    const s = stub(replies);
    return {
        calls: s.calls,
        client: new InternetData({ apiKey: KEY, fetch: s.fetch, retries: 0, ...options }),
    };
}

// The key is optional because what the API serves without a license is a product
// decision, and a client that cannot be built without one would have to break
// its own signature to follow it. What must never happen is `Authorization:
// Bearer ` with nothing after it, which reads as a wrong key rather than none.
test('a client builds with no key and sends no authorization header', async () => {
    for (const options of [{}, { apiKey: undefined }, { apiKey: '' }, { apiKey: '   ' }, { apiKey: '\t' }, { apiKey: ' \n' }]) {
        const s = stub({ body: { databases: [] } });
        const client = new InternetData({ fetch: s.fetch, retries: 0, ...options });

        await client.database.list();

        assert.equal(s.calls[0].authorization, null, `apiKey: ${JSON.stringify(options.apiKey)}`);
    }
});

test('the key reaches the wire as a bearer token, at the documented host', async () => {
    const c = clientFor({ body: { databases: [] } });

    await c.client.database.list();

    assert.equal(c.calls[0].authorization, `Bearer ${KEY}`);
    assert.equal(c.calls[0].url.origin, DEFAULT_BASE_URL);
    assert.equal(c.calls[0].url.pathname, '/api/v2/database/list');
});

test('baseUrl moves every request', async () => {
    const c = clientFor({ body: { databases: [] } }, { baseUrl: 'https://staging.example.test' });

    await c.client.database.list();

    assert.equal(c.calls[0].url.origin, 'https://staging.example.test');
});

test('metadata is the exporter document, served through unchanged', async () => {
    const c = clientFor({ body: METADATA });

    const meta = await c.client.database.metadata('small_v1');

    assert.deepEqual(meta, METADATA);
    assert.equal(c.calls[0].url.pathname, '/api/v2/database/metadata');
    assert.equal(c.calls[0].url.searchParams.get('id'), 'small_v1');
});

// The unwrap DEPTH, which shipped broken in the VPNDetection Node SDK's 1.0.x:
// `checksums` nests under a key, so reading a top-level sha256 yields undefined.
test('checksums unwraps past the envelope', async () => {
    const c = clientFor({ body: { id: 'small_v1', format: 'csvgz', checksums: CHECKSUMS } });

    const got = await c.client.database.checksums('small_v1', 'csvgz');

    assert.deepEqual(got, CHECKSUMS);
    assert.equal(c.calls[0].url.searchParams.get('format'), 'csvgz');
});

test('downloads unwraps the envelope and passes a limit only when given one', async () => {
    const row = {
        dataset_id: 'small_v1', format: 'csvgz', outcome: 'ok', sample: false, open: true, bytes: 264,
        http_status: 302, apikey_id: 'k', client_ip: '203.0.113.1', user_agent: 'x',
        created: '2026-09-04T00:00:00Z',
    };
    const c = clientFor({ body: { downloads: [row] } });

    assert.deepEqual(await c.client.database.downloads(), [row]);
    assert.equal(c.calls[0].url.searchParams.get('limit'), null);

    await c.client.database.downloads({ limit: 5 });
    assert.equal(c.calls[1].url.searchParams.get('limit'), '5');
});

test('a 5xx is retried and a success on a later attempt is returned', async () => {
    const c = clientFor(
        [{ status: 503, body: { rc: 'NOT_AVAILABLE' } }, { body: { databases: [] } }],
        { retries: 2 },
    );

    assert.deepEqual(await c.client.database.list(), []);
    assert.equal(c.calls.length, 2);
});

test('a key is sent without the blanks around it', async () => {
    const c = clientFor({ body: { databases: [] } }, { apiKey: ` ${KEY}\n` });

    await c.client.database.list();

    assert.equal(c.calls[0].authorization, `Bearer ${KEY}`);
});

// fetch refuses a header holding one, so through 2.5.1 every call failed as a
// retried network error with nothing sent; a CRLF would otherwise start a header.
test('a key holding a control character is refused where it is set', () => {
    for (const apiKey of ['k\x01ey', 'key\r\nX-Injected: 1', 'k\u007fey', 42]) {
        assert.throws(() => new InternetData({ apiKey: apiKey }), (err) => {
            assert.ok(err instanceof InternetDataError);
            assert.equal(err.kind, 'bad_request');
            return true;
        }, JSON.stringify(apiKey));
    }
});

// fetch sends a header as Latin-1 and refuses anything past it, so through 2.7.3
// such a key failed every call as a retried network error with nothing sent.
test('a key holding a character past U+00FF is refused where it is set', async () => {
    for (const codePoint of [0x100, 0x4e2d, 0x1f600]) {
        const apiKey = `k${String.fromCodePoint(codePoint)}ey`;
        assert.throws(() => new InternetData({ apiKey: apiKey }), (err) => {
            assert.ok(err instanceof InternetDataError);
            assert.equal(err.kind, 'bad_request');
            return true;
        }, codePoint.toString(16));
    }
    const latin1 = `k${String.fromCodePoint(0xe9)}${String.fromCodePoint(0x85)}y`;
    const c = clientFor({ body: { databases: [] } }, { apiKey: latin1 });
    await c.client.database.list();
    assert.equal(c.calls[0].authorization, `Bearer ${latin1}`);
});

// Through 2.7.3 a negative, NaN or non-number failed every call with p-retry's own
// TypeError as a network error, and a fraction ended a failing call as one too.
test('a retry count p-retry cannot run is refused where it is set', async () => {
    for (const retries of [-1, NaN, 1.5, '2', -Infinity]) {
        assert.throws(() => new InternetData({ retries: retries }), (err) => {
            assert.ok(err instanceof InternetDataError);
            assert.equal(err.kind, 'bad_request');
            return true;
        }, String(retries));
    }
    for (const retries of [0, 1, Infinity]) {
        const c = clientFor({ body: { databases: [] } }, { retries: retries });
        assert.deepEqual(await c.client.database.list(), [], String(retries));
    }
});

// Digits, or one of RFC 9110's three date forms in GMT, and nothing else: through
// 2.5.1 `Number` and `Date.parse` read `+1`, `0x10`, `1e3`, `1.5`, ISO dates, other
// zones and 31 November as throttles, and asctime as local time.
test('a Retry-After is seconds or an HTTP date and nothing else', async () => {
    const at = (offset) => new Date(Date.now() + offset);
    const day = (d) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()];
    const forms = {
        imf: (d) => d.toUTCString(),
        rfc850: (d) => {
            const [, dd, mon, yyyy, time] = d.toUTCString().split(' ');
            return `${day(d)}, ${dd}-${mon}-${yyyy.slice(2)} ${time} GMT`;
        },
        asctime: (d) => {
            const [wkd, , mon, yyyy, time] = d.toUTCString().split(' ');
            return `${wkd.slice(0, 3)} ${mon} ${String(d.getUTCDate()).padStart(2, ' ')} ${time} ${yyyy}`;
        },
    };
    for (const [form, format] of Object.entries(forms)) {
        // Computed when its case runs: a date fixed up front can pass before it is served.
        const c = clientFor({ status: 429, body: { rc: 'RATE_LIMITED' }, headers: { 'retry-after': format(at(10_000)) } });
        await assert.rejects(() => c.client.database.list(), (err) => {
            assert.equal(err.kind, 'rate_limited', form);
            assert.ok(err.retryAfterSeconds >= 8 && err.retryAfterSeconds <= 11, `${form}: ${err.retryAfterSeconds}`);
            return true;
        });
    }
    for (const value of ['7', '0']) {
        const c = clientFor({ status: 429, body: { rc: 'RATE_LIMITED' }, headers: { 'retry-after': value } });
        await assert.rejects(() => c.client.database.list(), (err) => {
            assert.equal(err.kind, 'rate_limited', value);
            assert.equal(err.retryAfterSeconds, Number(value));
            return true;
        });
    }
    const spent = [
        '+1', '-1', 'x', 'tomorrow', '1e400', '0x10', '0b11', '1_0', '1e3', '1.5', '2099-01-01',
        '2099-01-01T00:00:00', 'Jan 1 2099', 'Sun, 31 Nov 2099 08:49:37 GMT', 'Fri, 01 Jan 2099 00:00:00 PST',
        'Fri, 01 Jan 2099 00:00:00 +0500', 'Fri, 01 Jan 2099 24:00:00 GMT', 'Xyz, 01 Jan 2099 00:00:00 GMT',
    ];
    for (const value of spent) {
        const c = clientFor({ status: 429, body: { rc: 'RATE_LIMITED' }, headers: { 'retry-after': value } }, { retries: 2 });
        await assert.rejects(() => c.client.database.list(), (err) => {
            assert.equal(err.kind, 'quota_exceeded', value);
            return true;
        });
        assert.equal(c.calls.length, 1, value);
    }
});

test('a 429 is retried only when it carries Retry-After', async () => {
    const limited = clientFor(
        [{ status: 429, body: { rc: 'RATE_LIMITED' }, headers: { 'retry-after': '0' } },
            { body: { databases: [] } }],
        { retries: 2 },
    );
    assert.deepEqual(await limited.client.database.list(), []);
    assert.equal(limited.calls.length, 2);

    const spent = clientFor({ status: 429, body: { rc: 'QUOTA_EXCEEDED' } }, { retries: 2 });
    await assert.rejects(() => spent.client.database.list(), (err) => {
        assert.equal(err.kind, 'quota_exceeded');
        return true;
    });
    assert.equal(spent.calls.length, 1, 'a spent quota must not be hammered');
});

test('a Retry-After is not waited out when no retry is left', async () => {
    const limited = clientFor(
        { status: 429, body: { rc: 'RATE_LIMITED' }, headers: { 'retry-after': '3' } },
        { retries: 0 },
    );
    const started = Date.now();
    await assert.rejects(() => limited.client.database.list(), (err) => {
        assert.equal(err.kind, 'rate_limited');
        assert.equal(err.retryAfterSeconds, 3);
        return true;
    });
    assert.equal(limited.calls.length, 1);
    assert.ok(Date.now() - started < 1000, `failed after ${Date.now() - started} ms`);
});

test('a transport failure surfaces as a network error', async () => {
    const client = new InternetData({
        apiKey: KEY,
        retries: 0,
        fetch: async () => {
            throw new TypeError('fetch failed');
        },
    });

    await assert.rejects(() => client.database.list(), (err) => {
        assert.ok(err instanceof InternetDataError);
        assert.equal(err.kind, 'network');
        assert.equal(err.retryable, true);
        return true;
    });
});

test('a hung API is abandoned at the deadline, not held until undici gives up', async () => {
    const client = new InternetData({ retries: 0, timeoutMs: 80, fetch: () => new Promise(() => {}) });
    const started = Date.now();
    await assert.rejects(
        () => client.database.list(),
        (err) => err instanceof InternetDataError && err.kind === 'network' && err.retryable
            && /timed out after 80ms/.test(err.message),
    );
    assert.ok(Date.now() - started < 2000, 'the deadline did not hold');
});

// Two ways a response stalls: nothing arrives, or the headers do and the body
// never finishes. The deadline has to bound the whole call, not just the first.
const STALLS = {
    'no response': () => new Promise(() => {}),
    'a body that never ends': async () => new Response(new ReadableStream({ start() {} }), {
        status: 200, headers: { 'content-type': 'application/json' },
    }),
};

// Answers POST /batch as the API does: a body past 512 KB is refused whole, and text that is no address
// gets its own 400.
function limitedBatchFetch() {
    const sizes = [];
    const fetch = async (input) => {
        const body = await input.text();
        sizes.push(Buffer.byteLength(body));
        if (Buffer.byteLength(body) > 512 * 1024) {
            return Response.json({ error: 'request body too large' }, { status: 413 });
        }
        const results = {};
        const errors = {};
        for (const ip of JSON.parse(body).ips) {
            if (isIP(ip)) {
                results[ip] = served(ip);
            } else {
                errors[ip] = { status: 400, error: 'not a valid IP address' };
            }
        }
        return Response.json({ results: results, errors: errors });
    };
    return { fetch: fetch, sizes: sizes };
}

const PUBLIC = Array.from({ length: 940 }, (_, i) => `8.8.${i >> 8}.${i & 255}`);

test('over-long lines in a batch cost only their own entries', async () => {
    // Two bytes a character, so a limit counted in characters would not split these.
    const junk = Array.from({ length: 60 }, (_, i) => `${String(i).padStart(2, '0')}${'é'.repeat(4499)}`);
    assert.equal(Buffer.byteLength(junk[0]), 9000);
    const t = limitedBatchFetch();
    const client = new InternetData({ apiKey: KEY, fetch: t.fetch, retries: 0 });

    const answers = await client.lookupBatch([...PUBLIC.slice(0, 500), ...junk, ...PUBLIC.slice(500)]);

    assert.equal(answers.size, 1000);
    assert.deepEqual(PUBLIC.filter((ip) => answers.get(ip).ip !== ip), []);
    assert.deepEqual(junk.map((line) => answers.get(line).status), junk.map(() => 400));
    assert.ok(t.sizes.length > 1 && t.sizes.every((size) => size <= 512 * 1024), `sent ${t.sizes}`);
});

test('an entry too long for any request is sent alone and costs only itself', async () => {
    const huge = 'x'.repeat(600_000);
    const t = limitedBatchFetch();
    const client = new InternetData({ apiKey: KEY, fetch: t.fetch, retries: 0 });

    const answers = await client.lookupBatch([huge, '8.8.8.8']);

    assert.deepEqual([...answers.keys()], [huge, '8.8.8.8']);
    assert.equal(answers.get(huge).status, 413);
    assert.equal(answers.get('8.8.8.8').ip, '8.8.8.8');
    assert.equal(t.sizes.length, 2);
});

// Quotes take two bytes each once serialized, so counting an agent's own length would send too much.
test('a batch counts its user agents and their JSON escaping', async () => {
    const ips = PUBLIC.slice(0, 500);
    const t = limitedBatchFetch();
    const client = new InternetData({ apiKey: KEY, fetch: t.fetch, retries: 0 });

    const answers = await client.lookupBatch(ips, {
        userAgents: Object.fromEntries(ips.map((ip) => [ip, '"'.repeat(600)])),
    });

    assert.deepEqual(ips.filter((ip) => answers.get(ip).ip !== ip), []);
    assert.ok(t.sizes.length > 1 && t.sizes.every((size) => size <= 512 * 1024), `sent ${t.sizes}`);
});

// Every call that takes per-call options, each surfacing its failure as a
// rejection. A batch reports a failed chunk as every address's value instead of
// throwing, so that one rethrows what it was given.
const PER_CALL = {
    'lookup': (c, o) => c.lookup('146.70.116.130', o),
    'myIp': (c, o) => c.myIp(o),
    'myEntitlement': (c, o) => c.myEntitlement(o),
    'lookupAsn': (c, o) => c.lookupAsn(9009, o),
    'lookupDomain': (c, o) => c.lookupDomain('example.com', o),
    'lookupBatch': async (c, o) => {
        const answers = [...(await c.lookupBatch(['146.70.116.130', '9.9.9.9'], o)).values()];
        assert.ok(answers.every((a) => a instanceof InternetDataError), 'the chunk should fail as a whole');
        throw answers[0];
    },
    'database.downloads': (c, o) => c.database.downloads({ limit: 5, ...o }),
    'oauth.metadata': (c, o) => c.oauth.metadata(o),
    'oauth.deviceAuthorization': (c, o) => c.oauth.deviceAuthorization('your-client-id', o),
    'oauth.exchangeDeviceCode': (c, o) => c.oauth.exchangeDeviceCode('your-client-id', 'mo_dc_x', o),
    'oauth.exchangeRefreshToken': (c, o) => c.oauth.exchangeRefreshToken('your-client-id', 'mo_rt_x', o),
    'oauth.revoke': (c, o) => c.oauth.revoke('your-client-id', 'mo_rt_x', o),
    'oauth.register': (c, o) => c.oauth.register(['http://127.0.0.1/cb'], o),
    'oauth.exchangeAuthorizationCode': (c, o) => c.oauth.exchangeAuthorizationCode(
        'your-client-id', 'mo_ac_x', 'v'.repeat(43), 'http://127.0.0.1/cb', o,
    ),
    // Waits nothing, and parks rather than spinning if the poll never ends.
    'oauth.pollDeviceToken': (c, o) => {
        let waits = 0;
        c.oauth.clock = {
            now: () => 0,
            sleep: () => (++waits > 16 ? new Promise(() => {}) : Promise.resolve()),
        };
        const device = {
            device_code: 'mo_dc_x', user_code: 'x', verification_uri: 'x', expires_in: 900, interval: 5,
        };
        return c.oauth.pollDeviceToken('your-client-id', device, o);
    },
};

// Set BELOW the client's, so the only deadline that can fire in time is the
// per-call one, and its message names which one it was.
test('a per-call timeoutMs bounds every call below the client default', async () => {
    for (const [stallName, stall] of Object.entries(STALLS)) {
        for (const [call, invoke] of Object.entries(PER_CALL)) {
            const client = new InternetData({ retries: 0, timeoutMs: 10_000, cache: false, fetch: stall });
            const label = `${call}, ${stallName}`;
            const started = Date.now();
            await assert.rejects(() => invoke(client, { timeoutMs: 80 }), (err) => {
                assert.ok(err instanceof InternetDataError, `${label}: wrong error type`);
                assert.equal(err.kind, 'network', label);
                assert.equal(err.retryable, true, label);
                assert.match(err.message, /timed out after 80ms/, label);
                return true;
            });
            assert.ok(Date.now() - started < 2000, `${label}: the per-call deadline did not hold`);
        }
    }
});

// Per ATTEMPT, like the client-level one: a retried call gets a fresh budget.
test('a per-call timeoutMs applies to each attempt', async () => {
    let calls = 0;
    const client = new InternetData({
        retries: 1,
        timeoutMs: 10_000,
        fetch: () => {
            calls++;
            return new Promise(() => {});
        },
    });
    await assert.rejects(
        () => client.database.downloads({ timeoutMs: 80 }),
        (err) => err instanceof InternetDataError && /timed out after 80ms/.test(err.message),
    );
    assert.equal(calls, 2, 'one attempt plus one retry, each abandoned at its own deadline');
});

test('a per-call timeoutMs never reaches the wire', async () => {
    const c = clientFor({ body: { downloads: [] } });

    await c.client.database.downloads({ limit: 5, timeoutMs: 5000 });

    assert.deepEqual([...c.calls[0].url.searchParams.keys()], ['limit']);
});

test('a dataset transfer is exempt from the deadline', async () => {
    // Serves the 302 slowly enough to blow a tiny budget, then a body that
    // arrives after it. Only the API leg is bounded, so the transfer completes.
    const client = new InternetData({
        retries: 0,
        timeoutMs: 5000,
        fetch: async (input) => {
            const url = typeof input === 'string' ? input : input.url;
            if (url.includes('/download')) {
                return new Response(null, { status: 302, headers: { location: 'https://s3.invalid/f' } });
            }
            await new Promise((r) => setTimeout(r, 60));
            return new Response('payload', { status: 200 });
        },
    });
    const url = await client.database.downloadUrl('any_v1', 'csvgz');
    assert.equal(url, 'https://s3.invalid/f');
    assert.equal((await client.database.downloadBytes('any_v1', 'csvgz')).length, 7);
});

// The spec documents three credential forms because the API accepts three, and
// the generator will happily apply all of them - putting the key in the query
// string of every request. A query string is the one place a secret must not
// be: access logs, proxy logs and browser history all keep it, and none of
// those are ours. Asserted on what leaves the client, because the request
// succeeds either way.
test('the key is sent in the Authorization header and nowhere else', async () => {
    let seen = null;
    const fetchFn = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        const headers = new Headers(input?.headers ?? init?.headers ?? {});
        seen = {
            query: url.searchParams.get('apikey'),
            authorization: headers.get('authorization'),
            xApiKey: headers.get('x-api-key'),
        };
        return new Response(JSON.stringify({ databases: [] }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    await new InternetData({ fetch: fetchFn, apiKey: 'SECRET' }).database.list();

    assert.equal(seen.authorization, 'Bearer SECRET');
    assert.equal(seen.query, null, 'the key must never reach a URL');
    assert.equal(seen.xApiKey, null, 'one credential form, not three');
});

// Node.js's `Request` takes no URL with a login, so this one stands in for a runtime's that does, as Deno's,
// which sends the login as Basic auth beside the request's own headers: through 3.9.1 every call sent both.
test('a base URL with a login sends the API key alone, and the login only without one', async (t) => {
    const NativeRequest = globalThis.Request;
    t.after(() => {
        globalThis.Request = NativeRequest;
    });
    globalThis.Request = class extends NativeRequest {
        constructor(input, init) {
            const login = typeof input === 'string' ? /^(https?:\/\/)([^/?#]*)@/.exec(input) : null;
            super(login === null ? input : input.replace(login[0], login[1]), init);
            if (login !== null) {
                this.headers.append('authorization', `Basic ${btoa(login[2])}`);
            }
        }
    };
    const sent = [];
    const fetch = async (input) => {
        const path = new URL(input.url).pathname;
        sent.push([path, input.headers.get('authorization')]);
        if (path === '/api/v2/database/download') {
            return new Response(null, { status: 302, headers: { location: 'https://s3.invalid/f' } });
        }
        if (path === '/batch') {
            return Response.json({ results: {}, errors: {} });
        }
        return Response.json(path === '/api/v2/database/list' ? { databases: [] } : served('8.8.8.8'));
    };
    const paths = ['/8.8.8.8', '/batch', '/api/v2/database/list', '/api/v2/database/download'];

    for (const [apiKey, login, expected] of [
        [KEY, 'user:pass', `Bearer ${KEY}`],
        [KEY, 's3cret', `Bearer ${KEY}`],
        [undefined, 'user:pass', `Basic ${btoa('user:pass')}`],
    ]) {
        const client = new InternetData({ apiKey: apiKey, baseUrl: `https://${login}@api.example.test`, fetch: fetch });
        sent.length = 0;
        await client.lookup('8.8.8.8');
        await client.lookupBatch(['9.9.9.9', '1.1.1.1']);
        await client.database.list();
        await client.database.downloadUrl('bogon_ip_v1', 'mmdb');
        assert.deepEqual(sent, paths.map((path) => [path, expected]), `${apiKey} ${login}`);
    }
});

// Answers every call the way its path expects and records the paths, so a
// doubled slash shows up as a path rather than as whatever a server makes of it.
function pathRecordingFetch() {
    const paths = [];
    const fn = async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const path = new URL(request.url).pathname;
        paths.push(path);
        if (path.endsWith('/download')) {
            return new Response(null, { status: 302, headers: { location: 'https://s3.invalid/f' } });
        }
        let body = { databases: [] };
        if (path.endsWith('oauth-authorization-server')) {
            body = { issuer: 'x', authorization_endpoint: 'x', token_endpoint: 'x' };
        } else if (path.endsWith('/batch')) {
            body = { results: { '9.9.9.9': served('9.9.9.9') }, errors: {} };
        } else if (path.startsWith('/asn/')) {
            body = answer('asn-free-answer');
        } else if (path.startsWith('/domain/')) {
            body = answer('domain-free-answer');
        } else if (path.endsWith('/entitlement')) {
            body = ENTITLEMENT;
        } else if (!path.startsWith('/api/') && !path.startsWith('/oauth/')) {
            body = served('8.8.8.8');
        }
        return new Response(JSON.stringify(body), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    return { fetch: fn, paths: paths };
}

// Every path the client appends starts with a slash. One trailing slash on the
// base URL was dropped, but through 2.3.0 a second doubled into every path
// (//api/v2/database/list), which the API answers with a redirect.
test('every trailing slash on the base URL is dropped', async (t) => {
    for (const suffix of ['/', '//', '///']) {
        await t.test(JSON.stringify(suffix), async () => {
            const stub = pathRecordingFetch();
            const client = new InternetData({
                baseUrl: `https://api.example.test${suffix}`, apiKey: KEY, fetch: stub.fetch, retries: 0,
            });
            await client.lookup('8.8.8.8');
            await client.lookupBatch(['9.9.9.9']);
            await client.myIp();
            await client.lookupAsn(9009);
            await client.lookupDomain('example.com');
            await client.myEntitlement();
            await client.database.list();
            await client.database.downloadUrl('small_v1', 'csvgz');
            await client.oauth.metadata();
            await client.oauth.revoke('internetdata-cli', 'mo_rt_x');
            assert.deepEqual(stub.paths, [
                '/8.8.8.8', '/batch', '/myip', '/asn/9009', '/domain/example.com', '/api/v1/entitlement',
                '/api/v2/database/list', '/api/v2/database/download',
                '/.well-known/oauth-authorization-server', '/oauth/revoke',
            ]);
        });
    }
});

// setTimeout runs 0, a negative, NaN, Infinity and anything past 2^31 - 1 ms as
// 1 ms, so through 2.3.0 each failed every call as a timeout 1 ms in, retried.
// Refused where set instead, and per call before the poll's first wait.
const IMPOSSIBLE_TIMEOUTS = [0, -1, NaN, Infinity, 2 ** 31, '5000'];

test('a timeout no attempt can meet is refused on the client', () => {
    for (const timeoutMs of IMPOSSIBLE_TIMEOUTS) {
        assert.throws(() => new InternetData({ timeoutMs: timeoutMs }),
            (err) => err instanceof InternetDataError && err.kind === 'bad_request', String(timeoutMs));
    }
    for (const timeoutMs of [1, 2 ** 31 - 1]) {
        assert.doesNotThrow(() => new InternetData({ timeoutMs: timeoutMs }), String(timeoutMs));
    }
});

test('a timeout no attempt can meet is refused per call, before any request', async () => {
    const stub = pathRecordingFetch();
    const client = new InternetData({ apiKey: KEY, fetch: stub.fetch, retries: 0 });
    await client.lookup('8.8.8.8');
    const asked = stub.paths.length;
    const calls = {
        'a bogon': (o) => client.lookup('10.0.0.1', o),
        'a cached address': (o) => client.lookup('8.8.8.8', o),
        'a batch': (o) => client.lookupBatch(['10.0.0.1', '8.8.8.8'], o),
        'myIp': (o) => client.myIp(o),
        'myEntitlement': (o) => client.myEntitlement(o),
        'lookupAsn': (o) => client.lookupAsn(9009, o),
        'lookupDomain': (o) => client.lookupDomain('example.com', o),
        'downloads': (o) => client.database.downloads(o),
        'metadata': (o) => client.oauth.metadata(o),
        'deviceAuthorization': (o) => client.oauth.deviceAuthorization('internetdata-cli', o),
        'exchangeDeviceCode': (o) => client.oauth.exchangeDeviceCode('internetdata-cli', 'mo_dc_x', o),
        'exchangeRefreshToken': (o) => client.oauth.exchangeRefreshToken('internetdata-cli', 'mo_rt_x', o),
        'revoke': (o) => client.oauth.revoke('internetdata-cli', 'mo_rt_x', o),
        'pollDeviceToken': (o) => client.oauth.pollDeviceToken('internetdata-cli', {
            device_code: 'mo_dc_x', user_code: 'x', verification_uri: 'x', expires_in: 900, interval: 2,
        }, o),
    };
    // Before its first wait, not after sitting out the interval.
    const started = performance.now();
    await assert.rejects(calls.pollDeviceToken({ timeoutMs: 0 }), InternetDataError);
    assert.ok(performance.now() - started < 1000, 'the poll waited before refusing');
    for (const timeoutMs of IMPOSSIBLE_TIMEOUTS) {
        for (const [name, call] of Object.entries(calls)) {
            await assert.rejects(call({ timeoutMs: timeoutMs }),
                (err) => err instanceof InternetDataError && err.kind === 'bad_request', `${name}: ${timeoutMs}`);
        }
    }
    assert.equal(stub.paths.length, asked, 'a refused timeout sent a request');
});

// setTimeout runs a delay past 2^31 - 1 ms as 1 ms and prints a
// TimeoutOverflowWarning, which through 2.3.0 is how a Retry-After of 2147484 s
// or more was waited: on the caller's stderr. The backoff alone waits it now.
test('a Retry-After past what setTimeout holds waits the backoff, with no warning', async (t) => {
    const warnings = timeoutWarnings(t);
    const limited = clientFor(
        [{ status: 429, body: { rc: 'RATE_LIMITED' }, headers: { 'retry-after': '2147484' } },
            { body: { databases: [] } }],
        { retries: 1 },
    );

    assert.deepEqual(await limited.client.database.list(), []);
    assert.equal(limited.calls.length, 2);
    assert.deepEqual(warnings, []);
});

// A peer on a local interface arrives with its zone (`fe80::1%eth0`), which is no part of the address:
// through 3.6.1 `lookup` refused each as no address, and a batch sent it to the API, which refuses it.
test('a zoned bogon is answered with no request, under the text passed', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid IP address' } });
    const zoned = ['fe80::1%eth0', '::1%lo', 'fe80::1%12', '::ffff:10.0.0.1%eth0'];
    for (const ip of zoned) {
        const r = await c.client.lookup(ip);
        assert.deepEqual([r.isBogon, r.ip, r.raw.ip], [true, ip, ip]);
    }
    const batch = await c.client.lookupBatch(zoned);
    assert.deepEqual([...batch.keys()], zoned);
    for (const [ip, r] of batch) {
        assert.deepEqual([r.isBogon, r.ip], [true, ip]);
    }
    assert.deepEqual(c.calls, []);
});

test('a zoned public address is sent as passed, and a zoned IPv4 is no address', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid IP address' } });
    const zoned = '2606:4700:4700::1111%eth0';
    await assert.rejects(c.client.lookup(zoned), { kind: 'bad_request', message: 'not a valid IP address' });
    assert.equal(decodeURIComponent(c.calls[0].url.pathname), `/${zoned}`);
    await assert.rejects(c.client.lookup('10.0.0.1%eth0'), { kind: 'bad_request', message: /^not an IP address: / });
    assert.equal(c.calls.length, 1);
});

// Through 3.7.0 each was read as decimal and answered as a private address, where other systems read a
// leading zero as octal or refuse it.
test('an octet with a leading zero is no address', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid IP address' } });
    for (const ip of ['010.0.0.1', '10.0.0.01', '127.0.0.001', '8.8.8.08', '00.0.0.0', '::ffff:010.0.0.1']) {
        assert.equal(isBogon(ip), false, ip);
        await assert.rejects(c.client.lookup(ip), { kind: 'bad_request', message: /^not an IP address: / }, ip);
    }
    assert.deepEqual(c.calls, []);
    for (const ip of ['10.0.0.1', '0.0.0.0', '10.100.200.205', '::ffff:10.0.0.1']) {
        assert.equal(isBogon(ip), true, ip);
    }
});

// A password holding a raw `/`, `?` or `#` ends the host early. Where what comes before is a number or nothing,
// the URL parses, and the key went to a host named as the user is. Nothing tells such an `@` from one a path
// means, so every one past the host is refused, and a literal one is written `%40`.
test('a base URL with an @ past its host is refused, and nothing is sent', () => {
    let sent = 0;
    const fetch = async () => {
        sent++;
        return new Response('{}');
    };
    const refused = [
        ...data.baseUrlLogin.refused,
        'https://alice:123\\456@api.internetdata.io', 'https:alice:123/456@api.internetdata.io',
        'https://alice/456@api.internetdata.io', 'https://alice:1/a@b@api.internetdata.io',
        'https://alice:123/456@proxy', 'https://alice:123/456@localhost:8080', 'https://alice:123/456@[::1]',
        'https://alice.b:123/456@proxy', 'https://alice:12/3/@proxy', 'https://alice:1/2/@localhost/v1',
        'https://alice:123/4\u20285@api.internetdata.io',
        // Paths that read as harmless, each of which a password can end in the same way.
        'http://127.0.0.1:8080/v1/@edge', 'https://proxy.example.test/v1/@edge', 'http://[::1]:8080/a@b',
        'http://localhost:8080/a@b', 'https://proxy.example.test/@v1', 'https://proxy.example.test/v1?u=a@b',
        'https://proxy.example.test/v1#a@b', 'https://proxy.example.test\\@edge',
        // Read as the URL parser reads them: tabs and newlines dropped, leading blanks and extra slashes too.
        ' \thttps://proxy.example.test/\n@edge', 'ht\ttps://proxy.example.test/v1/@edge',
        'http:////\\proxy.example.test/@edge', 'https://a@b@proxy.example.test/@edge',
    ];
    for (const baseUrl of refused) {
        for (const build of [
            () => new InternetData({ baseUrl: baseUrl, apiKey: KEY, fetch: fetch }),
            () => new InternetData({ baseUrl: baseUrl, fetch: fetch }),
            () => createCore({ baseUrl: baseUrl, apiKey: KEY }, () => '8.8.8.8'),
        ]) {
            assert.throws(build, (err) => {
                assert.ok(err instanceof InternetDataError, `${baseUrl}: ${err}`);
                assert.equal(err.kind, 'bad_request', baseUrl);
                assert.doesNotMatch(`${err.message} ${err.cause ?? ''}`,
                    /alice|123|456|internetdata|localhost|proxy|edge|\[::1/, baseUrl);
                return true;
            }, baseUrl);
        }
    }
    // A URL that parses names the fix.
    assert.throws(() => new InternetData({ baseUrl: 'http://127.0.0.1:8080/v1/@edge' }), /write the @ as %40/);
    assert.equal(sent, 0);
    for (const baseUrl of [
        ...data.baseUrlLogin.accepted,
        'http://127.0.0.1:8080/v1/%40edge', 'http://[::1]:8080/a%40b',
    ]) {
        assert.doesNotThrow(() => new InternetData({ baseUrl: baseUrl, apiKey: KEY, fetch: fetch }), baseUrl);
    }
});

// Through 3.6.1 `isBogon(null)` and a batch holding one threw a bare TypeError, as `lookup` did an object
// with no prototype; a batch given one string looked up each of its characters, and one given none
// answered nothing; and `lookupAsn` and `lookupDomain` sent `null` or the path's own placeholder.
test('an address, AS number or domain of the wrong type is refused before any request', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid IP address' } });
    for (const ip of [null, undefined, 5, {}, ['8.8.8.8'], Object.create(null)]) {
        assert.equal(c.client.isBogon(ip), false);
        assert.equal(isBogon(ip), false);
        await assert.rejects(c.client.lookup(ip), { kind: 'bad_request', message: /^not an IP address: / });
    }
    const refused = { kind: 'bad_request', message: 'ips must be an array of address strings' };
    for (const ips of ['8.8.8.8', null, undefined, 5, {}, ['8.8.8.8', 5], [null]]) {
        await assert.rejects(c.client.lookupBatch(ips), refused, String(ips));
    }
    for (const asn of [null, undefined, {}, Object.create(null), [1]]) {
        await assert.rejects(c.client.lookupAsn(asn), { kind: 'bad_request', message: 'asn must be a number' });
    }
    for (const domain of [null, undefined, 5, {}, Object.create(null)]) {
        await assert.rejects(c.client.lookupDomain(domain), { kind: 'bad_request', message: 'domain must be a string' });
    }
    assert.deepEqual(c.calls, []);
    // Any other iterable of strings is taken.
    const batch = await c.client.lookupBatch(new Set(['10.0.0.1']));
    assert.deepEqual([...batch.keys()], ['10.0.0.1']);
});

test('text that is no AS number is refused before any request', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid AS number' } });
    for (const asn of ['..', '.', '', '1/2', '9009/..', 'AS', 'AS 9009', ' 9009', '9009?a', 'example.com', '９００９']) {
        await assert.rejects(c.client.lookupAsn(asn), { kind: 'bad_request', message: 'asn must be a number' }, asn);
    }
    assert.deepEqual(c.calls, []);
    for (const asn of ['9009', 'AS9009', 'as9009']) {
        await assert.rejects(c.client.lookupAsn(asn), { message: 'not a valid AS number' });
    }
    assert.equal(c.calls.length, 3);
});

// The name goes into the path, so `..` asked `/`, `.` and the empty string asked `/domain/`, and a `/` asked
// whatever a server that decodes `%2F` makes of it.
test('text that would ask another path than a domain\'s is refused before any request', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid domain' } });
    const refused = { kind: 'bad_request', message: 'not a domain name: pass the name alone, such as example.com' };
    for (const domain of ['', '.', '..', '/', 'example.com/', 'a/b', '../me', 'https://example.com']) {
        await assert.rejects(c.client.lookupDomain(domain), refused, JSON.stringify(domain));
    }
    assert.deepEqual(c.calls, []);
    // Every other name still reaches the API, which judges it.
    const sent = ['example.com', 'example.com.', '_dmarc.example.com', 'b\u00fccher.de', 'xn--bcher-kva.de', '...'];
    for (const domain of sent) {
        await assert.rejects(c.client.lookupDomain(domain), { message: 'not a valid domain' }, domain);
    }
    assert.deepEqual(c.calls.map((call) => decodeURIComponent(call.url.pathname)), sent.map((d) => `/domain/${d}`));
});

// A lone surrogate has no percent-encoding, so through 3.6.1 `lookupAsn` and `lookupDomain` failed as a
// network error after two retries with nothing sent, and a batch sent one on.
test('an address, AS number or domain holding a lone surrogate is refused before any request', async () => {
    const c = clientFor({ status: 400, body: { error: 'not a valid IP address' } }, { retries: 2 });
    const refused = (name) => ({ kind: 'bad_request', message: `${name} must be well-formed Unicode, with no lone surrogate` });
    for (const lone of [0xd800, 0xdfff]) {
        const bad = String.fromCharCode(lone);
        for (const ip of [`2606:4700:4700::1111%${bad}`, `fe80::1%${bad}`, `8.8.8.8${bad}`]) {
            // Only a zone can hold one in an address, and anything else is no address first.
            const alone = ip.includes('%') ? refused('ip') : { kind: 'bad_request', message: /^not an IP address: / };
            await withoutBackoff(() => assert.rejects(c.client.lookup(ip), alone));
            // In a batch it is that entry's error alone: the others are answered.
            const out = await c.client.lookupBatch(['10.0.0.1', ip]);
            assert.deepEqual([...out.keys()], ['10.0.0.1', ip]);
            assert.equal(out.get('10.0.0.1').isBogon, true);
            const { kind, message } = out.get(ip);
            assert.deepEqual({ kind: kind, message: message }, refused('ip'));
        }
        await withoutBackoff(() => assert.rejects(c.client.lookupAsn(`13335${bad}`), refused('asn')));
        await withoutBackoff(() => assert.rejects(c.client.lookupDomain(`ex${bad}.com`), refused('domain')));
    }
    assert.deepEqual(c.calls, []);
    // A surrogate pair is one character: the API is asked about it.
    const paired = `${String.fromCodePoint(0x1f916)}.com`;
    await assert.rejects(c.client.lookupDomain(paired), { kind: 'bad_request', message: 'not a valid IP address' });
    assert.equal(decodeURIComponent(c.calls[0].url.pathname), `/domain/${paired}`);
});

// A lone surrogate has no percent-encoding, so through 3.6.3 a database ID or a build holding one failed
// as a retried network error with nothing sent.
test('a database ID or build holding a lone surrogate is refused before any request', async () => {
    let calls = 0;
    const client = new InternetData({
        apiKey: KEY, retries: 0,
        fetch: async () => {
            calls++;
            return new Response(JSON.stringify({ rc: 'UNAUTHORIZED' }), { status: 401 });
        },
    });
    const db = client.database;
    const bad = String.fromCharCode(0xd800);
    for (const [name, call] of [
        ['id', () => db.metadata(bad)],
        ['id', () => db.checksums(bad, 'mmdb')],
        ['id', () => db.downloadUrl(bad, 'mmdb')],
        ['id', () => db.download(bad, 'mmdb', 'never-written.mmdb')],
        ['id', () => db.downloadBytes(bad, 'mmdb')],
        ['build', () => db.downloadUrl('bogon_ip_v1', 'mmdb', { build: bad })],
    ]) {
        await assert.rejects(call, { kind: 'bad_request', message: `${name} must be well-formed Unicode, with no lone surrogate` });
    }
    assert.equal(calls, 0);
});

// Through 3.6.3 an empty Location came back as the link, and none at all was a bad_request sent once.
test('a redirect with no Location, or an empty one, is a retried server_error', async () => {
    for (const headers of [{}, { location: '' }]) {
        let calls = 0;
        const client = new InternetData({
            apiKey: KEY, retries: 2,
            fetch: async () => {
                calls++;
                return new Response(null, { status: 302, headers: headers });
            },
        });
        await withoutBackoff(() => assert.rejects(client.database.downloadUrl('bogon_ip_v1', 'mmdb'), (err) => {
            assert.ok(err instanceof InternetDataError);
            assert.deepEqual([err.kind, err.status, err.retryable], ['server_error', 302, true]);
            return true;
        }));
        assert.equal(calls, 3, JSON.stringify(headers));
    }
});

// Through 3.9.1 each of these came back as the link, naming no host a transfer could start at.
test('a redirect to anything but a whole http or https URL is a retried server_error without the link', async () => {
    const signed = 'X-Amz-Signature=5f1d';
    for (const location of [
        `/dl/x?${signed}`, `//s3.invalid/x?${signed}`, `x?${signed}`, `https:s3.invalid/x?${signed}`,
        `ftp://s3.invalid/x?${signed}`, `http:///x?${signed}`, `http://[bad/x?${signed}`,
        `http://s3.invalid:99999/x?${signed}`,
    ]) {
        let calls = 0;
        const client = new InternetData({
            apiKey: KEY, retries: 2,
            fetch: async () => {
                calls++;
                return new Response(null, { status: 302, headers: { location: location } });
            },
        });
        await withoutBackoff(() => assert.rejects(client.database.downloadUrl('bogon_ip_v1', 'mmdb'), (err) => {
            assert.ok(err instanceof InternetDataError);
            assert.deepEqual([err.kind, err.status, err.retryable], ['server_error', 302, true], location);
            assert.equal(inspect(err, { depth: 10, showHidden: true }).includes(signed), false, location);
            return true;
        }));
        assert.equal(calls, 3, location);
    }
});

test('a whole download link is handed back as it came', async () => {
    for (const location of ['https://s3.invalid/f?sig=1', 'HTTP://127.0.0.1:9000/f', 'https://[::1]:9000/f']) {
        const client = new InternetData({
            apiKey: KEY, fetch: async () => new Response(null, { status: 302, headers: { location: location } }),
        });
        assert.equal(await client.database.downloadUrl('bogon_ip_v1', 'mmdb'), location);
    }
});

function timeoutWarnings(t) {
    const seen = [];
    const listener = (warning) => {
        if (warning.name === 'TimeoutOverflowWarning') {
            seen.push(warning.message);
        }
    };
    process.on('warning', listener);
    t.after(() => process.off('warning', listener));
    return seen;
}

// Each a user or password in a base URL, as the URL parser reads it or as whoever wrote it meant it.
const LOGINS = [
    'http://user:s3cret@127.0.0.1:1', 'https://s3cret@api.example.com', 'http://:s3cret@127.0.0.1:1',
    'http:user:s3cret@127.0.0.1:1', 'http:\\\\user:s3cret@127.0.0.1:1', ' HTTP://user:s3cret@127.0.0.1:1',
    'http://user:s3\ncret@127.0.0.1:1', 'http://user:s3cret@127.0.0.1:99999', '//user:s3cret@127.0.0.1:1/',
    // A password with a `/`, `?` or `#` left unescaped ends the host early, and the URL does not parse.
    'https://user:s3/cret@api.example.com', 'http://user:s3?cret@127.0.0.1:1', 'http://user:s3#cret@127.0.0.1:1',
];

// Node.js's `Request` takes no URL with a login, nor does a browser's, so through 3.8.1 every call of such a
// client failed as a `network` error, and `authorizationUrl` wrote the password into the link it hands a
// visitor's browser. Deno's takes one and sends it as basic auth, so there the client keeps it.
test('a base URL with a login is refused where it cannot be sent, and never reaches a link', async () => {
    for (const baseUrl of LOGINS) {
        let sends = true;
        try {
            new Request(baseUrl);
        } catch {
            sends = false;
        }
        if (sends) {
            const url = new InternetData({ baseUrl: baseUrl }).oauth.authorizationUrl('c', 'http://127.0.0.1/cb', 'x');
            assert.ok(!/s3|cret|@/.test(url.split('?')[0]), `${baseUrl}: ${url}`);
            continue;
        }
        for (const build of [() => new InternetData({ baseUrl: baseUrl }), () => createCore({ baseUrl: baseUrl }, () => '8.8.8.8')]) {
            assert.throws(build, (err) => {
                assert.ok(err instanceof InternetDataError, `${baseUrl}: ${err}`);
                assert.deepEqual([err.kind, err.message],
                    ['bad_request', 'baseUrl must not hold a user or password, which fetch cannot send']);
                return true;
            }, baseUrl);
        }
    }
    // An empty login names nobody, and a relative URL has no host for an `@` to be past: neither changes.
    for (const baseUrl of ['http://127.0.0.1:1/a%40b', 'http://@127.0.0.1:1', '/relative@b']) {
        const url = new InternetData({ baseUrl: baseUrl }).oauth.authorizationUrl('c', 'http://127.0.0.1/cb', 'x');
        assert.ok(url.startsWith(`${baseUrl}/oauth/authorize?`), `${baseUrl}: ${url}`);
    }
});
