// A numeric bound no answer can be compared with is refused when the middleware is built: through
// 3.6.0 a NaN, text, null, list or object limit, or a bound with no limit at all, built and then
// matched every answer holding that member, so a condition meant for heavy abusers blocked everyone.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { InternetData } from '../dist/index.js';
import { createCore } from '../dist/middleware/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
const PAID = data.lookup.find((c) => c.name === 'paid-full-shape').body;
const PUBLIC_IP = '8.8.8.8';

const build = (condition) => createCore({ blockCondition: condition }, () => PUBLIC_IP);

const buildServing = (condition) => createCore({
    blockCondition: condition,
    client: new InternetData({
        cache: false,
        fetch: async () => new Response(JSON.stringify({ ...PAID, ip: PUBLIC_IP }), {
            status: 200, headers: { 'content-type': 'application/json' },
        }),
    }),
}, () => PUBLIC_IP);

test('a bound whose limit is no number is refused at construction', () => {
    for (const limit of [NaN, 'abc', '5', null, [1], {}, true]) {
        for (const name of ['gte', 'gt', 'lte', 'lt']) {
            assert.throws(
                () => build({ resproxy: { hits: { [name]: limit } } }),
                /resproxy\.hits\.\w+ must be a number/,
                `${name}: ${String(limit)}`,
            );
        }
    }
});

test('a bound with a bad limit is refused inside a list of conditions, and beside a good limit', () => {
    assert.throws(() => build([{ isTor: true }, { resproxy: { hits: { gte: NaN } } }]), /must be a number/);
    assert.throws(() => build({ resproxy: { hits: { gte: 5, lt: 'x' } } }), /resproxy\.hits\.lt must be a number/);
    assert.throws(() => build({ resproxy: { hits: [3, { gte: NaN }] } }), /must be a number/);
});

test('a bound with no limit at all is refused, as a condition that constrains nothing is', () => {
    for (const bound of [{ gte: undefined }, { gte: undefined, lt: undefined }]) {
        assert.throws(() => build({ resproxy: { hits: bound } }), /no limit/);
    }
});

test('a bound with a number for each limit it names is still built', () => {
    for (const bound of [
        { gte: 5 }, { gt: 0, lte: 10 }, { gte: 5, lt: undefined }, { lt: Infinity }, { gte: -1 },
    ]) {
        assert.doesNotThrow(() => build({ resproxy: { hits: bound } }), JSON.stringify(bound));
    }
    assert.doesNotThrow(() => build({ isVpn: true, resproxy: { hits: [3, { gte: 7 }] } }));
});

test('a NaN limit on the served asn is refused, where it used to block every answer carrying one', async () => {
    const served = await buildServing({ asn: { asn: { gte: 1 } } }).evaluate({});
    assert.equal(served?.blocked, true, 'a good bound still blocks an answer inside it');
    for (const name of ['gte', 'gt', 'lte', 'lt']) {
        assert.throws(
            () => buildServing({ asn: { asn: { [name]: NaN } } }),
            /asn\.asn\.\w+ must be a number, got NaN/,
            name,
        );
    }
});
