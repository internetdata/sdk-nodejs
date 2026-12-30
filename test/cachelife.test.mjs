// A capped answer, the basics of a key past its quota, ends once the quota resets or the plan changes, so it
// is cached for a minute at most rather than for the client's TTL. Each hit raises again.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { InternetData, InternetDataError } from '../dist/index.js';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

// A served answer for any address: the free plan's basics, as the corpus spells it.
const FREE = data.lookup.find((c) => c.name === 'free-answer').body;

// `.3` carries the member the API dropped on 2026-11-29: it caps nothing, and is no member of the answer.
const FLAGS = {
    '45.83.91.1': {},
    '45.83.91.2': { cap_reached: false },
    '45.83.91.3': { trial_expired: true },
    '45.83.91.4': { cap_reached: true },
};

// Answers a lookup and a batch with each address's flags, counting requests.
function api() {
    const state = { requests: 0 };
    const answer = (ip) => ({ ...FREE, ip: ip, ...FLAGS[ip] });
    const fetch = async (input) => {
        state.requests += 1;
        const path = new URL(input.url).pathname;
        if (path === '/batch') {
            const ips = JSON.parse(await input.text()).ips;
            return Response.json({ results: Object.fromEntries(ips.map((ip) => [ip, answer(ip)])), errors: {} });
        }
        return Response.json(answer(decodeURIComponent(path.slice(1))));
    };
    return { fetch: fetch, state: state };
}

const CASES = [
    ['45.83.91.1', HOUR, HOUR],
    ['45.83.91.2', HOUR, HOUR],
    ['45.83.91.3', HOUR, HOUR],
    ['45.83.91.4', HOUR, MINUTE],
    ['45.83.91.3', 5000, 5000],
    ['45.83.91.4', 5000, 5000],
    ['45.83.91.1', 5000, 5000],
];

const isCapped = (err) => err instanceof InternetDataError && err.kind === 'quota_exceeded' && err.status === 200;

for (const how of ['lookup', 'lookupBatch']) {
    test(`${how}: each answer is cached as long as its flags allow`, async () => {
        for (const [ip, ttlMs, want] of CASES) {
            const client = new InternetData({ fetch: api().fetch, cache: { ttlMs: ttlMs } });

            if (how === 'lookup') {
                await (ip === '45.83.91.4' ? assert.rejects(client.lookup(ip), isCapped) : client.lookup(ip));
            } else {
                await client.lookupBatch([ip, '45.83.91.1']);
            }

            const left = client.cache.getRemainingTTL(ip);
            assert.ok(left <= want && left > want - 1000, `${ip} under ${ttlMs} ms held ${left} ms`);
        }
    });
}

test('a capped answer is still cached, and each hit raises again', async () => {
    const server = api();
    const client = new InternetData({ fetch: server.fetch });

    await assert.rejects(client.lookup('45.83.91.4'), isCapped);
    for (let i = 0; i < 3; i++) {
        await assert.rejects(client.lookup('45.83.91.4'), (err) => isCapped(err) && err.result.capReached === true);
    }

    assert.equal(server.state.requests, 1);
});

test('a trial_expired member caps nothing: the answer returns, and is no member of it', async () => {
    const server = api();
    const client = new InternetData({ fetch: server.fetch });

    const answer = await client.lookup('45.83.91.3');

    assert.equal('trialExpired' in answer, false);
    assert.equal(answer.raw.trial_expired, true);
    assert.equal(answer.capReached, undefined);
});

// A Cloudflare Worker drops a timer whose request ends before it fires, so nothing that waits on one happens.
test('an answer expires where no timer ever fires', async (t) => {
    let now = 1_000_000;
    t.mock.method(performance, 'now', () => now);
    // By assignment: Deno's test runner cannot mock it.
    const wait = globalThis.setTimeout;
    t.after(() => {
        globalThis.setTimeout = wait;
    });
    globalThis.setTimeout = () => ({ unref: () => {} });
    const server = api();
    const client = new InternetData({ fetch: server.fetch, cache: { ttlMs: 5000 } });

    await client.lookup('45.83.91.1');
    // A hit reads the clock.
    await client.lookup('45.83.91.1');
    assert.equal(server.state.requests, 1);
    await new Promise((r) => wait(r, 5));
    now += 5001;
    await client.lookup('45.83.91.1');

    assert.equal(server.state.requests, 2);
});

