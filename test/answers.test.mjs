// What each database call does with a 2xx it cannot read as its answer: a retried
// server_error carrying the status, never undefined, a page of HTML or a raw
// TypeError handed back. Through 2.5.1 `list` answered undefined for `{}`,
// `metadata` answered the HTML itself, and a cut-off or `null` body failed once
// as a network error with no status.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { InternetData } from '../dist/index.js';
import { withoutBackoff } from './backoff.mjs';
import {
    CHECKSUM_ANSWER_MEMBERS, DATABASE_MEMBERS, DATABASE_METADATA_MEMBERS, DATABASE_VERSION_MEMBERS,
    DB_CHECKSUMS_MEMBERS, DOWNLOAD_MEMBERS,
} from '../dist/shapes.js';

function rawClient(reply, retries = 2) {
    const calls = [];
    const fetch = async (input) => {
        calls.push(typeof input === 'string' ? input : input.url);
        return reply();
    };
    return { calls: calls, client: new InternetData({ apiKey: 'test-key', fetch: fetch, retries: retries }) };
}

function body(text, type = 'application/json') {
    return () => new Response(text, { status: 200, headers: { 'content-type': type } });
}

// The body stops part way, as when a proxy drops the connection.
function cutOff() {
    return () => new Response(new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode('{"databases":[{"base":'));
            controller.error(new TypeError('terminated'));
        },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
}

const CALLS = {
    list: [(c) => c.database.list(), '{"databases":"x"}', '{"databases":[{}]}'],
    metadata: [(c) => c.database.metadata('bogon_asn'), '{"id":1,"updated":"","entries":"x","schema":{},"size":{}}', '{"id":"bogon_asn"}'],
    checksums: [(c) => c.database.checksums('bogon_asn', 'csvgz'), '{"checksums":"x"}', '{"checksums":{}}'],
    downloads: [(c) => c.database.downloads(), '{"downloads":"x"}', '{"downloads":[{}]}'],
};

