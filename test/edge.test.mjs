// Next.js 15 builds middleware for its Edge runtime unless told otherwise, and
// webpack there refuses any `node:` import, a dynamic one included, even on a
// path the middleware never takes. Through 2.9.1 the client imported five.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { InternetData } from '../dist/index.js';

const dist = new URL('../dist/', import.meta.url).pathname;

test('no built module imports a Node.js builtin', () => {
    const modules = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.js'));
    assert.ok(modules.length > 10, `found only ${modules.length} modules in dist`);
    for (const file of modules) {
        const source = readFileSync(join(dist, file), 'utf8');
        const specifiers = source.match(/(?:from|import\s*\(|require\s*\()\s*['"][a-z_:/]+['"]/g) ?? [];
        const builtins = specifiers.filter(
            (spec) => /['"](node:|(fs|stream|crypto|path|os|http|https|url)['"/])/.test(spec),
        );
        assert.deepEqual(builtins, [], `${file} imports a Node.js builtin`);
    }
});

// Deno's `new Request()` takes a `client` of its own and refuses any other. Through 3.6.2 the generated client passed
// every call's options there whole, itself among them as `client`, so under Deno no call was ever sent.
test('no request is built with a client, which Deno reads as its own', async () => {
    class DenoRequest extends Request {
        constructor(input, init) {
            if (init?.client !== undefined) {
                throw new TypeError("Failed to construct 'Request': member client is not of type Deno.HttpClient.");
            }
            super(input, init);
        }
    }
    let sent = 0;
    const id = new InternetData({
        apiKey: 'k', retries: 0,
        fetch: async () => {
            sent += 1;
            return new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } });
        },
    });
    const calls = {
        lookup: () => id.lookup('8.8.8.8'),
        myIp: () => id.myIp(),
        lookupAsn: () => id.lookupAsn(15169),
        lookupDomain: () => id.lookupDomain('example.com'),
        lookupBatch: () => id.lookupBatch(['8.8.8.8', '1.1.1.1']),
        myEntitlement: () => id.myEntitlement(),
        'database.list': () => id.database.list(),
        'database.metadata': () => id.database.metadata('tor_ip_v1'),
        'database.checksums': () => id.database.checksums('tor_ip_v1', 'mmdb'),
        'database.downloads': () => id.database.downloads(),
        'database.downloadUrl': () => id.database.downloadUrl('tor_ip_v1', 'mmdb'),
        'oauth.metadata': () => id.oauth.metadata(),
        'oauth.deviceAuthorization': () => id.oauth.deviceAuthorization('app'),
        'oauth.exchangeRefreshToken': () => id.oauth.exchangeRefreshToken('app', 'token'),
        'oauth.register': () => id.oauth.register(['http://localhost/callback']),
        'oauth.revoke': () => id.oauth.revoke('app', 'token'),
    };
    const NodeRequest = globalThis.Request;
    globalThis.Request = DenoRequest;
    try {
        for (const [name, call] of Object.entries(calls)) {
            const before = sent;
            await call().catch(() => {});
            assert.equal(sent, before + 1, `${name} was never sent`);
        }
    } finally {
        globalThis.Request = NodeRequest;
    }
});