// lru-cache reads a zero or NaN TTL as none, so a reduced answer would stay for good,
// and a zero size as no bound.
test('a cache TTL or size that is not a whole number from 1 is refused where it is set', () => {
    const refused = [
        ['ttlMs', 0], ['ttlMs', NaN], ['ttlMs', -1], ['ttlMs', 1.5], ['ttlMs', Infinity], ['ttlMs', '1000'],
        ['max', 0], ['max', NaN], ['max', -1], ['max', 1.5], ['max', Infinity], ['max', '10'],
    ];
    for (const [name, value] of refused) {
        assert.throws(() => new InternetData({ fetch: api().fetch, cache: { [name]: value } }), (err) => {
            assert.ok(err instanceof InternetDataError, `${name} ${String(value)}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${name} ${String(value)}`);
            assert.match(err.message, new RegExp(`cache\\.${name}`), `${name} ${String(value)}`);
            return true;
        });
    }
    for (const cache of [{ ttlMs: null, max: null }, { ttlMs: 1, max: 1 }, false]) {
        assert.doesNotThrow(() => new InternetData({ fetch: api().fetch, cache: cache }));
    }
});

// The cache is allocated for its size when it is built: through 3.6.1 a max of 2^32 threw a bare
// RangeError, one of 100 million ran the process out of memory, and a full one past 2^23 could not evict.
test('a cache size past 2^24 is refused where it is set, and no more than 2^23 are held', () => {
    for (const max of [2 ** 24 + 1, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
        assert.throws(() => new InternetData({ fetch: api().fetch, cache: { max: max } }), (err) => {
            assert.ok(err instanceof InternetDataError, `max ${max}: wrong error type`);
            assert.deepEqual([err.kind, err.message], ['bad_request', 'cache.max must be at most 16777216']);
            return true;
        });
    }
    assert.equal(new InternetData({ fetch: api().fetch, cache: { max: 2 ** 24 } }).cache.max, 2 ** 23);
});

test('a null cache TTL or size reads as the default', async () => {
    const client = new InternetData({ fetch: api().fetch, cache: { ttlMs: null, max: null } });

    await client.lookup('45.83.91.1');

    assert.equal(client.cache.max, 10_000);
    const left = client.cache.getRemainingTTL('45.83.91.1');
    assert.ok(left <= HOUR && left > HOUR - 1000, `held ${left} ms`);
});

// The cache, a request several callers await and a batch's two spellings of an address each hold one answer.
test('each caller gets an answer of its own', async () => {
    const PAID = data.lookup.find((c) => c.name === 'paid-every-detail').body;
    const ip = PAID.ip;
    const served = (capped) => async (input) => {
        const body = capped ? { ...PAID, cap_reached: true } : PAID;
        if (new URL(input.url).pathname !== '/batch') {
            return Response.json(body);
        }
        const ips = JSON.parse(await input.text()).ips;
        return Response.json({ results: Object.fromEntries(ips.map((asked) => [asked, body])), errors: {} });
    };
    const spoil = (answer) => {
        answer.isTor = 'spoiled';
        answer.location.city = 'spoiled';
        answer.raw.location.country = 'spoiled';
        answer.vpn.provider = 'spoiled';
        answer.web.push('spoiled');
    };
    for (const capped of [false, true]) {
        for (const cache of [undefined, false]) {
            const client = new InternetData({ fetch: served(capped), cache: cache });
            const one = () => client.lookup(ip).catch((err) => err.result);
            const batch = async (ips = [ip]) => [...(await client.lookupBatch(ips)).values()]
                .map((entry) => (entry instanceof InternetDataError ? entry.result : entry));
            const fresh = structuredClone(await one());
            // In flight together, then from the cache, alone and in a batch.
            for (const round of [
                () => Promise.all([one(), one(), batch().then(([a]) => a)]),
                async () => [await one(), (await batch())[0], (await batch())[0]],
                async () => batch([ip, `::ffff:${ip}`]),
            ]) {
                const answers = await round();
                assert.equal(new Set(answers).size, answers.length, `capped ${capped}, cache ${cache}`);
                assert.equal(answers[0].location, answers[0].raw.location);
                answers.forEach((answer, i) => {
                    assert.deepEqual(answer, fresh, `answer ${i}, capped ${capped}, cache ${cache}`);
                    spoil(answer);
                });
                assert.deepEqual(await one(), fresh, `after, capped ${capped}, cache ${cache}`);
            }
        }
    }
});
