// The download path, exercised against a real HTTP origin rather than a fetch
// stub: the whole point of these methods is what fetch does with a 302 and with
// a body too large to hold, and a stub answers neither question.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { inspect } from 'node:util';
import { after, test } from 'node:test';

import { InternetData, InternetDataError } from '../dist/index.js';

const SMALL = Buffer.from('asn,name\n64496,Example\n');
const MIB = Buffer.alloc(1024 * 1024, 0x61);

// Serves the API's 302 and the object storage it points at, on one origin, and
// records every request so a test can assert what did NOT happen.
//
// `storageRefusals` is how many storage requests are answered 503 before the file is served,
// or 429 with `storageRetryAfter` where one is set.
function origin({
    blobBytes = SMALL.length, storageStatus = 200, dieAfterBytes = null, storageRefusals = 0,
    storageRetryAfter = null,
} = {}) {
    const seen = [];
    const server = createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        seen.push({
            path: url.pathname,
            query: Object.fromEntries(url.searchParams),
            headers: req.headers,
        });
        if (url.pathname === '/api/v2/database/download') {
            res.writeHead(302, { location: `http://127.0.0.1:${server.address().port}/blob` });
            res.end();
            return;
        }
        if (url.pathname !== '/blob') {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ rc: 'UNKNOWN_DATASET' }));
            return;
        }
        if (blobRequests({ seen: seen }) <= storageRefusals) {
            res.writeHead(storageRetryAfter === null ? 503 : 429,
                storageRetryAfter === null ? {} : { 'retry-after': storageRetryAfter });
            res.end();
            return;
        }
        if (storageStatus !== 200) {
            res.writeHead(storageStatus, { 'content-type': 'application/xml' });
            res.end('<Error><Code>AccessDenied</Code></Error>');
            return;
        }
        res.writeHead(200, {
            'content-length': String(blobBytes),
            'content-type': 'application/octet-stream',
        });
        if (dieAfterBytes !== null) {
            // Promises `blobBytes` and delivers fewer, then drops the socket:
            // the transfer fails with a destination already part written.
            res.write(MIB.subarray(0, dieAfterBytes));
            setImmediate(() => res.destroy());
            return;
        }
        Readable.from(body(blobBytes)).pipe(res);
    });
    return { server: server, seen: seen };
}

function blobRequests(o) {
    return o.seen.filter((r) => r.path === '/blob').length;
}

function* body(total) {
    if (total === SMALL.length) {
        yield SMALL;
        return;
    }
    for (let sent = 0; sent < total; sent += MIB.length) {
        yield MIB.subarray(0, Math.min(MIB.length, total - sent));
    }
}

