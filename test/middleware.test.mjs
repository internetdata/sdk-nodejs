// The framework-agnostic middleware core, against the shared corpus plus the
// Node-specific parts of it (the deadline, fail-open, the selectors).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { mock, test } from 'node:test';

import { InternetData, InternetDataError } from '../dist/index.js';
import {
    bindSelectors, createCore, matchesCondition, missingMembers, warnUnknownOptions,
} from '../dist/middleware/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

// Served answers from the lookup corpus: the free plan's basics, and a paid plan's.
const FREE = data.lookup.find((c) => c.name === 'free-answer').body;
const PAID = data.lookup.find((c) => c.name === 'paid-full-shape').body;
const PUBLIC_IP = PAID.ip;

// The corpus speaks the wire's names so every language can read it. Only the
// top-level members are renamed here, exactly as a response is: the objects
// under them keep their wire keys in this SDK too, so a path such as
// `location.city` renames its first segment alone.
const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const idiomPath = (path) => path.replace(/^[^.]+/, camel);

function toIdiom(condition) {
    if (Array.isArray(condition)) {
        return condition.map(toIdiom);
    }
    return Object.fromEntries(Object.entries(condition).map(([k, v]) => [camel(k), v]));
}

function clientServing(body, options = {}) {
    return new InternetData({
        cache: false,
        ...options,
        fetch: async () => new Response(JSON.stringify(body), {
            status: 200, headers: { 'content-type': 'application/json' },
        }),
    });
}

async function resultFor(c) {
    if (c.bogon !== undefined) {
        return new InternetData().lookup(c.bogon);
    }
    return clientServing(c.body).lookup(c.body.ip);
}

for (const c of data.middleware.conditions) {
    test(`condition: ${c.name}`, async () => {
        const result = await resultFor(c);
        const condition = toIdiom(c.condition);
        assert.equal(matchesCondition(condition, result), c.expect.blocked, c.why);
        assert.deepEqual(
            missingMembers(condition, result).sort(),
            c.expect.missing.map(idiomPath).sort(),
            c.why,
        );
    });
}

// `is_bot` is a paid plan's: a condition on it blocks a bot's address and lets any other through, and on
// the basics, which lack it, it is a plan gap.
test('an isBot condition blocks a bot and passes anything else', async () => {
    const bot = data.lookup.find((c) => c.name === 'paid-bot').body;
    const cases = [[bot, true, []], [PAID, false, []], [FREE, false, ['isBot']]];
    for (const [body, blocked, missing] of cases) {
        const result = await clientServing(body).lookup(body.ip);
        assert.equal(matchesCondition({ isBot: true }, result), blocked, body.ip);
        assert.deepEqual(missingMembers({ isBot: true }, result), missing, body.ip);
    }
    const bogon = await new InternetData().lookup('10.0.0.1');
    assert.equal(matchesCondition({ isBot: true }, bogon), false);
    assert.deepEqual(missingMembers({ isBot: true }, bogon), []);
});