test('a 2xx a database call cannot read is a retried server_error carrying its status', async () => {
    for (const [name, [call, wrongType, noMembers]] of Object.entries(CALLS)) {
        const replies = {
            html: body('<html><body>Bad gateway</body></html>', 'text/html'),
            cut: cutOff(),
            empty: body(''),
            null: body('null'),
            array: body('[]'),
            object: body('{}'),
            wrongType: body(wrongType),
            noMembers: body(noMembers),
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

// Through 2.5.4 only presence was checked, so a version served as "3" came back
// as that string, and every member below came back as served.
test('a member of the wrong type is a retried server_error carrying its status', async () => {
    const version = { id: 'bogon_asn_v1', version: 1, summary: 's', formats: ['csvgz'] };
    const database = {
        base: 'bogon_asn', name: 'n', summary: 's', standing: 'licensed', open: false, license_type: null,
        starts: null, expires: null, versions: [version],
    };
    const metadata = {
        id: 'bogon_asn_v1', updated: '2026-09-04', entries: 1,
        schema: { csvgz: [{ name: 'ip', type: 'string' }] }, size: { csvgz: 760 },
    };
    const download = {
        dataset_id: 'bogon_asn_v1', format: 'csvgz', outcome: 'ok', sample: false, open: false, bytes: 760,
        http_status: 302, apikey_id: null, client_ip: null, user_agent: null, created: '2026-09-04T10:00:00Z',
    };
    const list = (c) => c.database.list();
    const meta = (c) => c.database.metadata('bogon_asn_v1');
    const cases = {
        'a version of "3"': [list, { databases: [{ ...database, versions: [{ ...version, version: '3' }] }] }],
        'a version of 1.5': [list, { databases: [{ ...database, versions: [{ ...version, version: 1.5 }] }] }],
        'a format of 1': [list, { databases: [{ ...database, versions: [{ ...version, formats: [1] }] }] }],
        'a base of 7': [list, { databases: [{ ...database, base: 7 }] }],
        'open as "false"': [list, { databases: [{ ...database, open: 'false' }] }],
        'a license_type of 1': [list, { databases: [{ ...database, license_type: 1 }] }],
        'entries of "1"': [meta, { ...metadata, entries: '1' }],
        'a size of "760"': [meta, { ...metadata, size: { csvgz: '760' } }],
        'a column name of 1': [meta, { ...metadata, schema: { csvgz: [{ name: 1, type: 'string' }] } }],
        // Through 2.7.1 nothing inside `sample` was read, so these came back as served.
        'a null sample row': [meta, { ...metadata, sample: { csvgz: [null] } }],
        'a sample row of "x"': [meta, { ...metadata, sample: { csvgz: ['x'] } }],
        'sample rows of {}': [meta, { ...metadata, sample: { csvgz: {} } }],
        'an md5 of 7': [(c) => c.database.checksums('bogon_asn_v1', 'csvgz'),
            { checksums: { md5: 7, sha1: 's', sha256: 's', sha512: 's' } }],
        'bytes of "760"': [(c) => c.database.downloads(), { downloads: [{ ...download, bytes: '760' }] }],
        // Unchecked through 2.7.3, so it came back as served.
        'a client_ip of 5': [(c) => c.database.downloads(), { downloads: [{ ...download, client_ip: 5 }] }],
    };
    for (const [name, [call, answer]] of Object.entries(cases)) {
        const c = rawClient(body(JSON.stringify(answer)));
        await assert.rejects(() => withoutBackoff(() => call(c.client)), (err) => {
            assert.equal(err.kind, 'server_error', `${name}: ${err.message}`);
            assert.equal(err.status, 200, name);
            return true;
        });
        assert.equal(c.calls.length, 3, `${name} is retried`);
    }
});

// `checksums` hands back the digests alone, so through 2.7.3 nothing read `id` or
// `format`, and an answer without either, or with one null or of another type, came back.
test('a checksum answer without its ID or format is a retried server_error', async () => {
    const answer = {
        id: 'bogon_asn_v1', format: 'csvgz', checksums: { md5: 'a', sha1: 'b', sha256: 'c', sha512: 'd' },
    };
    const cases = {
        'no ID': { ...answer, id: undefined },
        'an ID of null': { ...answer, id: null },
        'an ID of 7': { ...answer, id: 7 },
        'no format': { ...answer, format: undefined },
        'a format of null': { ...answer, format: null },
        'a format of 7': { ...answer, format: 7 },
    };
    for (const [name, served] of Object.entries(cases)) {
        const c = rawClient(body(JSON.stringify(served)));
        await assert.rejects(() => withoutBackoff(() => c.client.database.checksums('bogon_asn_v1', 'csvgz')), (err) => {
            assert.equal(err.kind, 'server_error', `${name}: ${err.message}`);
            assert.equal(err.status, 200, name);
            return true;
        });
        assert.equal(c.calls.length, 3, `${name} is retried`);
    }
    const c = rawClient(body(JSON.stringify(answer)));
    assert.deepEqual(await c.client.database.checksums('bogon_asn_v1', 'csvgz'), answer.checksums);
});

// RFC 3339 alone, on a day that exists. Through 2.7.4 a date was checked as a
// string alone, so every one of these came back as served (measured 2026-10-28).
test('a date or date-time that is not RFC 3339 is a retried server_error', async () => {
    const dateTimes = ['2026-10-05', '2026-10-05T10:00:00', '2026-10-05T10:00:00+05', '2026-10-05T10:00Z',
        '2026-10-05T10:00:00+0500', '2026-10-05T10:00:00+05:00:30', '2026-10-05T24:00:00Z', '2026-10-05T10:60:00Z',
        '2026-10-05T10:00:60Z', '2026-02-30T10:00:00Z', '2026-10-05T10:00:00+24:00', '2026-10-05T10:00:00+05:60',
        ' 2026-10-05T10:00:00Z', '2026-10-05T10:00:00Z ', '2026-10-05 10:00:00Z', '2026-10-5T10:00:00Z',
        '+12026-10-05T10:00:00Z', '2026-10-05T10:00:00.Z', '20261005T100000Z', '2026-10-05T10:00:00UTC', 'x',
        'tomorrow', 'monday', ''];
    const dates = ['2026-10-05T10:00:00', '2026-10-05T10:00:00Z', '2026-02-30', '2026-11-31', '2026-13-01', '2026-10-5',
        '20261005', '2026-W41-1', '2026-278', ' 2026-10-05', '+12026-10-05', 'x', 'tomorrow', 'monday', ''];
    const database = {
        base: 'bogon_asn', name: 'n', summary: 's', standing: 'licensed', open: false, license_type: null,
        starts: null, expires: null, renews_at: null, notice_due_at: null,
        versions: [{ id: 'bogon_asn_v1', version: 1, summary: 's', formats: ['csvgz'] }],
    };
    const metadata = {
        id: 'bogon_asn_v1', updated: '2026-09-04', entries: 1,
        schema: { csvgz: [{ name: 'ip', type: 'string' }] }, size: { csvgz: 760 },
    };
    const download = {
        dataset_id: 'bogon_asn_v1', format: 'csvgz', outcome: 'ok', sample: false, open: false, bytes: 760,
        http_status: 302, apikey_id: null, client_ip: null, user_agent: null, created: '2026-09-04T10:00:00Z',
    };
    const entitlement = {
        org_id: 'o', apikey: { id: 'a', expires: null, allowed_cidrs: [] }, plan: { key: 'max', name: 'Max', tier: 'max' },
        usage: { requests: 1, quota: 2, hard_limit: null, window_start: '2026-10-01T00:00:00Z', window_end: '2026-11-01T00:00:00Z' },
    };
    const list = (c) => c.database.list();
    const ent = (c) => c.myEntitlement();
    const cases = [];
    for (const value of dateTimes) {
        for (const member of ['starts', 'expires', 'renews_at', 'notice_due_at']) {
            cases.push([`${member} ${value}`, list, { databases: [{ ...database, [member]: value }] }]);
        }
        cases.push([`created ${value}`, (c) => c.database.downloads(), { downloads: [{ ...download, created: value }] }]);
        for (const member of ['window_start', 'window_end']) {
            cases.push([`${member} ${value}`, ent, { ...entitlement, usage: { ...entitlement.usage, [member]: value } }]);
        }
        cases.push([`apikey.expires ${value}`, ent, { ...entitlement, apikey: { ...entitlement.apikey, expires: value } }]);
    }
    for (const value of dates) {
        cases.push([`updated ${value}`, (c) => c.database.metadata('bogon_asn_v1'), { ...metadata, updated: value }]);
    }
    // Each case once with no retries, since each retry waits out the backoff, and the
    // first of each member's again with them, to show it is retried.
    const retried = new Set();
    for (const [name, call, served] of cases) {
        const member = name.split(' ')[0];
        const retries = retried.has(member) ? 0 : 1;
        retried.add(member);
        const c = rawClient(body(JSON.stringify(served)), retries);
        await assert.rejects(() => withoutBackoff(() => call(c.client)), (err) => {
            assert.equal(err.kind, 'server_error', `${name}: ${err.message}`);
            assert.equal(err.status, 200, name);
            return true;
        });
        assert.equal(c.calls.length, retries + 1, `${name} is sent ${retries + 1} times`);
    }
    for (const value of ['2026-10-05T10:00:00Z', '2026-10-05t10:00:00.5z', '2026-10-05T10:00:00-00:00',
        '2026-10-05T10:00:00.123456789+05:30', '2024-02-29T23:59:59+23:59', '0001-01-01T00:00:00Z']) {
        const c = rawClient(body(JSON.stringify({ databases: [{ ...database, starts: value }] })));
        assert.equal((await c.client.database.list())[0].starts, value, value);
    }
    for (const value of ['2026-10-05', '2024-02-29', '0099-12-31']) {
        const c = rawClient(body(JSON.stringify({ ...metadata, updated: value })));
        assert.equal((await c.client.database.metadata('bogon_asn_v1')).updated, value, value);
    }
});

// Each `date` and `date-time` kind is the spec's `format` for that member, and no
// other member carries one, so a date the spec adds is checked before it ships.
test('each date kind is the format the spec names', async () => {
    const shapes = await import('../dist/shapes.js');
    const spec = readFileSync(new URL('../spec/openapi.yaml', import.meta.url), 'utf8');
    const formats = new Map();
    let schema = null;
    let member = null;
    for (const line of spec.split('\n').slice(spec.split('\n').indexOf('components:'))) {
        schema = /^ {4}([A-Za-z][A-Za-z0-9]*):$/.exec(line)?.[1] ?? schema;
        member = /^ {8}([a-z_]+):$/.exec(line)?.[1] ?? member;
        const format = /^ {10}format: (date|date-time)$/.exec(line)?.[1];
        if (format !== undefined) {
            formats.set(`${schema}.${member}`, format);
        }
    }
    const tables = {
        Database: shapes.DATABASE_TYPES, DatabaseVersion: shapes.DATABASE_VERSION_TYPES,
        DatabaseMetadata: shapes.DATABASE_METADATA_TYPES, DatabaseMetadataColumn: shapes.COLUMN_TYPES,
        Download: shapes.DOWNLOAD_TYPES, LookupResponse: shapes.LOOKUP_TYPES, ClassDetail: shapes.CLASS_DETAIL_TYPES,
        ProxyDetail: shapes.PROXY_DETAIL_TYPES, IspproxyDetail: shapes.ISPPROXY_DETAIL_TYPES,
        PubproxyDetail: shapes.PUBPROXY_DETAIL_TYPES, BotDetail: shapes.BOT_DETAIL_TYPES,
        CarrierDetail: shapes.CARRIER_DETAIL_TYPES, SatelliteDetail: shapes.SATELLITE_DETAIL_TYPES,
        SshDetail: shapes.SSH_DETAIL_TYPES, SmtpDetail: shapes.SMTP_DETAIL_TYPES, WebDetail: shapes.WEB_DETAIL_TYPES,
        DnsResolverDetail: shapes.DNS_RESOLVER_DETAIL_TYPES, BitTorrentDetail: shapes.BITTORRENT_DETAIL_TYPES,
        Location: shapes.LOCATION_TYPES, Asn: shapes.ASN_TYPES, Company: shapes.COMPANY_TYPES,
        AbuseContact: shapes.ABUSE_CONTACT_TYPES, Whois: shapes.WHOIS_TYPES, Rwhois: shapes.RWHOIS_TYPES,
        HostedDomains: shapes.HOSTED_DOMAINS_TYPES, AsnLookupResponse: shapes.ASN_LOOKUP_TYPES,
        AsnPrefix: shapes.ASN_PREFIX_TYPES, DomainLookupResponse: shapes.DOMAIN_LOOKUP_TYPES,
        DomainDns: shapes.DOMAIN_DNS_TYPES, DnsAddressRecord: shapes.DNS_ADDRESS_RECORD_TYPES,
        DnsMxRecord: shapes.DNS_MX_RECORD_TYPES, DnsNsRecord: shapes.DNS_NS_RECORD_TYPES,
        DnsCnameRecord: shapes.DNS_CNAME_RECORD_TYPES, DomainIpRanges: shapes.DOMAIN_IP_RANGES_TYPES,
        DomainIpRange: shapes.DOMAIN_IP_RANGE_TYPES, DisposableDetail: shapes.DISPOSABLE_DETAIL_TYPES,
        BatchLookupError: shapes.BATCH_ERROR_TYPES, Entitlement: shapes.ENTITLEMENT_TYPES,
        EntitlementApikey: shapes.ENTITLEMENT_APIKEY_TYPES, EntitlementPlan: shapes.ENTITLEMENT_PLAN_TYPES,
        EntitlementUsage: shapes.ENTITLEMENT_USAGE_TYPES,
    };
    const kinds = new Map();
    for (const [name, table] of Object.entries(tables)) {
        for (const [m, kind] of Object.entries(table)) {
            if (kind === 'date' || kind === 'date-time') {
                kinds.set(`${name}.${m}`, kind);
            }
        }
    }
    for (const [at, format] of formats) {
        if (tables[at.split('.')[0]] !== undefined) {
            assert.equal(kinds.get(at), format, at);
        }
    }
    const covered = [...formats.keys()].filter((at) => tables[at.split('.')[0]] !== undefined);
    assert.equal(kinds.size, covered.length);
    assert.equal(kinds.size, 34);
});

test('a readable answer still comes back', async () => {
    const version = { id: 'bogon_asn_v1', version: 1, summary: 's', formats: ['csvgz'] };
    const database = {
        base: 'bogon_asn', name: 'n', summary: 's', standing: 'licensed', open: false, license_type: null,
        starts: null, expires: null, versions: [version],
    };
    const c = rawClient(body(JSON.stringify({ databases: [database] })));
    assert.deepEqual(await c.client.database.list(), [database]);
    assert.equal(c.calls.length, 1);
});

// The spec lets a handful of members be null. A null anywhere else, at any depth, a list's entry and a map's
// value included, is unreadable: through 3.8.1 most optional members came back null, where their types have none.
test('a null where the spec allows none is a retried server_error, in every answer', async () => {
    const corpus = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
    const served = (name) => corpus.lookup.find((c) => c.name === name).body;
    const lookup = (c) => c.lookup(served('paid-every-detail').ip);
    const asn = (c) => c.lookupAsn(9009);
    const domain = (c) => c.lookupDomain('example.com');
    const version = {
        id: 'bogon_asn_v1', version: 1, summary: 's', formats: ['csvgz'], sample_formats: ['csvgz'],
    };
    const database = {
        base: 'bogon_asn', name: 'n', summary: 's', standing: 'licensed', open: false, license_type: 'standard',
        starts: '2026-09-04T10:00:00Z', expires: '2027-09-04T10:00:00Z', renews_at: '2027-09-04T10:00:00Z',
        notice_due_at: '2027-08-04T10:00:00Z', versions: [version],
    };
    const metadata = {
        id: 'bogon_asn_v1', update_freq: 'daily', updated: '2026-09-04', entries: 1,
        schema: { csvgz: [{ name: 'ip', type: 'string', description: 'd' }] }, sample: { csvgz: [{ ip: 'x' }] },
        size: { csvgz: 760 }, sample_size: { csvgz: 76 }, sample_entries: 1,
    };
    const checksums = {
        id: 'bogon_asn_v1', format: 'csvgz', checksums: { md5: 'a', sha1: 'b', sha256: 'c', sha512: 'd' },
    };
    const download = {
        dataset_id: 'bogon_asn_v1', format: 'csvgz', outcome: 'ok', sample: false, open: false, bytes: 760,
        http_status: 302, apikey_id: 'a', client_ip: '192.0.2.1', user_agent: 'u', created: '2026-09-04T10:00:00Z',
    };
    const entitlement = {
        org_id: 'o', apikey: { id: 'a', expires: '2027-09-04T10:00:00Z', allowed_cidrs: ['192.0.2.0/24'] },
        plan: { key: 'max', name: 'Max', tier: 'max' },
        usage: { requests: 1, quota: 2, hard_limit: 3, window_start: '2026-10-01T00:00:00Z', window_end: '2026-11-01T00:00:00Z' },
    };
    const nullable = [
        'lookup.place.latitude', 'lookup.place.longitude',
        ...['license_type', 'starts', 'expires', 'renews_at', 'notice_due_at'].map((m) => `list.databases[].${m}`),
        'metadata.sample.csvgz[].ip',
        ...['bytes', 'http_status', 'apikey_id', 'client_ip', 'user_agent'].map((m) => `downloads.downloads[].${m}`),
        'entitlement.apikey.expires', 'entitlement.usage.hard_limit',
    ];
    const answers = [
        ...['paid-every-detail', 'paid-services', 'paid-bot'].map((name) => ['lookup', lookup, served(name)]),
        ['asn', asn, served('asn-paid-answer')],
        ['domain', domain, served('domain-paid-answer')],
        ['domain', domain, served('domain-paid-unregistered-disposable')],
        ['list', (c) => c.database.list(), { databases: [database] }],
        ['metadata', (c) => c.database.metadata('bogon_asn_v1'), metadata],
        ['checksums', (c) => c.database.checksums('bogon_asn_v1', 'csvgz'), checksums],
        ['downloads', (c) => c.database.downloads(), { downloads: [download] }],
        ['entitlement', (c) => c.myEntitlement(), entitlement],
    ];
    // Every member and list entry below the answer itself, by the keys that lead to it.
    const paths = (value, at = []) => (typeof value !== 'object' || value === null ? [] : Object.keys(value)
        .flatMap((key) => [[...at, key], ...paths(value[key], [...at, key])]));
    const spelled = (name, path) => path.reduce((out, key) => (/^\d+$/.test(key) ? `${out}[]` : `${out}.${key}`), name);
    const wrong = new Set();
    let walked = 0;
    for (const [name, call, answer] of answers) {
        const whole = rawClient(body(JSON.stringify(answer)), 0);
        await call(whole.client);
        for (const path of paths(answer)) {
            const holed = structuredClone(answer);
            const parent = path.slice(0, -1).reduce((o, key) => o[key], holed);
            if (parent[path.at(-1)] === null) {
                continue;
            }
            parent[path.at(-1)] = null;
            walked++;
            const c = rawClient(body(JSON.stringify(holed)), 0);
            const got = await call(c.client).then(() => 'answered', (e) => `${e.kind} ${e.status}`);
            const at = spelled(name, path);
            const want = nullable.includes(at) ? 'answered' : 'server_error 200';
            if (got !== want) {
                wrong.add(`${at}: ${got}`);
            }
        }
    }
    assert.ok(walked > 500, `${walked} nulls walked`);
    assert.deepEqual([...wrong], []);
});

// The lists are hand-written, so a member the spec makes required, and never null,
// must not be able to go unchecked: read the generated types and compare.
test('each checked member list is every required member of its generated type', () => {
    const types = readFileSync(new URL('../src/generated/types.gen.ts', import.meta.url), 'utf8');
    const required = (name) => {
        const block = types.split(`export type ${name} = {\n`)[1].split('\n};')[0];
        return [...block.matchAll(/^ {4}([a-z][a-z0-9_]*): (.*)$/gm)]
            .filter((m) => !/\| null;$/.test(m[2])).map((m) => m[1]).sort();
    };
    assert.deepEqual([...DATABASE_MEMBERS].sort(), required('Database'));
    assert.deepEqual([...DATABASE_VERSION_MEMBERS].sort(), required('DatabaseVersion'));
    assert.deepEqual([...DATABASE_METADATA_MEMBERS].sort(), required('DatabaseMetadata'));
    assert.deepEqual([...DB_CHECKSUMS_MEMBERS].sort(), required('DbChecksums'));
    assert.deepEqual([...DOWNLOAD_MEMBERS].sort(), required('Download'));
    const answer = types.split('export type DatabaseChecksumV2Responses = {\n')[1].split('\n    };')[0];
    const members = [...answer.matchAll(/^ {8}([a-z][a-z0-9_]*): (.*)$/gm)].map((m) => m[1]).sort();
    assert.deepEqual([...CHECKSUM_ANSWER_MEMBERS].sort(), members);
});

// A value the API adds to a closed vocabulary comes back as served rather than failing
// the call, so a new plan tier, standing, license type, format or outcome needs no
// lockstep release. Held since 2.7.x (measured 2026-11-04); pinned here until the
// shared corpus carries a case per response enum.
test('a response enum value this release was not built with comes back as served', async () => {
    const version = { id: 'bogon_asn_v1', version: 1, summary: 's', formats: ['csvgz', 'parquet'] };
    const database = {
        base: 'bogon_asn', name: 'n', summary: 's', standing: 'suspended', open: false, license_type: 'oem',
        starts: null, expires: null, versions: [version],
    };
    const listed = rawClient(body(JSON.stringify({ databases: [database] })));
    const [got] = await listed.client.database.list();
    assert.equal(got.standing, 'suspended');
    assert.equal(got.license_type, 'oem');
    assert.deepEqual(got.versions[0].formats, ['csvgz', 'parquet']);

    const download = {
        dataset_id: 'bogon_asn_v1', format: 'parquet', outcome: 'throttled', sample: false, open: false, bytes: 760,
        http_status: 429, apikey_id: null, client_ip: null, user_agent: null, created: '2026-09-04T10:00:00Z',
    };
    const logged = rawClient(body(JSON.stringify({ downloads: [download] })));
    const [entry] = await logged.client.database.downloads();
    assert.equal(entry.outcome, 'throttled');
    assert.equal(entry.format, 'parquet');

    const entitlement = {
        org_id: 'o', apikey: { id: 'a', expires: null, allowed_cidrs: [] }, plan: { key: 'data', name: 'Data', tier: 'data' },
        usage: { requests: 1, quota: 2, hard_limit: null, window_start: '2026-10-01T00:00:00Z', window_end: '2026-11-01T00:00:00Z' },
    };
    const entitled = rawClient(body(JSON.stringify(entitlement)));
    const plan = (await entitled.client.myEntitlement()).plan;
    assert.equal(plan.tier, 'data');
    assert.equal(plan.key, 'data');
    assert.equal(plan.name, 'Data');
    for (const c of [listed, logged, entitled]) {
        assert.equal(c.calls.length, 1);
    }
});

// The shared corpus's case per response enum: each answer reads, and each `expect`
// path through its wire names comes back as served.
test('every vocabulary case in the corpus comes back as served', async () => {
    const corpus = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
    const calls = {
        lookup: [(c, target) => c.lookup(target), null],
        myEntitlement: [(c) => c.myEntitlement(), null],
        listDatabases: [(c) => c.database.list(), 'databases'],
        listDownloads: [(c) => c.database.downloads(), 'downloads'],
    };
    assert.ok(corpus.vocabulary.cases.length >= 7);
    for (const { name, call, target, answer, expect } of corpus.vocabulary.cases) {
        const [run, envelope] = calls[call];
        const c = rawClient(body(JSON.stringify(answer)));
        const got = await run(c.client, target);
        for (const [path, want] of Object.entries(expect)) {
            const steps = path.split('.');
            assert.equal(envelope === null || steps.shift() === envelope, true, `${name}: ${path}`);
            assert.equal(steps.reduce((at, step) => at?.[step], got), want, `${name}: ${path}`);
        }
        assert.equal(c.calls.length, 1, name);
    }
});