async function start(opts) {
    const o = origin(opts);
    await new Promise((r) => o.server.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${o.server.address().port}`;
    const client = new InternetData({ apiKey: 'secret-key', baseUrl: baseUrl, retries: 0 });
    return { ...o, baseUrl: baseUrl, client: client };
}

const tmp = mkdtempSync(join(tmpdir(), 'internetdata-dl-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

// Through 2.13.0 every request went out as fetch's `node`.
test('every request names the SDK, OAuth and the transfer included, and a fetch passed in sees it', async (t) => {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const o = await start();
    t.after(() => o.server.close());

    await o.client.database.downloadBytes('small_v1', 'csvgz');
    await assert.rejects(() => o.client.database.list());
    await assert.rejects(() => o.client.lookup('8.8.8.8'));
    await assert.rejects(() => o.client.oauth.metadata());
    assert.deepEqual(o.seen.map((r) => r.path),
        ['/api/v2/database/download', '/blob', '/api/v2/database/list', '/8.8.8.8',
            '/.well-known/oauth-authorization-server']);
    for (const r of o.seen) {
        assert.equal(r.headers['user-agent'], `internetdata-nodejs/${version}`, r.path);
    }

    const handed = [];
    const wrapped = new InternetData({
        baseUrl: o.baseUrl, retries: 0, fetch: async (input, init) => {
            const request = new Request(input, init);
            handed.push(request.headers.get('user-agent'));
            request.headers.set('user-agent', `wrapper/1.0 ${request.headers.get('user-agent')}`);
            return fetch(request);
        },
    });
    await wrapped.database.downloadBytes('small_v1', 'csvgz');
    assert.deepEqual(handed, [`internetdata-nodejs/${version}`, `internetdata-nodejs/${version}`]);
    assert.deepEqual(o.seen.slice(-2).map((r) => r.headers['user-agent']),
        [`wrapper/1.0 internetdata-nodejs/${version}`, `wrapper/1.0 internetdata-nodejs/${version}`]);
});

test('downloadUrl returns the Location and does not follow it', async (t) => {
    const o = await start();
    t.after(() => o.server.close());

    const url = await o.client.database.downloadUrl('small_v1', 'csvgz');

    assert.equal(url, `${o.baseUrl}/blob`);
    assert.deepEqual(o.seen.map((r) => r.path), ['/api/v2/database/download']);
});

test('a build goes on the download request, and none without one', async (t) => {
    const o = await start();
    t.after(() => o.server.close());

    await o.client.database.downloadUrl('small_v1', 'csvgz', { build: '20261105.0t53s5' });
    await o.client.database.downloadBytes('small_v1', 'csvgz', { build: '20261105.0t53s5' });
    await o.client.database.download('small_v1', 'csvgz', join(tmp, 'built.csv.gz'),
        { build: '20261105.0t53s5' });
    await o.client.database.downloadUrl('small_v1', 'csvgz', { build: '' });
    await o.client.database.downloadBytes('small_v1', 'csvgz');

    const asked = o.seen.filter((r) => r.path === '/api/v2/database/download');
    assert.deepEqual(asked.map((r) => r.query), [
        { id: 'small_v1', format: 'csvgz', build: '20261105.0t53s5' },
        { id: 'small_v1', format: 'csvgz', build: '20261105.0t53s5' },
        { id: 'small_v1', format: 'csvgz', build: '20261105.0t53s5' },
        { id: 'small_v1', format: 'csvgz' },
        { id: 'small_v1', format: 'csvgz' },
    ]);
});

test('a build that is no string, or a transfer given a timeout, is refused with nothing sent', async (t) => {
    const o = await start();
    t.after(() => o.server.close());

    for (const call of [
        () => o.client.database.downloadUrl('small_v1', 'csvgz', { build: 20261105 }),
        () => o.client.database.downloadBytes('small_v1', 'csvgz', { build: null }),
        () => o.client.database.downloadBytes('small_v1', 'csvgz', { timeoutMs: 1000 }),
        () => o.client.database.download('small_v1', 'csvgz', join(tmp, 'x'), { timeoutMs: 1000 }),
        () => o.client.database.downloadUrl('small_v1', 'csvgz', { timeoutMs: 0 }),
    ]) {
        await assert.rejects(call, (err) => err instanceof InternetDataError && err.kind === 'bad_request');
    }
    assert.equal(o.seen.length, 0);
});

test('a gone build is a bad_request, asked once', async (t) => {
    const seen = [];
    const server = createServer((req, res) => {
        seen.push(req.url);
        res.writeHead(410, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ rc: 'BUILD_GONE' }));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const client = new InternetData({
        apiKey: 'secret-key', baseUrl: `http://127.0.0.1:${server.address().port}`,
    });

    await assert.rejects(
        client.database.downloadUrl('small_v1', 'csvgz', { build: '20261029.aaaaaa' }),
        (err) => err.kind === 'bad_request' && err.retryable === false && err.message === 'BUILD_GONE',
    );
    assert.equal(seen.length, 1);
});

test('download follows the 302 and writes the file', async (t) => {
    const o = await start();
    t.after(() => o.server.close());
    const dest = join(tmp, 'small_v1.csv.gz');

    const bytes = await o.client.database.download('small_v1', 'csvgz', dest);

    assert.equal(bytes, SMALL.length);
    assert.deepEqual(readFileSync(dest), SMALL);
    assert.deepEqual(o.seen.map((r) => r.path), ['/api/v2/database/download', '/blob']);
});

// A Node older than 22.3 has no process.getBuiltinModule, and gets node:fs and
// node:stream through an import instead.
test('download writes the file on a Node without getBuiltinModule', async (t) => {
    const o = await start();
    t.after(() => o.server.close());
    const getBuiltinModule = process.getBuiltinModule;
    process.getBuiltinModule = undefined;
    t.after(() => {
        process.getBuiltinModule = getBuiltinModule;
    });
    const dest = join(tmp, 'no-getbuiltinmodule.csv.gz');

    const bytes = await o.client.database.download('small_v1', 'csvgz', dest);

    assert.equal(bytes, SMALL.length);
    assert.deepEqual(readFileSync(dest), SMALL);
});

test('download accepts a writable stream', async (t) => {
    const o = await start();
    t.after(() => o.server.close());
    const got = [];
    const sink = new Writable({
        write(chunk, _enc, cb) {
            got.push(Buffer.from(chunk));
            cb();
        },
    });

    const bytes = await o.client.database.download('small_v1', 'csvgz', sink);

    assert.equal(bytes, SMALL.length);
    assert.deepEqual(Buffer.concat(got), SMALL);
    assert.equal(sink.writableEnded, true, 'the stream is ended once the file is written');
});