// `is_ispproxy` is a paid plan's, as `is_bot` is: a condition on it, or on a member of `ispproxy`, blocks an ISP
// proxy's address and lets any other through, and on the basics, which lack both, it is a plan gap.
test('an isIspproxy condition blocks an ISP proxy and passes anything else', async () => {
    const isp = data.lookup.find((c) => c.name === 'paid-every-detail').body;
    assert.equal(isp.is_ispproxy, true);
    const cases = [[isp, true, []], [PAID, false, []], [FREE, false, ['isIspproxy']]];
    for (const [body, blocked, missing] of cases) {
        const result = await clientServing(body).lookup(body.ip);
        assert.equal(matchesCondition({ isIspproxy: true }, result), blocked, body.ip);
        assert.deepEqual(missingMembers({ isIspproxy: true }, result), missing, body.ip);
    }
    const served = await clientServing(isp).lookup(isp.ip);
    assert.equal(matchesCondition({ ispproxy: { confidence: 'medium' } }, served), true);
    assert.equal(matchesCondition({ ispproxy: { confidence: ['high', 'medium'] } }, served), true);
    assert.equal(matchesCondition({ ispproxy: { confidence: 'low' } }, served), false);
    const lacking = await clientServing(FREE).lookup(FREE.ip);
    assert.deepEqual(missingMembers({ ispproxy: { confidence: 'high' } }, lacking), ['ispproxy']);
    const bogon = await new InternetData().lookup('10.0.0.1');
    assert.equal(matchesCondition({ isIspproxy: true }, bogon), false);
    assert.deepEqual(missingMembers({ isIspproxy: true }, bogon), []);

    const warnings = [];
    const core = createCore({
        client: clientServing(FREE), blockCondition: { isIspproxy: true }, onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    assert.equal((await core.evaluate(req())).blocked, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /isIspproxy/);
    const blocking = createCore({ client: clientServing(isp), blockCondition: { isIspproxy: true } }, defaultIpSelector);
    assert.equal((await blocking.evaluate(req({}, isp.ip))).blocked, true);
});

// `is_place` and `place` are a paid plan's: a condition on either blocks a place's address and lets any other
// through, and on the basics, which lack both, it is a plan gap. A point the answer holds as null never matches a
// bound and is not a gap, while one the plan leaves out is.
test('an isPlace and a place condition block a place and pass anything else', async () => {
    const place = data.lookup.find((c) => c.name === 'paid-every-detail').body;
    assert.equal(place.is_place, true);
    const cases = [[place, true, []], [PAID, false, []], [FREE, false, ['isPlace']]];
    for (const [body, blocked, missing] of cases) {
        const result = await clientServing(body).lookup(body.ip);
        assert.equal(matchesCondition({ isPlace: true }, result), blocked, body.ip);
        assert.deepEqual(missingMembers({ isPlace: true }, result), missing, body.ip);
    }
    const served = await clientServing(place).lookup(place.ip);
    assert.equal(matchesCondition({ place: { category: 'airport' } }, served), true);
    assert.equal(matchesCondition({ place: { category: ['hotel', 'airport'] } }, served), true);
    assert.equal(matchesCondition({ place: { category: 'hotel' } }, served), false);
    assert.equal(matchesCondition({ isPlace: true, place: { iata: place.place.iata } }, served), true);
    assert.equal(matchesCondition({ place: { latitude: { gte: 50, lt: 52 } } }, served), true);
    assert.equal(matchesCondition({ place: { latitude: { gt: 52 } } }, served), false);
    assert.deepEqual(missingMembers({ place: { category: 'airport' } }, served), []);
    const lacking = await clientServing(FREE).lookup(FREE.ip);
    assert.deepEqual(missingMembers({ place: { category: 'airport' } }, lacking), ['place']);
    const unplaced = { ...place, place: { ...place.place, latitude: null, longitude: null } };
    const unknown = await clientServing(unplaced).lookup(unplaced.ip);
    assert.equal(matchesCondition({ place: { latitude: { gte: -90 } } }, unknown), false);
    assert.deepEqual(missingMembers({ place: { latitude: { gte: -90 } } }, unknown), []);
    assert.equal(matchesCondition({ place: { category: 'airport' } }, unknown), true);
    const { latitude: _latitude, longitude: _longitude, ...rest } = place.place;
    const pointless = await clientServing({ ...place, place: rest }).lookup(place.ip);
    assert.deepEqual(missingMembers({ place: { latitude: { gte: -90 } } }, pointless), ['place.latitude']);
    const bogon = await new InternetData().lookup('10.0.0.1');
    assert.equal(matchesCondition({ isPlace: true }, bogon), false);
    assert.deepEqual(missingMembers({ isPlace: true }, bogon), []);

    const blocking = createCore({
        client: clientServing(place), blockCondition: { place: { category: 'airport' } },
    }, defaultIpSelector);
    assert.equal((await blocking.evaluate(req({}, place.ip))).blocked, true);
    const passing = createCore({
        client: clientServing(PAID), blockCondition: { place: { category: 'airport' } },
    }, defaultIpSelector);
    assert.equal((await passing.evaluate(req())).blocked, false);
});

// `company` and `abuse` are absent when the answer lacks them: a term on either is reported by the object's
// name, whatever it names inside, and never matches, an empty value included. A member of either that the
// answer carries is judged as before.
test('a term inside a company or an abuse the answer lacks is reported as the object and never matches', async () => {
    const lacking = await clientServing(FREE).lookup(FREE.ip);
    assert.equal('company' in lacking, false);
    assert.equal('abuse' in lacking, false);
    for (const [condition, missing] of [
        [{ company: { name: 'M247' } }, ['company']],
        [{ company: { name: '' } }, ['company']],
        [{ company: { type: 'hosting' } }, ['company']],
        [{ abuse: { email: '' } }, ['abuse']],
        [{ abuse: { phone: '1' } }, ['abuse']],
        [[{ company: { domain: 'm247.ro' } }, { abuse: { email: 'abuse@m247.ro' } }], ['abuse', 'company']],
    ]) {
        assert.equal(matchesCondition(condition, lacking), false, JSON.stringify(condition));
        assert.deepEqual(missingMembers(condition, lacking).sort(), missing, JSON.stringify(condition));
    }
    const warnings = [];
    const core = createCore({
        client: clientServing(FREE), blockCondition: { company: { name: '' } }, onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    assert.equal((await core.evaluate(req())).blocked, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /names company, which your plan does not include/);
    const throwing = createCore({
        client: clientServing(FREE), blockCondition: { abuse: { email: '' } }, onMissingField: 'throw',
    }, defaultIpSelector);
    await assert.rejects(() => throwing.evaluate(req()), /names abuse/);

    const sent = await clientServing(PAID).lookup(PAID.ip);
    assert.equal(matchesCondition({ company: { name: PAID.company.name } }, sent), true);
    assert.deepEqual(missingMembers({ company: { name: PAID.company.name } }, sent), []);
    assert.equal(matchesCondition({ company: { name: 'someone else' } }, sent), false);
    assert.equal(matchesCondition({ abuse: { email: PAID.abuse.email } }, sent), true);
});

for (const c of data.middleware.invalidConditions) {
    test(`invalid condition refused: ${c.name}`, () => {
        assert.throws(
            () => createCore({ blockCondition: toIdiom(c.condition) }, () => '1.1.1.1'),
            /constrains nothing/,
            c.why,
        );
    });
}

// A request shaped like the least a framework can offer, so the core is
// exercised without one.
function req(headers = {}, ip = PUBLIC_IP) {
    return { headers: headers, ip: ip };
}

const view = (r) => ({
    header: (name) => r.headers[name.toLowerCase()],
    frameworkIp: () => r.ip,
});
const { defaultIpSelector, xffIpSelector, headerIpSelector, userAgentSelector } = bindSelectors(view);

test('enriches without blocking when no condition is configured', async () => {
    const core = createCore({ client: clientServing(FREE) }, defaultIpSelector);
    const out = await core.evaluate(req());
    assert.equal(out.blocked, false);
    assert.equal(out.result.location.country, 'AT');
    assert.equal(out.result.asn.asn, 9009);
    assert.equal(out.ip, PUBLIC_IP);
});

test('a country condition blocks without a key, and another country passes', async () => {
    const blocking = createCore(
        { client: clientServing(FREE), blockCondition: { location: { country: ['DE', 'AT'] } } },
        defaultIpSelector,
    );
    assert.equal((await blocking.evaluate(req())).blocked, true);

    const passing = createCore(
        { client: clientServing(FREE), blockCondition: { location: { country: 'DE' } } },
        defaultIpSelector,
    );
    assert.equal((await passing.evaluate(req())).blocked, false);
});

test('skip claims the request and costs no lookup', async () => {
    let calls = 0;
    const client = new InternetData({
        fetch: async () => {
            calls++;
            return new Response('{}', { status: 200 });
        },
    });
    const core = createCore({ client: client, skip: () => true }, defaultIpSelector);
    assert.equal(await core.evaluate(req()), undefined);
    assert.equal(calls, 0);
});

// From plain JavaScript `skip` can be `async`: its promise was compared with `true`, so it never skipped, and
// one that rejected was an unhandled rejection, which ends a Node.js process.
test('an async skip is awaited and obeyed', async () => {
    for (const [answer, skipped] of [[true, true], [false, false], ['yes', false], [undefined, false]]) {
        const stub = recording(PAID);
        const core = createCore({ client: stub.client, skip: async () => answer }, defaultIpSelector);
        const out = await core.evaluate(req());
        assert.equal(out === undefined, skipped, `skip resolving ${answer}`);
        assert.equal(stub.asked.length, skipped ? 0 : 1, `skip resolving ${answer}`);
    }
});

test('an async skip that rejects fails the call, as one that throws does', async () => {
    const failure = new Error('session store down');
    for (const [how, skip] of [
        ['throws', () => {
            throw failure;
        }],
        ['rejects', async () => {
            throw failure;
        }],
    ]) {
        const stub = recording(PAID);
        const core = createCore({ client: stub.client, skip: skip }, defaultIpSelector);
        await assert.rejects(core.evaluate(req()), (err) => err === failure, how);
        assert.deepEqual(stub.asked, [], how);
    }
});

// The types say each selector answers a string, but an `async` one from plain JavaScript answers a promise:
// through 3.10.1 the address one threw on every request, and a rejection of either ended the process.
test('an async ipSelector and userAgent selector are awaited', async () => {
    const stub = recording(PAID);
    const core = createCore({ client: stub.client, allowBots: true, onWarn: () => {} },
        async () => ` ${PUBLIC_IP} `, async () => 'Googlebot');
    const out = await core.evaluate(req());
    assert.deepEqual([out.ip, out.error, stub.asked.length], [PUBLIC_IP, undefined, 1]);
});

test('an async selector that rejects fails the call, always with an Error', async (t) => {
    const unhandled = [];
    const listen = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', listen);
    t.after(() => process.off('unhandledRejection', listen));
    const failure = new Error('session store down');
    for (const reason of [failure, undefined, 'route']) {
        const rejects = async () => {
            throw reason;
        };
        for (const [ip, agent] of [[rejects, () => 'Googlebot'], [() => PUBLIC_IP, rejects]]) {
            const stub = recording(PAID);
            const core = createCore({ client: stub.client, allowBots: true, onWarn: () => {} }, ip, agent);
            await assert.rejects(core.evaluate(req()), (err) => (
                reason === failure ? err === failure : err instanceof Error && err.cause === reason
            ));
            assert.equal(stub.asked.length, 0);
        }
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
});

test('unless a hook answers a promise, the request is read in the caller\'s own turn', async () => {
    for (const skip of [undefined, () => false]) {
        let read = false;
        const core = createCore({ client: recording(PAID).client, skip: skip }, () => {
            read = true;
            return PUBLIC_IP;
        });
        const pending = core.evaluate(req());
        assert.equal(read, true, String(skip));
        await pending;
    }
});

test('fails open on a lookup error, and closed only when asked', async () => {
    const failing = new InternetData({
        retries: 0,
        fetch: async () => new Response(JSON.stringify({ error: 'boom' }), { status: 500 }),
    });
    const open = createCore({ client: failing, blockCondition: { isVpn: true } }, defaultIpSelector);
    const a = await open.evaluate(req());
    assert.equal(a.blocked, false);
    assert.equal(a.error.kind, 'server_error');
    assert.equal(a.result, undefined);

    const closed = createCore(
        { client: failing, blockCondition: { isVpn: true }, failClosed: true }, defaultIpSelector,
    );
    assert.equal((await closed.evaluate(req())).blocked, true);
});

test('a rate limit still fails open', async () => {
    const limited = new InternetData({
        retries: 0,
        fetch: async () => new Response(JSON.stringify({ error: 'rate limit exceeded' }),
            { status: 429, headers: { 'retry-after': '30' } }),
    });
    const core = createCore(
        { client: limited, blockCondition: { location: { country: 'AT' } } }, defaultIpSelector,
    );
    const out = await core.evaluate(req());
    assert.equal(out.error.kind, 'rate_limited');
    assert.equal(out.blocked, false);
});

test('the deadline bounds the request even when the transport ignores it', async () => {
    const hung = new InternetData({
        retries: 0,
        cache: false,
        fetch: () => new Promise(() => {}),
    });
    const core = createCore({ client: hung, timeoutMs: 120 }, defaultIpSelector);
    const started = Date.now();
    const out = await core.evaluate(req());
    const took = Date.now() - started;
    assert.equal(out.error.kind, 'network');
    assert.match(out.error.message, /timed out after 120ms/);
    assert.equal(out.blocked, false);
    assert.ok(took < 2000, `took ${took}ms, so the budget did not hold`);
});

test('a bogon client address warns once and never reaches the network', async () => {
    let calls = 0;
    const client = new InternetData({
        fetch: async () => {
            calls++;
            return new Response('{}', { status: 200 });
        },
    });
    const warnings = [];
    const core = createCore(
        { client: client, onWarn: (m) => warnings.push(m) }, defaultIpSelector,
    );
    await core.evaluate(req({}, '10.0.0.7'));
    await core.evaluate(req({}, '10.0.0.7'));
    assert.equal(calls, 0);
    assert.equal(warnings.length, 1, 'a per-request warning is an outage of its own');
    assert.match(warnings[0], /not a public address/);
});

// A header a visitor writes can name a different private address on every request: through 3.6.1 each
// was a warning of its own, logged and remembered for as long as the process ran.
test('a non-public client address warns once, whatever the address', async () => {
    const { ips, warnings: expected, why } = data.middleware.bogonWarning;
    let calls = 0;
    const client = new InternetData({
        cache: false,
        fetch: async () => {
            calls++;
            return new Response(JSON.stringify(FREE), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const warnings = [];
    const core = createCore(
        { client: client, blockCondition: { isHosting: true }, onWarn: (m) => warnings.push(m) },
        headerIpSelector('x-real-ip'),
    );
    for (const ip of ips) {
        await core.evaluate(req({ 'x-real-ip': ip }));
    }
    assert.equal(warnings.length, expected, why);
    assert.ok(warnings[0].includes(`resolved the client address as ${ips[0]}, which is not a public address`));
    assert.equal(calls, 0);

    await core.evaluate(req({ 'x-real-ip': '45.83.91.2' }));
    await core.evaluate(req({ 'x-real-ip': '45.83.91.3' }));
    assert.equal(calls, 2);
    assert.equal(warnings.length, expected + 1);
    assert.match(warnings[expected], /blockCondition names isHosting/);
});

// Counted at the Set the once-only record is kept in: one entry for 20,000 addresses.
test('20,000 private addresses leave one warning and one entry in the record', async () => {
    const warnings = [];
    const core = createCore(
        { client: new InternetData({ cache: false }), onWarn: (m) => warnings.push(m) },
        headerIpSelector('x-real-ip'),
    );
    const add = Set.prototype.add;
    let added = 0;
    Set.prototype.add = function (value) {
        added++;
        return add.call(this, value);
    };
    try {
        for (let i = 0; i < 20_000; i++) {
            await core.evaluate(req({ 'x-real-ip': `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}` }));
        }
    } finally {
        Set.prototype.add = add;
    }
    assert.deepEqual([warnings.length, added], [1, 1]);
});

// The text after a zone's % is whatever the visitor wrote, escape codes included.
test('the warning names a zoned address without its zone', async () => {
    const { zoned, why } = data.middleware.bogonWarning;
    const warnings = [];
    const core = createCore(
        { client: new InternetData(), onWarn: (m) => warnings.push(m) }, headerIpSelector('x-real-ip'),
    );
    const lookup = await core.evaluate(req({ 'x-real-ip': zoned.ip }));
    assert.deepEqual([lookup.ip, lookup.result?.isBogon], [zoned.ip, true], 'the request keeps the text');
    assert.equal(warnings.length, 1, why);
    assert.ok(warnings[0].includes(`resolved the client address as ${zoned.names}, which is not a public address`), warnings[0]);
    assert.ok(!warnings[0].includes('forged') && !warnings[0].includes('\u001b'), warnings[0]);
});

// A rule assembled from optional settings can leave an entry with nothing in it, which was silently dropped.
test('a list entry that names nothing is refused when the middleware is built, by its position', () => {
    const build = (blockCondition) => createCore({ blockCondition: blockCondition, onWarn: () => {} }, () => '1.1.1.1');
    const empties = [{}, { isTor: false }, { isTor: null }, { location: { country: null } }, false, null, undefined];
    for (const empty of empties) {
        const label = String(JSON.stringify(empty));
        assert.throws(() => build([{ isVpn: true }, empty]), /blockCondition\[1\] constrains nothing/, label);
        assert.throws(() => build([empty, { isVpn: true }]), /blockCondition\[0\] constrains nothing/, label);
    }
    // Neither has an entry to name.
    for (const condition of [[], {}, null]) {
        assert.throws(() => build(condition), /blockCondition constrains nothing/, JSON.stringify(condition));
    }
    // A list on a member is any-of, where an unset choice is only ignored.
    build({ web: [{ port: 443 }, { port: null }] });
});

test('matchesCondition alone drops a list entry that names nothing', () => {
    const answer = { isVpn: false, isTor: false, web: [{ port: 8080 }] };
    for (const empty of [{}, { port: null }, { port: false }]) {
        assert.equal(matchesCondition({ web: [{ port: 443 }, empty] }, answer), false, JSON.stringify(empty));
        assert.equal(matchesCondition({ web: [{ port: 8080 }, empty] }, answer), true, JSON.stringify(empty));
    }
    for (const empty of [{}, { isTor: false }, { isTor: null }]) {
        assert.equal(matchesCondition([{ isVpn: true }, empty], answer), false, JSON.stringify(empty));
        assert.equal(matchesCondition([{ isVpn: true }, empty], { ...answer, isVpn: true }), true);
    }
});

test('text that only looks like an address is a failed lookup, not a private address', async () => {
    for (const ip of [':'.repeat(45), '10.\t0.0.1', '010.0.0.1', `10.0.0.${'0'.repeat(8192)}1`]) {
        const warnings = [];
        const core = createCore(
            { client: new InternetData(), onWarn: (m) => warnings.push(m) }, headerIpSelector('x-real-ip'),
        );
        const lookup = await core.evaluate(req({ 'x-real-ip': ip }));
        assert.deepEqual([lookup.result, lookup.error?.kind, warnings], [undefined, 'bad_request', []], ip.slice(0, 50));
    }
});

// The pattern that reads a dotted tail cost time quadratic in the text's length: through 3.6.1 a 15,000
// digit header held every other request for most of a second.
test('a client address of thousands of characters is judged at once', async () => {
    const core = createCore(
        { client: new InternetData({ cache: false, fetch: async () => new Response('{}', { status: 400 }) }), onWarn: () => {} },
        headerIpSelector('x-real-ip'),
    );
    const started = Date.now();
    for (const ip of [`:${'1'.repeat(30_000)}`, `fe80::1%${'1'.repeat(30_000)}`]) {
        await core.evaluate(req({ 'x-real-ip': ip }));
    }
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

// A server listening on :: reports an IPv4 visitor as ::ffff:a.b.c.d, which
// read whole is a bogon: every IPv4 visitor would pass unlooked-up, with a
// warning blaming a proxy that was not there.
test('an IPv4-mapped visitor is looked up and blocked as the IPv4 address it carries', async () => {
    const paths = [];
    const client = new InternetData({
        cache: false,
        fetch: async (input) => {
            paths.push(new URL(typeof input === 'string' ? input : input.url).pathname);
            return new Response(JSON.stringify(PAID), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const warnings = [];
    const core = createCore(
        { client: client, blockCondition: { isVpn: true }, onWarn: (m) => warnings.push(m) },
        defaultIpSelector,
    );
    const out = await core.evaluate(req({}, `::ffff:${PUBLIC_IP}`));
    assert.equal(out.blocked, true);
    assert.equal(out.result.ip, PUBLIC_IP);
    assert.deepEqual(paths, [`/${PUBLIC_IP}`]);
    assert.deepEqual(warnings, []);
});

// A client that records the address and the agent of each request it sends.
function recording(body) {
    const asked = [];
    const agents = [];
    const client = new InternetData({
        cache: false,
        fetch: async (input) => {
            const url = new URL(typeof input === 'string' ? input : input.url);
            asked.push(decodeURIComponent(url.pathname.slice(1)));
            agents.push(url.searchParams.get('user_agent'));
            return new Response(JSON.stringify(body), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    return { client: client, asked: asked, agents: agents };
}

// Some proxies write a visitor's address with its port. Read as it stood that is no address, so its lookup
// failed as a bad_request that nothing logs, and a request the condition should have refused went through.
const PORTS = data.middleware.forwardedPort;

for (const c of PORTS.cases) {
    test(`an address a proxy wrote with its port: ${c.name}`, async () => {
        for (const [how, ipSelector, request] of [
            ['headerIpSelector', headerIpSelector('x-real-ip'), req({ 'x-real-ip': c.address })],
            ['xffIpSelector', xffIpSelector(), req({ 'x-forwarded-for': c.address })],
            ['the framework\'s accessor', undefined, req({}, c.address)],
            ['a selector of the caller\'s own', (r) => r.own, { ...req(), own: c.address }],
        ]) {
            const stub = recording({ ...PAID, is_vpn: true });
            const core = createCore(
                { client: stub.client, blockCondition: toIdiom(PORTS.condition), ipSelector: ipSelector },
                defaultIpSelector,
            );
            const out = await core.evaluate(request);
            assert.equal(out.blocked, PORTS.expect.blocked, how);
            assert.equal(stub.asked.length, PORTS.expect.requests, how);
            assert.deepEqual(stub.asked, [c.asked], how);
            assert.equal(out.ip, c.asked, how);
        }
    });
}

test('a private address written with its port is judged as that address', async () => {
    const stub = recording({ ...PAID, is_vpn: true });
    const warnings = [];
    const core = createCore(
        { client: stub.client, blockCondition: toIdiom(PORTS.condition), onWarn: (m) => warnings.push(m) },
        headerIpSelector('x-real-ip'),
    );
    const out = await core.evaluate(req({ 'x-real-ip': PORTS.private.address }));
    assert.equal(stub.asked.length, PORTS.private.requests);
    assert.equal(warnings.length, PORTS.private.warnings);
    assert.ok(warnings[0].includes(`as ${PORTS.private.names}, which is not a public address`), warnings[0]);
    assert.equal(out.ip, PORTS.private.names);
    assert.equal(out.result.isBogon, true);
    // A zone stays with its address, and only the brackets and the port go.
    assert.equal((await core.evaluate(req({ 'x-real-ip': '[fe80::1%eth0]:443' }))).ip, 'fe80::1%eth0');
});

test('text that is no address and port is read as it stands', async () => {
    const stub = recording(PAID);
    const core = createCore({ client: stub.client }, defaultIpSelector);
    for (const text of [
        '45.83.91.1:', '45.83.91.1:123456', '45.83.91.1:44a', '45.83.91.1:\uff14\uff14\uff13', '45.83.91.1:443:443',
        '45.83.91:443', '[45.83.91.1]:443', '[2001:4860:4860::8888]:', '[2001:4860:4860::8888]443',
        '[2001:4860:4860::8888]:123456', '2001:4860:4860::8888]:443', '[[2001:4860:4860::8888]]:443',
        '[example.com]:443', 'example.com:443', '[]:443', `[2001:4860:4860::8888%${'z'.repeat(200)}]:443`,
    ]) {
        const out = await core.evaluate(req({}, text));
        assert.equal(out.ip, text);
        assert.equal(out.error?.kind, 'bad_request', text);
    }
    assert.deepEqual(stub.asked, []);
    // Only a middleware reads a port: the client's own calls take an address alone.
    await assert.rejects(stub.client.lookup('45.83.91.1:51234'), { kind: 'bad_request' });
    assert.equal(stub.client.isBogon('10.0.0.5:443'), false);
});

test('a visitor writing megabytes costs no more than reading them', async () => {
    const stub = recording(PAID);
    const core = createCore({ client: stub.client }, defaultIpSelector);
    const started = Date.now();
    for (const text of ['['.repeat(4e6), `[${':'.repeat(4e6)}]:443`, `1.1.1.1:${'1'.repeat(4e6)}`, '1.'.repeat(4e6)]) {
        assert.equal((await core.evaluate(req({}, text))).error.kind, 'bad_request');
    }
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

// Under allowBots an address is remembered with its crawler agents. With a port read as part of it, each
// connection of one visitor would be another address.
test('one address written with another port each time has one bound on its crawler agents', async () => {
    const stub = recording({ ...PAID, bot: {} });
    const core = createCore(
        { client: stub.client, allowBots: true, onMissingField: 'ignore' },
        headerIpSelector('x-real-ip'), userAgentSelector,
    );
    const agents = [1, 2, 3, 4, 5].map((i) => `examplebot/${i}`);
    for (const [i, agent] of agents.entries()) {
        await core.evaluate(req({ 'x-real-ip': `45.83.91.1:${51000 + i}`, 'user-agent': agent }));
    }
    assert.deepEqual(stub.agents, [...agents.slice(0, 4), null]);
});

test('a missing member is warned about once, or thrown on request', async () => {
    const free = clientServing(FREE);
    const warnings = [];
    const warned = createCore({
        client: free, blockCondition: { isHosting: true }, onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    assert.equal((await warned.evaluate(req())).blocked, false);
    await warned.evaluate(req({}, '146.70.116.131'));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /isHosting/);

    const strict = createCore({
        client: free, blockCondition: { isHosting: true }, onMissingField: 'throw',
    }, defaultIpSelector);
    await assert.rejects(() => strict.evaluate(req()), /does not include/);

    const quiet = createCore({
        client: free, blockCondition: { isHosting: true }, onMissingField: 'ignore',
        onWarn: () => assert.fail('ignore must not warn'),
    }, defaultIpSelector);
    assert.equal((await quiet.evaluate(req())).blocked, false);
});

// location is in the basics and its city is not, so a city condition on
// the basics can never fire: it is reported by its path, not passed over because
// location itself was served.
test('a paid member inside an object every plan gets is warned about by its path', async () => {
    const warnings = [];
    const core = createCore({
        client: clientServing(FREE),
        blockCondition: { location: { city: 'Vienna' } },
        onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    assert.equal((await core.evaluate(req())).blocked, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /location\.city/);
});

test('selectors read what they say they read', () => {
    const r = req({ 'x-forwarded-for': '203.0.113.9, 70.41.3.18, 150.172.238.178' }, '10.0.0.1');
    assert.equal(defaultIpSelector(r), '10.0.0.1');
    assert.equal(xffIpSelector()(r), '203.0.113.9');
    assert.equal(xffIpSelector({ depth: 1 })(r), '150.172.238.178');
    assert.equal(xffIpSelector({ depth: 2 })(r), '70.41.3.18');
    assert.equal(headerIpSelector('CF-Connecting-IP')(r), '10.0.0.1');

    const cf = req({ 'cf-connecting-ip': '198.51.100.4' }, '10.0.0.1');
    assert.equal(headerIpSelector('CF-Connecting-IP')(cf), '198.51.100.4');
    assert.equal(xffIpSelector()(req({}, '10.0.0.1')), '10.0.0.1');
});

test('an unresolvable address warns and does not block', async () => {
    const warnings = [];
    const core = createCore(
        { apiKey: 'test-key', blockCondition: { isVpn: true }, onWarn: (m) => warnings.push(m) },
        () => undefined,
    );
    const out = await core.evaluate(req());
    assert.equal(out.blocked, false);
    assert.equal(out.error.kind, 'bad_request');
    assert.match(warnings[0], /could not resolve a client address/);
});

// The client refuses what is not an address before sending it, so a header that
// carried something else is a failed lookup like any other: let through.
test('a selector answering something that is not an address fails open', async () => {
    let calls = 0;
    const client = new InternetData({
        fetch: async () => {
            calls++;
            return new Response('{}', { status: 200 });
        },
    });
    const core = createCore(
        { client: client, blockCondition: { isVpn: true } }, () => 'example.com',
    );
    const out = await core.evaluate(req());
    assert.equal(out.blocked, false);
    assert.equal(out.error.kind, 'bad_request');
    assert.equal(calls, 0);
});

test('an injected client is used rather than a second one built', async () => {
    let calls = 0;
    const shared = new InternetData({
        fetch: async (input) => {
            calls++;
            const ip = decodeURIComponent(new URL(typeof input === 'string' ? input : input.url)
                .pathname.slice(1));
            return new Response(JSON.stringify({ ...PAID, ip: ip }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const core = createCore({ client: shared }, defaultIpSelector);
    await core.evaluate(req());
    await core.evaluate(req());
    assert.equal(calls, 1, 'the second request should have hit the shared cache');
    assert.equal((await shared.lookup(PUBLIC_IP)).isVpn, true);
    assert.equal(calls, 1);
});

test('a timeout is an InternetDataError, not a raw AbortError', async () => {
    const hung = new InternetData({ retries: 0, fetch: () => new Promise(() => {}) });
    await assert.rejects(
        () => hung.lookup(PUBLIC_IP, { timeoutMs: 80 }),
        (err) => err instanceof InternetDataError && err.kind === 'network' && err.retryable,
    );
});

// A capped lookup is a failed one: nothing attached, open unless failClosed, and one error-level log naming
// quota_exceeded a minute however many requests fail open.
test('a capped answer fails open with nothing attached, refuses under failClosed, and logs once a minute', async (t) => {
    const c = data.middleware.capped;
    t.after(() => mock.timers.reset());
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const logs = [];
    const open = createCore({
        client: clientServing(c.body), blockCondition: { isVpn: true }, onError: (m) => logs.push(m),
    }, defaultIpSelector);

    for (let i = 0; i < 25; i++) {
        const out = await open.evaluate(req());
        assert.equal(out.blocked, false);
        assert.equal(out.result, undefined);
        assert.equal(out.error.kind, 'quota_exceeded');
        assert.equal(out.error.result.capReached, true);
    }
    assert.equal(logs.length, 1, 'one log however many requests fail open');
    assert.match(logs[0], /quota_exceeded/);

    mock.timers.tick(c.expect.log.atMostPerSeconds * 1000 - 1);
    await open.evaluate(req());
    assert.equal(logs.length, 1);
    mock.timers.tick(1);
    await open.evaluate(req());
    await open.evaluate(req());
    assert.equal(logs.length, 2, 'a second log once the minute is out');

    const closed = createCore({
        client: clientServing(c.body), blockCondition: { isVpn: true }, failClosed: true, onError: () => {},
    }, defaultIpSelector);
    const refused = await closed.evaluate(req());
    assert.equal(refused.blocked, true);
    assert.equal(refused.result, undefined);
});

test('a capped answer logs at error level by default, once per middleware', async (t) => {
    const c = data.middleware.capped;
    const logged = t.mock.method(console, 'error', () => {});
    const warned = t.mock.method(console, 'warn', () => {});
    const one = createCore({ client: clientServing(c.body) }, defaultIpSelector);
    const other = createCore({ client: clientServing(c.body) }, defaultIpSelector);

    await one.evaluate(req());
    await one.evaluate(req());
    await other.evaluate(req());

    assert.equal(logged.mock.callCount(), 2, 'each middleware logs for itself');
    assert.match(String(logged.mock.calls[0].arguments[0]), /quota_exceeded/);
    assert.equal(warned.mock.callCount(), 0);
});

function clientAnswering(respond) {
    return new InternetData({
        retries: 0, cache: false,
        fetch: async () => {
            const [status, headers, body] = respond();
            return new Response(JSON.stringify(body), {
                status: status, headers: { 'content-type': 'application/json', ...headers },
            });
        },
    });
}

// A spent quota is a 429 with no Retry-After and no answer (the corpus's quotaSpent), the capped lookup's
// twin: nothing attached, open unless failClosed, and one error-level log naming quota_exceeded a minute
// per middleware, the capped one's limit shared.
test('a spent quota fails open, refuses under failClosed, and logs once a minute', async (t) => {
    const q = data.middleware.quotaSpent;
    t.after(() => mock.timers.reset());
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const client = clientAnswering(() => [q.status, q.headers, q.body]);
    const logs = [];
    const open = createCore({
        client: client, blockCondition: toIdiom(q.condition), onError: (m) => logs.push(m),
    }, defaultIpSelector);

    for (let i = 0; i < 25; i++) {
        const out = await open.evaluate(req());
        assert.equal(out.blocked, !q.expect.failOpen.passes);
        assert.equal(out.result, undefined, 'nothing is attached as an answer');
        assert.equal(out.error.kind, 'quota_exceeded');
        assert.equal(out.error.status, 429);
    }
    assert.equal(logs.length, 1, 'one log however many requests fail open');
    assert.match(logs[0], new RegExp(q.expect.log.names));

    mock.timers.tick(q.expect.log.atMostPerSeconds * 1000 - 1);
    await open.evaluate(req());
    assert.equal(logs.length, 1);
    mock.timers.tick(1);
    await open.evaluate(req());
    await open.evaluate(req());
    assert.equal(logs.length, 2, 'a second log once the minute is out');

    const closedLogs = [];
    const closed = createCore({
        client: client, blockCondition: toIdiom(q.condition), failClosed: true,
        onError: (m) => closedLogs.push(m),
    }, defaultIpSelector);
    const refused = await closed.evaluate(req());
    assert.equal(refused.blocked, !q.expect.failClosed.passes);
    assert.equal(refused.result, undefined);
    assert.equal(closedLogs.length, 1);
    assert.match(closedLogs[0], /refused/);
});

test('a spent quota and a capped answer share the one log a minute, in either order', async (t) => {
    const q = data.middleware.quotaSpent;
    const capped = data.middleware.capped;
    t.after(() => mock.timers.reset());
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const modes = {
        spent: () => [q.status, q.headers, q.body],
        capped: () => [200, {}, capped.body],
    };
    let mode = 'spent';
    const client = clientAnswering(() => modes[mode]());

    for (const order of [['spent', 'capped'], ['capped', 'spent']]) {
        const logs = [];
        const core = createCore({ client: client, onError: (m) => logs.push(m) }, defaultIpSelector);
        for (const next of order) {
            mode = next;
            const out = await core.evaluate(req());
            assert.equal(out.error.kind, 'quota_exceeded', order.join(' then '));
            assert.equal(out.blocked, false, order.join(' then '));
            assert.equal(logs.length, 1, `${order.join(' then ')}: after ${next}: ${logs.join('; ')}`);
        }
        mock.timers.tick(60_000);
    }
});

test('a spent quota logs at error level by default, once per middleware', async (t) => {
    const q = data.middleware.quotaSpent;
    const logged = t.mock.method(console, 'error', () => {});
    const warned = t.mock.method(console, 'warn', () => {});
    const client = clientAnswering(() => [q.status, q.headers, q.body]);
    const one = createCore({ client: client }, defaultIpSelector);
    const other = createCore({ client: client }, defaultIpSelector);

    await one.evaluate(req());
    await one.evaluate(req());
    await other.evaluate(req());

    assert.equal(logged.mock.callCount(), 2, 'each middleware logs for itself');
    assert.match(String(logged.mock.calls[0].arguments[0]), /quota_exceeded/);
    assert.equal(warned.mock.callCount(), 0);
});

test('no other failure uses up the spent quota\'s minute', async () => {
    const q = data.middleware.quotaSpent;
    const modes = {
        serverError: () => [500, {}, { error: 'boom' }],
        rateLimited: () => [429, { 'retry-after': '30' }, { error: 'too many requests' }],
        unauthorized: () => [401, {}, { error: 'bad key' }],
        spent: () => [q.status, q.headers, q.body],
    };
    let mode = 'serverError';
    const logs = [];
    const core = createCore({
        client: clientAnswering(() => modes[mode]()), onError: (m) => logs.push(m), onWarn: () => {},
    }, defaultIpSelector);

    for (const other of ['serverError', 'rateLimited', 'unauthorized']) {
        mode = other;
        const out = await core.evaluate(req());
        assert.notEqual(out.error.kind, 'quota_exceeded', other);
        assert.equal(out.blocked, false, other);
    }
    assert.equal(logs.length, 1, logs.join('; '));
    assert.match(logs[0], /unauthorized/);

    mode = 'spent';
    await core.evaluate(req());
    assert.equal(logs.length, 2, 'the first spent quota still logs at once');
    assert.match(logs[1], /quota_exceeded/);

    const hung = new InternetData({ retries: 0, cache: false, fetch: () => new Promise(() => {}) });
    const timeouts = [];
    const slow = createCore({
        client: hung, timeoutMs: 50, onError: (m) => timeouts.push(m),
    }, defaultIpSelector);
    assert.equal((await slow.evaluate(req())).error.kind, 'network');
    assert.deepEqual(timeouts, []);
});

// Each failed lookup the corpus lists, end to end: let through unless failClosed, and said at the level it
// names at most once a minute per middleware, with nothing of the answer or the request in the line.
for (const c of data.middleware.failedLookups.cases) {
    test(`a failed lookup is said as its sort asks: ${c.name}`, async (t) => {
        const f = data.middleware.failedLookups;
        t.after(() => mock.timers.reset());
        mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
        for (const failClosed of [false, true]) {
            const said = { error: [], warn: [] };
            const core = createCore({
                client: clientAnswering(() => [c.status, c.headers, c.body]), blockCondition: toIdiom(f.condition),
                failClosed: failClosed, onError: (m) => said.error.push(m), onWarn: (m) => said.warn.push(m),
            }, defaultIpSelector);
            const passes = (failClosed ? f.expect.failClosed : f.expect.failOpen).passes;
            const run = async () => {
                const out = await core.evaluate(req());
                assert.equal(out.blocked, !passes);
                assert.equal(out.result, undefined);
            };
            for (let i = 0; i < 5; i++) {
                await run();
            }
            if (c.log === null) {
                assert.deepEqual(said, { error: [], warn: [] }, f.why);
                continue;
            }
            const other = c.log.level === 'error' ? 'warn' : 'error';
            assert.deepEqual([said[c.log.level].length, said[other].length], [1, 0], f.why);
            const [line] = said[c.log.level];
            assert.ok(line.startsWith('[internetdata] '), line);
            assert.ok(line.includes(`a lookup raised ${c.log.names}`), line);
            assert.ok(line.includes(failClosed ? 'refused' : 'let through'), line);
            for (const text of [c.body.error, c.body.rc, PUBLIC_IP]) {
                assert.ok(text === undefined || !line.includes(text), line);
            }
            mock.timers.tick(c.log.atMostPerSeconds * 1000 - 1);
            await run();
            assert.equal(said[c.log.level].length, 1);
            mock.timers.tick(1);
            await run();
            await run();
            assert.equal(said[c.log.level].length, 2, 'a second line once the minute is out');
            mock.timers.tick(c.log.atMostPerSeconds * 1000);
        }
    });
}

// The API answers no address with a 404, so one is a base URL that names no lookup API: said on the refused
// key's clock, without the URL or the answer's words. Any other bad_request stays silent.
test('a 404 says to check the base URL, naming neither it nor the answer, and no other 4xx says anything', async (t) => {
    const status = { code: 404 };
    const server = createServer((request, res) => {
        res.writeHead(status.code, { 'content-type': 'application/json' }).end('{"error":"nothing-of-this"}');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => {
        server.close();
        server.closeAllConnections();
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}/wrong-prefix`;
    const errors = [];
    const warnings = [];
    const options = { apiKey: 'k', baseUrl: baseUrl, onError: (m) => errors.push(m), onWarn: (m) => warnings.push(m) };
    const core = createCore(options, defaultIpSelector);
    for (const code of [400, 405, 422]) {
        status.code = code;
        assert.equal((await core.evaluate(req())).error.kind, 'bad_request');
    }
    assert.deepEqual([errors, warnings], [[], []]);
    status.code = 404;
    await core.evaluate(req());
    await core.evaluate(req());
    assert.deepEqual([errors.length, warnings.length], [1, 0], errors.join('; '));
    assert.match(errors[0], /a lookup raised bad_request with status 404/);
    assert.match(errors[0], /base URL/);
    assert.ok(!/127\.0\.0\.1|wrong-prefix|nothing-of-this/.test(errors[0]) && !errors[0].includes(PUBLIC_IP), errors[0]);
});

// A visitor writes the zone, and a gateway that decodes `%2F` may answer the path it makes with a 404.
test('a 404 for a zoned address says nothing', async () => {
    const errors = [];
    const core = createCore({
        client: clientAnswering(() => [404, {}, { error: 'not found' }]),
        onError: (m) => errors.push(m),
        onWarn: (m) => errors.push(m),
    }, defaultIpSelector);

    const zoned = await core.evaluate(req({}, '2606:4700:4700::1111%x/y'));
    assert.deepEqual([zoned.error.status, zoned.blocked, errors], [404, false, []]);

    await core.evaluate(req({}, '2606:4700:4700::1111'));
    assert.equal(errors.length, 1, errors.join('; '));
    assert.match(errors[0], /a lookup raised bad_request with status 404/);
});

test('the quota, a refused key and a passing failure each have a minute of their own', async () => {
    const q = data.middleware.quotaSpent;
    const answers = [
        [q.status, q.headers, q.body],
        [401, {}, { error: 'unknown API key' }],
        [403, {}, { error: 'this API key may not look up addresses' }],
        [503, {}, { rc: 'UNAVAILABLE' }],
        [429, { 'retry-after': '2' }, { rc: 'RATE_LIMITED' }],
    ];
    let next = 0;
    const errors = [];
    const warnings = [];
    const core = createCore({
        client: clientAnswering(() => answers[next]), onError: (m) => errors.push(m), onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    for (; next < answers.length; next++) {
        await core.evaluate(req());
    }
    assert.equal(errors.length, 2, errors.join('; '));
    assert.equal(warnings.length, 1, warnings.join('; '));
});

// The line is written while the request is being let through, so a sink that throws must not fail it.
test('a log function that throws leaves a failed lookup failing open', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const broken = () => {
        throw new TypeError('no logger');
    };
    const q = data.middleware.quotaSpent;
    for (const answer of [[503, {}, { rc: 'UNAVAILABLE' }], [401, {}, { error: 'bad key' }], [q.status, q.headers, q.body]]) {
        const core = createCore({
            client: clientAnswering(() => answer), onWarn: broken, onError: broken,
        }, defaultIpSelector);
        const out = await core.evaluate(req());
        assert.equal(out.blocked, false, String(answer[0]));
    }
    assert.equal(printed.mock.callCount(), 3);
});

// These are written when the middleware is built or while a request is being let through.
test('a warning function that throws stops neither the build nor a request', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const broken = () => {
        throw new TypeError('no logger');
    };
    assert.doesNotThrow(() => createCore({ onWarn: broken }, defaultIpSelector), 'no API key');
    const core = createCore({
        client: clientServing(FREE), blockCondition: { isHosting: true }, onWarn: broken,
    }, defaultIpSelector);
    // A plan gap, a private address and no address.
    for (const ip of [PUBLIC_IP, '10.0.0.1', '']) {
        assert.equal((await core.evaluate(req({}, ip))).blocked, false, ip);
    }
    assert.equal(printed.mock.callCount(), 4);
    assert.match(printed.mock.calls[0].arguments[0], /^\[internetdata\] no API key is set/);
});

// Through 3.9.1 an `async` log function that rejected was an unhandled rejection, which ends a Node.js process.
test('an async log function that rejects ends nothing, and its lines go to console.error', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const unhandled = [];
    const listen = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', listen);
    t.after(() => process.off('unhandledRejection', listen));
    const broken = async () => {
        throw new TypeError('the log store is down');
    };

    warnUnknownOptions({ blockConditon: true, onWarn: broken });
    createCore({ onWarn: broken }, defaultIpSelector);
    const q = data.middleware.quotaSpent;
    for (const answer of [[503, {}, { rc: 'UNAVAILABLE' }], [401, {}, { error: 'bad key' }], [q.status, q.headers, q.body]]) {
        const core = createCore({
            client: clientAnswering(() => answer), onWarn: broken, onError: broken,
        }, defaultIpSelector);
        assert.equal((await core.evaluate(req())).blocked, false, String(answer[0]));
    }
    await new Promise((r) => setImmediate(r));

    assert.deepEqual(unhandled, []);
    // The unknown option, the missing key, and a line for each failed lookup.
    assert.equal(printed.mock.callCount(), 5);
    assert.match(printed.mock.calls[0].arguments[0], /unknown option "blockConditon"/);
    assert.equal(printed.mock.calls[0].arguments[1].message, 'the log store is down');
});

test('a lookup past the deadline is told as a warning', async () => {
    const warnings = [];
    const hung = new InternetData({ retries: 0, cache: false, fetch: () => new Promise(() => {}) });
    const core = createCore({ client: hung, timeoutMs: 40, onWarn: (m) => warnings.push(m) }, defaultIpSelector);
    await core.evaluate(req());
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /a lookup raised network, so this request was let through/);
});

test('a middleware with no API key says so once, when it is built', (t) => {
    const { keys, warnings: expected, names } = data.middleware.noKey;
    for (const apiKey of [...keys, undefined]) {
        const warnings = [];
        createCore({ apiKey: apiKey, onWarn: (m) => warnings.push(m) }, defaultIpSelector);
        assert.equal(warnings.length, expected, JSON.stringify(apiKey));
        assert.ok(warnings[0].includes(names), warnings[0]);
    }
    for (const options of [{ apiKey: 'test-key' }, { client: new InternetData() }]) {
        const warnings = [];
        createCore({ ...options, onWarn: (m) => warnings.push(m) }, defaultIpSelector);
        assert.deepEqual(warnings, []);
    }
    const warned = t.mock.method(console, 'warn', () => {});
    createCore({}, defaultIpSelector);
    assert.equal(warned.mock.callCount(), 1);
});

// The agent travels in the lookup's URL, so a long one made that URL too long, the lookup failed and the
// request passed. The stub refuses a URL past 8 KiB, as a server does.
function agentStub(seen, ip) {
    return new InternetData({
        retries: 0,
        fetch: async (input) => {
            const url = new URL(typeof input === 'string' ? input : input.url);
            seen.push(url.searchParams.get('user_agent'));
            if (url.href.length > 8192) {
                return new Response('', { status: 414 });
            }
            return new Response(JSON.stringify({ ...PAID, ip: ip, is_vpn: true }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
}

test('a long agent is cut to the bytes the API reads, between two characters', async () => {
    const c = data.middleware.longAgent;
    for (const agent of c.agents) {
        const header = agent.prefix + agent.repeat.repeat(agent.times);
        const seen = [];
        const core = createCore({
            client: agentStub(seen, c.ip), blockCondition: toIdiom(c.condition), allowBots: true, onWarn: () => {},
        }, defaultIpSelector, userAgentSelector);
        const out = await core.evaluate(req({ 'user-agent': header }, c.ip));
        assert.equal(out.blocked, c.expect.blocked, c.why);
        assert.equal(seen.length, c.expect.requests, c.why);
        assert.equal(Buffer.byteLength(seen[0]), agent.sentBytes, c.why);
        assert.ok(header.startsWith(seen[0]));
    }
});

test('the cut comes before the crawler check, the record and the lookup', async () => {
    const seen = [];
    const core = createCore({
        client: agentStub(seen, PUBLIC_IP), allowBots: true, onWarn: () => {},
    }, defaultIpSelector, userAgentSelector);
    // Past the cut, no term: the header names no crawler.
    await core.evaluate(req({ 'user-agent': `${'x'.repeat(1024)}Googlebot` }));
    assert.deepEqual(seen, [null]);
    // Six agents that differ only past the cut are one agent to the record and the cache.
    for (let i = 0; i < 6; i++) {
        await core.evaluate(req({ 'user-agent': `Googlebot ${'x'.repeat(1100)}${i}` }));
    }
    assert.equal(seen.length, 2);
    assert.equal(seen[1].length, 1024);
});

test('a timeout or retry count no lookup can run is refused at construction', async () => {
    for (const [option, value] of [
        ['timeoutMs', 0], ['timeoutMs', -1], ['timeoutMs', NaN], ['timeoutMs', Infinity], ['timeoutMs', 2 ** 31],
        ['timeoutMs', '2500'], ['retries', -1], ['retries', 1.5], ['retries', NaN], ['retries', '2'],
    ]) {
        assert.throws(
            () => createCore({ apiKey: 'test-key', blockCondition: { isVpn: true }, [option]: value }, () => PUBLIC_IP),
            (err) => err instanceof InternetDataError && err.kind === 'bad_request',
            `${option} ${String(value)}`,
        );
    }
    // Unset as `??` reads it, and the bounds the client takes.
    const client = clientServing({ ...PAID, is_vpn: true });
    for (const options of [{ timeoutMs: null, retries: null }, { timeoutMs: 2 ** 31 - 1, retries: Infinity }, {}]) {
        const core = createCore({ client: client, blockCondition: { isVpn: true }, ...options }, () => PUBLIC_IP);
        assert.equal((await core.evaluate(req())).blocked, true, JSON.stringify(options));
    }
});

test('a skip or an ipSelector that is no function is refused at construction', async () => {
    for (const [option, value] of [['skip', true], ['skip', '/health'], ['ipSelector', 'x-real-ip'], ['ipSelector', {}]]) {
        assert.throws(
            () => createCore({ apiKey: 'test-key', [option]: value }, defaultIpSelector),
            new RegExp(`${option} must be a function`),
            `${option} ${JSON.stringify(value)}`,
        );
    }
    const core = createCore({ client: clientServing(FREE), skip: null, ipSelector: null }, defaultIpSelector);
    assert.equal((await core.evaluate(req())).blocked, false);
});