test('a stream is destroyed when its transfer dies, and left alone when none starts', async (t) => {
    const dying = await start({ blobBytes: 4 * MIB.length, dieAfterBytes: MIB.length });
    t.after(() => dying.server.close());
    const refused = await start({ storageStatus: 403 });
    t.after(() => refused.server.close());
    const sink = () => new Writable({
        write(_chunk, _enc, cb) {
            cb();
        },
    });

    const cut = sink();
    await assert.rejects(() => dying.client.database.download('small_v1', 'csvgz', cut));
    assert.equal(cut.destroyed, true);

    const untouched = sink();
    await assert.rejects(() => refused.client.database.download('small_v1', 'csvgz', untouched));
    assert.deepEqual([untouched.destroyed, untouched.writableEnded], [false, false]);
});

test('downloadBytes agrees with the streamed copy, byte for byte', async (t) => {
    const o = await start();
    t.after(() => o.server.close());
    const dest = join(tmp, 'agree.csv.gz');

    const streamed = await o.client.database.download('small_v1', 'csvgz', dest);
    const bytes = await o.client.database.downloadBytes('small_v1', 'csvgz');

    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.length, streamed);
    assert.deepEqual(Buffer.from(bytes), readFileSync(dest));
});

// The key authorizes the API call that mints the link. The link is presigned and
// authorizes itself, so forwarding the key on would hand a credential to a host
// that has no business seeing it - and fetch keeps a custom header across a
// cross-origin redirect even though it strips Authorization.
test('the API key reaches the API and never object storage', async (t) => {
    const o = await start();
    t.after(() => o.server.close());

    await o.client.database.download('small_v1', 'csvgz', join(tmp, 'keys.csv.gz'));

    const api = o.seen.find((r) => r.path === '/api/v2/database/download');
    const storage = o.seen.find((r) => r.path === '/blob');
    assert.match(api.headers.authorization ?? '', /secret-key/);
    assert.equal(storage.headers.authorization, undefined);
    assert.deepEqual(storage.query, {});
    assert.ok(
        !JSON.stringify(storage.headers).includes('secret-key'),
        `the key leaked to object storage: ${JSON.stringify(storage.headers)}`,
    );
});

// The assertion that matters most: a 2 GiB body has to move through the process
// without ever being resident. The threshold is an eighth of the payload, so a
// buffering implementation cannot slip under it.
test('a large body is streamed, not buffered', async (t) => {
    const SIZE = 2 * 1024 * 1024 * 1024;
    const o = await start({ blobBytes: SIZE });
    t.after(() => o.server.close());
    const sink = new Writable({
        write(_chunk, _enc, cb) {
            cb();
        },
    });

    const before = process.memoryUsage().rss;
    const bytes = await o.client.database.download('large_v1', 'mmdb', sink);
    const grewMib = (process.memoryUsage().rss - before) / (1024 * 1024);

    assert.equal(bytes, SIZE, 'the whole body must have been transferred');
    assert.ok(grewMib < 256, `resident memory grew ${grewMib.toFixed(1)} MiB for a 2048 MiB body`);
});

test('object storage refusing the link is not reported as an API failure', async (t) => {
    const o = await start({ storageStatus: 403 });
    t.after(() => o.server.close());

    await assert.rejects(
        () => o.client.database.downloadBytes('small_v1', 'csvgz'),
        (err) => {
            assert.ok(err instanceof InternetDataError);
            assert.equal(err.kind, 'forbidden');
            assert.equal(err.retryable, false);
            assert.match(err.message, /object storage/);
            return true;
        },
    );
});

// A truncated file that looks complete is worse than no file: the next run reads
// it as a whole database. The bytes land beside the destination and the name
// only appears on success.
test('a transfer that dies part way leaves nothing at the destination', async (t) => {
    const o = await start({ blobBytes: 4 * MIB.length, dieAfterBytes: MIB.length });
    t.after(() => o.server.close());
    const dest = join(tmp, 'half-a-database.csv.gz');

    await assert.rejects(() => o.client.database.download('small_v1', 'csvgz', dest));
    assert.throws(() => readFileSync(dest), { code: 'ENOENT' });
    assert.throws(() => readFileSync(`${dest}.part`), { code: 'ENOENT' });
});

// Only the response HEAD of a transfer is retried. A 5xx there has written nothing, so it is as
// transient as the API's; a body that dies part way is never fetched again, or the second copy
// would append to the bytes already written. Each half pins the other, so neither passes
// vacuously, and each counts storage requests before it looks at the outcome.
test('a storage 5xx before the body is retried', async (t) => {
    const o = await start({ storageRefusals: 1 });
    t.after(() => o.server.close());
    const client = new InternetData({ apiKey: 'k', baseUrl: o.baseUrl, retries: 2 });

    const outcome = await client.database.downloadBytes('small_v1', 'csvgz').then(
        (bytes) => ({ bytes: bytes }),
        (err) => ({ err: err }),
    );

    assert.equal(blobRequests(o), 2, 'object storage should see the 503 and its retry');
    assert.equal(outcome.err, undefined);
    assert.deepEqual(Buffer.from(outcome.bytes), SMALL);
});

// setTimeout runs a delay past 2^31 - 1 ms as 1 ms and prints a TimeoutOverflowWarning,
// which through 2.3.0 is how object storage's Retry-After of 2147484 s or more was waited:
// on the caller's stderr. The backoff alone waits it now, as for the API's.
test('a storage Retry-After past what setTimeout holds waits the backoff, with no warning', async (t) => {
    const o = await start({ storageRefusals: 1, storageRetryAfter: '2147484' });
    t.after(() => o.server.close());
    const client = new InternetData({ apiKey: 'k', baseUrl: o.baseUrl, retries: 1 });
    const warnings = [];
    const listener = (warning) => {
        if (warning.name === 'TimeoutOverflowWarning') {
            warnings.push(warning.message);
        }
    };
    process.on('warning', listener);
    t.after(() => process.off('warning', listener));

    const bytes = await client.database.downloadBytes('small_v1', 'csvgz');

    assert.equal(blobRequests(o), 2, 'object storage should see the 429 and its retry');
    assert.deepEqual(Buffer.from(bytes), SMALL);
    assert.deepEqual(warnings, []);
});

// The link authorizes itself, and fetch quotes one it cannot use in its own message: through 3.8.1 that
// message was the error's.
test('no error from a download holds the signed link', async (t) => {
    const signature = 'X-Amz-Signature=5f1d';
    const dying = createServer((req, res) => {
        res.writeHead(200, { 'content-length': '1000' });
        res.write('abc', () => res.socket.destroy());
    });
    await new Promise((r) => dying.listen(0, '127.0.0.1', r));
    t.after(() => {
        dying.close();
        dying.closeAllConnections();
    });
    // No whole URL, so refused before the transfer, as an answer of the API's.
    const unwhole = [
        `/obj?${signature}`, `http://127.0.0.1:99999/obj?${signature}`, `http://[bad/obj?${signature}`,
    ];
    const links = [
        ...unwhole,
        `http://user:pass@127.0.0.1/obj?${signature}`, `http://127.0.0.1:1/obj?${signature}`,
        `http://127.0.0.1:${dying.address().port}/obj?${signature}`,
    ];
    for (const link of links) {
        // The API's answer is stubbed; the link is fetched for real.
        const client = new InternetData({
            retries: 0,
            fetch: async (input, init) => typeof input === 'string'
                ? globalThis.fetch(input, init)
                : new Response(null, { status: 302, headers: { location: link } }),
        });
        for (const method of ['download', 'downloadBytes']) {
            const rest = method === 'download' ? [join(tmp, 'never.csv.gz')] : [];
            const err = await client.database[method]('cdn_ip_v1', 'csvgz', ...rest).then(() => undefined, (e) => e);
            assert.ok(err !== undefined, `${method} ${link} answered`);
            // Message, trace, cause and every property.
            assert.equal(inspect(err, { depth: 10, showHidden: true }).includes(signature), false, `${method} ${link}`);
            if (!link.includes(String(dying.address().port))) {
                assert.ok(err instanceof InternetDataError, `${method} ${link}: ${err}`);
                const told = unwhole.includes(link)
                    ? ['server_error', 'expected a redirect to object storage']
                    : ['network', 'object storage could not be reached'];
                assert.deepEqual([err.kind, err.message], told, link);
            }
        }
    }
});

for (const method of ['download', 'downloadBytes']) {
    test(`${method}: a transfer that dies part way is not fetched again`, async (t) => {
        const o = await start({ blobBytes: 4 * MIB.length, dieAfterBytes: MIB.length });
        t.after(() => o.server.close());
        const client = new InternetData({ apiKey: 'k', baseUrl: o.baseUrl, retries: 2 });
        const rest = method === 'download' ? [join(tmp, 'dies-once.csv.gz')] : [];

        const failed = await client.database[method]('small_v1', 'csvgz', ...rest).then(
            () => false,
            () => true,
        );

        assert.equal(blobRequests(o), 1, 'a body that died part way was fetched again');
        assert.ok(failed, 'a transfer that lost its connection reported success');
    });
}
