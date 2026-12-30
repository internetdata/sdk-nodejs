import { LRUCache } from 'lru-cache';
import pLimit from 'p-limit';

import type { Writable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

import { createClient, createConfig } from './generated/client/index.js';
import type { Client } from './generated/client/index.js';
import { VERSION } from './generated/version.js';
import {
    databaseChecksumV2, databaseMetadataV2, downloadDatabaseV2 as downloadRedirect,
    listDatabases, listDownloads, lookupAsn, lookupBatch, lookupDomain, lookupIp, lookupMyIp, myEntitlement,
} from './generated/sdk.gen.js';
import type {
    AsnLookupResponse, BatchLookupResponse, DatabaseChecksumV2Responses, DatabaseMetadataV2Responses,
    Entitlement, ListDatabasesResponses, ListDownloadsResponses,
} from './generated/types.gen.js';

import { ApiKeysApi, BillingApi, DeliveryApi, UsageApi } from './account.js';
import { bogonResult, canonical, isAddress, isBogon, unmapped, wireAddress } from './bogon.js';
import { loadNodeBuiltin } from './builtin.js';
import { cappedError, errorFromEntry, errorFromResponse, InternetDataError, unlessCapped } from './errors.js';
import { OauthApi } from './oauth.js';
import {
    isAsnLookup, isBatch, isBatchError, isChecksumsResponse, isDatabaseList, isDatabaseMetadata,
    isDomainLookup, isDownloadList, isEntitlement, isLookup,
} from './shapes.js';
import {
    asError, checkBaseUrl, checkConcurrency, checkRetries, checkTimeout, deadline, readable, unwrap, withoutLogin,
    withRetry,
} from './transport.js';
import { DATABASE_FORMATS, toAsnResult, toDomainResult, toResult } from './types.js';
import type {
    AsnResult, Database, DatabaseFormat, DatabaseMetadata, DbChecksums, DomainLookupResponse, DomainResult,
    Download, LookupResponse, Result,
} from './types.js';

/**
 * Where `download` puts the bytes: a path to write, or a stream you opened
 * yourself, which `download` ends once the file is written and destroys if the transfer fails.
 */
export type DownloadDestination = string | Writable;

export const DEFAULT_BASE_URL = 'https://api.internetdata.io';

// Matches the other SDKs, whose HTTP clients default to 30s. Node's global
// fetch has no whole-request limit of its own, so without this a hung API holds
// a caller until undici's 300s headers timeout.
const DEFAULT_TIMEOUT_MS = 30_000;

// The most addresses POST /batch takes in one call; a larger batch is sent in
// chunks of this size.
const BATCH_MAX = 1000;

// The longest body POST /batch reads: a longer one is refused whole, with a 413.
const BATCH_MAX_BYTES = 512 * 1024;

// A batch's body before any entry is in it.
const BATCH_ENVELOPE = '{"ips":[],"user_agents":{}}';

// The most entries a JavaScript Map holds in V8, so a larger cache could never fill. lru-cache allocates
// for `max` when it is built: far past this it threw a bare RangeError or ran the process out of memory.
const CACHE_MAX = 2 ** 24;

// A Map that also deletes holds only half as many for certain, since V8 counts a deleted entry until it
// compacts: an lru-cache of 9 million threw "Map maximum size exceeded" once full and evicting.
const CACHE_HELD_MAX = 2 ** 23;

export interface CacheOptions {
    /**
     * Maximum number of addresses held, a whole number from 1 to 16777216 (2^24), the most entries a
     * JavaScript Map holds. A full cache drops one entry to add another, which a Map does reliably only
     * to half that, so no more than 8388608 (2^23) are ever held. Default 10000.
     */
    max?: number;
    /**
     * How long an answer stays fresh, in whole milliseconds from 1. Default 1 hour.
     * An answer marked `capReached` stays a minute at most, and each call it answers raises again.
     */
    ttlMs?: number;
}

export interface DownloadsOptions {
    /** How many attempts to return, newest first. The API clamps this to 200. */
    limit?: number;
    /**
     * How long one attempt may take before it is abandoned, in milliseconds, for
     * THIS call only. Defaults to the client's `timeoutMs`.
     */
    timeoutMs?: number;
}

/** Which file `downloadUrl` links to, and how long it may take. */
export interface DownloadUrlOptions {
    /**
     * One build of the database, by the name a `database.updated` webhook gives
     * it (`20261105.0t53s5`), so the file is the one whose `sha256` the webhook
     * carries. Omit it for the build that is live. A build is kept 7 days; past
     * that the call fails as `bad_request` with the message `BUILD_GONE`.
     */
    build?: string;
    /**
     * How long one attempt may take before it is abandoned, in milliseconds, for
     * THIS call only. Defaults to the client's `timeoutMs`.
     */
    timeoutMs?: number;
}

/**
 * Which file `download` and `downloadBytes` fetch. A transfer takes no
 * `timeoutMs`: it runs as long as the file does.
 */
export interface DownloadOptions {
    /** One build of the database, as `DownloadUrlOptions.build` says. */
    build?: string;
}

export interface Options {
    /**
     * Your API key: create a free one in the console at https://app.internetdata.io.
     * The database calls need a key carrying the `db.download` scope. A batch
     * needs a key on a paid plan. `delivery` needs `delivery.manage`, `usage` needs
     * `usage.read` (`alerts.manage` to change an alert) and `apiKeys` needs `apikeys.create`.
     */
    apiKey?: string;
    /**
     * Default `https://api.internetdata.io`. The `oauth` calls go to the apex
     * this names: `api.` dropped, and `api-<env>.` read as `<env>.`. A user and
     * password in it are refused where `fetch` cannot send them, as on Node.js
     * and in a browser, and are left out of `oauth.authorizationUrl` elsewhere.
     * With an `apiKey`, an API request sends the key alone, not the login. An `@`
     * past the host, in its path, query or fragment, is refused everywhere, since a
     * password with a raw `/`, `?` or `#` leaves one there: write a literal `@` as
     * `%40`.
     */
    baseUrl?: string;
    /** Pass `false` to disable caching. */
    cache?: CacheOptions | false;
    /**
     * Concurrent batch requests - chunks of up to 1000 addresses and 512 KB -
     * during a batch, a whole number from 1. Default 8.
     */
    concurrency?: number;
    /** Retry attempts for a transient failure, a whole number from 0. Default 2. */
    retries?: number;
    /**
     * How long one API call may take before it is abandoned, in milliseconds.
     * Default 30000, per attempt, so a retried call may take longer in total.
     * A value outside 1 to 2147483647 is refused as `bad_request`.
     *
     * **A dataset transfer is deliberately exempt.** It is a sane bound on a
     * metadata call and the wrong one on a body that reaches gigabytes.
     */
    timeoutMs?: number;
    /** Override the HTTP implementation, mostly for tests. */
    fetch?: typeof globalThis.fetch;
}

/** Per-call overrides for one call. Anything omitted falls back to the client's setting. */
export interface CallOptions {
    /** Retry attempts for a transient failure, a whole number from 0. */
    retries?: number;
    /** How long one attempt may take before it is abandoned, in milliseconds. */
    timeoutMs?: number;
}

/** Per-call options for `lookup` and `myIp`. */
export interface LookupOptions extends CallOptions {
    /**
     * The `User-Agent` of the client that came from this address. On a paid plan that includes
     * it, the answer's `userAgent` then names the agent it claims
     * to be and whether this address bears that out. The empty string sends none, and a longer
     * one than the API's 1024 characters is sent whole for the API to cut. A lone surrogate in
     * it is sent as U+FFFD.
     */
    userAgent?: string;
}

/** Per-call overrides for one batch. Anything omitted falls back to the client's setting. */
export interface BatchOptions extends CallOptions {
    /** Concurrent batch requests for THIS batch only. */
    concurrency?: number;
    /**
     * Each address's `User-Agent`, keyed by the address as you pass it in `ips`, sent as
     * `lookup`'s `userAgent` is. An address left out, or given the empty string, sends none.
     * Spellings of one address are one entry of the request, so give them one agent: the last
     * listed for any of them is sent.
     */
    userAgents?: Readonly<Record<string, string>> | ReadonlyMap<string, string>;
}

/**
 * A client for the InternetData API.
 *
 * The cache is per instance, so an answer is never shared between two clients
 * holding different API keys and therefore entitled to different fields.
 *
 * Everything the database calls answer is scoped to the organization the key
 * belongs to, including which databases are listed at all, so one client speaks
 * for exactly one organization and nothing it learns may be reused for another
 * key.
 */
export class InternetData {
    private readonly client: Client;
    // Keyed by address, and by the user agent sent with it (`cacheKey`): an
    // answer to one carries that agent's verdict. The context is how a call
    // sends the request when the key has none in flight: `fetch()` runs it
    // synchronously, so a batch knows which addresses it leads before it builds
    // a chunk.
    private readonly cache: LRUCache<string, Result, () => Promise<Result>> | null;
    private readonly limit: ReturnType<typeof pLimit>;
    private readonly retries: number;
    private readonly timeoutMs: number;

    /** The database catalog, downloads and their history. */
    readonly database: DatabaseApi;

    /**
     * Sign a person in with the OAuth device flow, so a program on their own
     * machine can be handed one of their API keys.
     */
    readonly oauth: OauthApi;

    /** Database delivery: webhooks and storage that each new build is sent to. */
    readonly delivery: DeliveryApi;

    /** The organization's requests, and the usage alerts. */
    readonly usage: UsageApi;

    /** API keys made by a key, and this key's own rotation and end. */
    readonly apiKeys: ApiKeysApi;

    /** The plans on sale, and the one the organization is on. */
    readonly billing: BillingApi;

    constructor(options: Options = {}) {
        // Resolved once, because the download path calls object storage
        // directly rather than through the generated client and has to reach
        // the same implementation a test substituted.
        const fetchImpl = named(options.fetch ?? globalThis.fetch.bind(globalThis));
        const apiKey = checkApiKey(options.apiKey);
        // Every path appended starts with a slash, and a second one is another
        // path, which the API answers with a redirect.
        const baseUrl = checkBaseUrl((options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ''));
        this.client = portable(createConfig({
            // A runtime that takes a login in a URL sends it as Basic auth, beside the key's own header.
            baseUrl: apiKey === undefined ? baseUrl : withoutLogin(baseUrl),
            // Without a key there is no auth callback, so no `Authorization` header is
            // sent at all, rather than an empty one.
            ...(apiKey === undefined ? {} : { auth: bearerOnly(apiKey) }),
            fetch: fetchImpl,
        }));
        const ttlMs = options.cache === false ? 0 : (checkCacheOption('ttlMs', options.cache?.ttlMs) ?? 60 * 60 * 1000);
        this.cache = options.cache === false ? null : new LRUCache<string, Result, () => Promise<Result>>({
            max: Math.min(checkCacheOption('max', options.cache?.max) ?? 10_000, CACHE_HELD_MAX),
            ttl: ttlMs,
            // Read the clock each time: a Cloudflare Worker can drop the timer that forgets a remembered reading.
            ttlResolution: 0,
            // Concurrent misses for one key share one request: every
            // `fetch()` while it is in flight gets the same promise, and a
            // failure rejects them all and is cached for none.
            fetchMethod: async (_ip, _stale, { context, options }) => {
                const result = await context();
                options.ttl = lifeMs(result, ttlMs);
                return result;
            },
            // An eviction must not fail the callers awaiting a request.
            ignoreFetchAbort: true,
        });
        this.limit = pLimit(checkConcurrency(options.concurrency) ?? 8);
        this.retries = checkRetries(options.retries) ?? 2;
        this.timeoutMs = checkTimeout(options.timeoutMs) ?? DEFAULT_TIMEOUT_MS;
        this.database = new DatabaseApi(this.client, this.retries, this.timeoutMs, fetchImpl);
        this.delivery = new DeliveryApi(this.client, this.retries, this.timeoutMs);
        this.usage = new UsageApi(this.client, this.retries, this.timeoutMs);
        this.apiKeys = new ApiKeysApi(this.client, this.retries, this.timeoutMs);
        this.billing = new BillingApi(this.client, this.retries, this.timeoutMs);
        // The authorization server is the apex, not the API host, and its
        // requests carry no credential at all.
        const authServer = portable(createConfig({ baseUrl: apexOf(baseUrl), fetch: fetchImpl }));
        this.oauth = new OauthApi(authServer, this.retries, this.timeoutMs);
    }

    /**
     * Whether an address is private, loopback, link-local, documentation,
     * multicast or otherwise not routable, including the IPv6 equivalents and
     * the 6to4 and Teredo ranges.
     *
     * These are the addresses `lookup` answers locally. Exposed here so the
     * check is reachable from the client you already hold; the same function is
     * also importable on its own.
     */
    isBogon(ip: string): boolean {
        return isBogon(ip);
    }

    /**
     * What every database says about one address.
     *
     * A bogon is answered locally and never reaches the network. Everything
     * else is served, then cached for this instance, on the address and the
     * `userAgent` sent with it. Each call gets an answer of its own, so changing
     * one changes no other. Calls that miss the cache while a request for
     * their address and agent is in flight, a batch's included, await that
     * request rather than sending their own, and take its answer, sent under the
     * options of the call that led it. An IPv4-mapped address
     * (`::ffff:8.8.8.8`) is the IPv4 address it carries: judged, sent and cached
     * as that, so the answer names `8.8.8.8`. Any other IPv6 address is judged,
     * sent and cached in its canonical text (RFC 5952), so every spelling of one
     * address is one cache entry and one request. An IPv6 address with a zone
     * (`fe80::1%eth0`) is judged without it, and a bogon's answer names it as
     * passed, zone included. A bogon's answer carries no
     * `userAgent`. Anything that is not an IP address is refused as
     * `bad_request` before it is sent: an AS is `lookupAsn`'s, and a domain
     * `lookupDomain`'s.
     *
     * A spent quota is a `429` without `Retry-After`, raised as `quota_exceeded` and never retried. An
     * answer whose `capReached` is true (none is today) raises a `CappedAnswerError`, kind
     * `quota_exceeded` (status 200, never retried), with the answer as its `result`, cached or not. A
     * bogon never raises it.
     */
    async lookup(ip: string, options: LookupOptions = {}): Promise<Result> {
        // First, or a bogon and a cached address would answer any value.
        checkTimeout(options.timeoutMs);
        checkRetries(options.retries);
        const agent = checkUserAgent(options.userAgent);
        // The API answers an AS or a domain at this path too, in a shape this
        // call cannot read, so one sent here failed as three retried server errors.
        // The message holds none of the text, which a visitor may have written.
        if (typeof ip !== 'string' || !isAddress(unmapped(ip))) {
            throw new InternetDataError('bad_request',
                'not an IP address: look up an AS with lookupAsn, and a domain with lookupDomain');
        }
        // A zone is free text, the one part of an address that can hold a lone surrogate.
        checkWellFormed('ip', ip);
        const carried = unmapped(ip);
        if (isBogon(carried)) {
            return bogonResult(carried);
        }
        const addr = canonical(carried);
        if (this.cache === null) {
            return unlessCapped(await this.serve(addr, agent, options));
        }
        // Cached as it came, so a capped answer raises on every hit until its minute is out.
        return unlessCapped(ownCopy((await this.cache.fetch(cacheKey(addr, agent), {
            context: () => this.serve(addr, agent, options),
        }))!));
    }

    private async serve(ip: string, agent: string | undefined, options: CallOptions): Promise<Result> {
        const timeoutMs = options.timeoutMs ?? this.timeoutMs;
        return withRetry(options.retries ?? this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => lookupIp({
                client: this.client, path: { ip: ip }, signal: signal, ...agentQuery(agent),
            }));
            return toResult(readable<LookupResponse>(res, isLookup));
        });
    }

    /**
     * What the databases say about the address this client is calling from.
     *
     * The same answer `lookup` would give for that address, at the same cost
     * against your quota. The address is the one our edge observed, so a
     * call made through a proxy or a VPN reports the exit it left through -
     * usually the point of asking.
     *
     * Deliberately NOT cached. The cache is keyed by address, and which
     * address this is IS the question: a machine that moves between networks
     * would otherwise be told where it used to be. `userAgent` is sent as
     * `lookup` sends it. A capped answer raises as `lookup`'s does.
     */
    async myIp(options: LookupOptions = {}): Promise<Result> {
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        const retries = checkRetries(options.retries) ?? this.retries;
        const agent = checkUserAgent(options.userAgent);
        return unlessCapped(await withRetry(retries, async () => {
            const res = await deadline(timeoutMs, (signal) => lookupMyIp({
                client: this.client, signal: signal, ...agentQuery(agent),
            }));
            return toResult(readable<LookupResponse>(res, isLookup));
        }));
    }

    /**
     * What InternetData knows about one autonomous system, by its number: its
     * registration on every plan, and on a paid plan more, by its tier: its ASN
     * Whois record and every prefix it announces among them.
     *
     * Sent as given and not cached. The API refuses a number it cannot read as
     * `bad_request`. A capped answer raises as `lookup`'s does, with an `AsnResult`.
     */
    async lookupAsn(asn: number, options: CallOptions = {}): Promise<AsnResult> {
        checkAsn(asn);
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return unlessCapped(await withRetry(checkRetries(options.retries) ?? this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => lookupAsn({
                client: this.client, path: { asn: String(asn) }, signal: signal,
            }));
            return toAsnResult(readable<AsnLookupResponse>(res, isAsnLookup));
        }));
    }

    /**
     * What InternetData knows about one domain: on every plan whether it is
     * registered and which DNS record types it has, and on a paid plan more, by
     * its tier: the records themselves, its organization's IP ranges and
     * whether it is a disposable email domain among them.
     *
     * Sent as given and not cached. The API refuses a name it cannot read as
     * `bad_request`. Text that would ask another path than a domain's (empty, `.`, `..`
     * or holding a `/`, as a URL does) is refused as `bad_request` before it is sent. A
     * capped answer raises as `lookup`'s does, with a `DomainResult`.
     */
    async lookupDomain(domain: string, options: CallOptions = {}): Promise<DomainResult> {
        checkDomain(domain);
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return unlessCapped(await withRetry(checkRetries(options.retries) ?? this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => lookupDomain({
                client: this.client, path: { domain: domain }, signal: signal,
            }));
            return toDomainResult(readable<DomainLookupResponse>(res, isDomainLookup));
        }));
    }

    /**
     * What this client's key is entitled to, and how much of it has been used.
     *
     * Named for what it answers rather than `me`, which sits one letter from
     * `myIp` and means something quite different: one is which address you are
     * calling FROM, the other is what the key you are calling WITH may spend.
     *
     * It answers for the key the client holds, so it needs one.
     *
     * Usage counts against your organization's quota, from `window_start` to
     * `window_end`, and it is the same number a lookup is gated on. It can lag
     * by a few seconds, because requests are counted in memory and flushed in
     * aggregate.
     *
     * Deliberately NOT cached: the whole point is what has been spent, and a
     * cached answer is a wrong one within seconds of the next request.
     */
    async myEntitlement(options: CallOptions = {}): Promise<Entitlement> {
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return withRetry(checkRetries(options.retries) ?? this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => myEntitlement({
                client: this.client, signal: signal,
            }));
            return readable<Entitlement>(res, isEntitlement);
        });
    }

    /**
     * Look many addresses up in as few requests as possible.
     *
     * Bogons are answered locally and cached answers are reused, and an address
     * with a request already in flight, a lookup's or another batch's, awaits
     * that request; everything else goes to the batch endpoint in chunks of up
     * to 1000 addresses and 512 KB of body, so an over-long line never fails the
     * others, with at most `concurrency` chunks in flight, and a
     * lookup arriving meanwhile awaits this batch's answer for its address.
     * Keyed by address rather than positional, so duplicates in the input
     * collapse to a single entry and the caller never has to line two lists up.
     * An address that fails carries its error as its value, so one bad entry
     * cannot lose the rest of the answers: the API reports a per-entry failure
     * with the status the single lookup would have answered, and a chunk that
     * fails as a whole marks every address in it. A per-call `concurrency` that
     * is not a whole number from 1 is refused as `bad_request` before anything
     * is sent. An IPv4-mapped address is looked up as the IPv4 address it
     * carries, and its answer keyed as you passed it. So is an IPv6 address,
     * looked up in its canonical text (RFC 5952): several spellings of one
     * address send it once, and each is a key of the answer. The batch endpoint needs
     * a paid plan: a free-plan key's request of two or more addresses is
     * a `bad_request` (HTTP 402). A request of one address is answered as its
     * lookup would be. `userAgents` sends an address's `User-Agent` with it,
     * only from a chunk where an address carries one, and each answer is cached
     * on its address and agent. An entry the API answers with a `429` is its own
     * `quota_exceeded`, and one whose `capReached` is true (none is today) is
     * a `CappedAnswerError` carrying the answer as `result`, cached or not; the
     * batch still returns. `ips` that is a string, not iterable, or holding
     * anything but strings is refused as `bad_request` before anything is sent,
     * and an address holding a lone surrogate is that entry's `bad_request`,
     * never sent.
     */
    async lookupBatch(
        ips: Iterable<string>, options: BatchOptions = {},
    ): Promise<Map<string, Result | InternetDataError<Result>>> {
        const concurrency = checkConcurrency(options.concurrency);
        checkTimeout(options.timeoutMs);
        checkRetries(options.retries);
        const agents = checkUserAgents(options.userAgents);
        const asked = checkAddresses(ips);
        const sent = asked.map(wireAddress);
        const unique = [...new Set(sent)];
        const out = new Map<string, Result | InternetDataError>();
        const pending: string[] = [];
        // Every address that is neither a bogon nor cached goes through
        // `fetch()` in one synchronous pass: one with a request in flight joins
        // it, and for the rest `fetchMethod` runs at once, which is how this
        // batch learns the addresses it leads before building any chunk.
        const shared: [string, Promise<Result | undefined>][] = [];
        const led = new Map<string, PromiseWithResolvers<Result>>();
        for (const ip of unique) {
            // Its own error, never sent: one bad entry cannot lose the rest.
            if (!ip.isWellFormed()) {
                out.set(ip, illFormed('ip'));
                continue;
            }
            if (isBogon(ip)) {
                out.set(ip, bogonResult(ip));
                continue;
            }
            const key = cacheKey(ip, agents.get(ip));
            const hit = this.cache?.get(key);
            if (hit !== undefined) {
                out.set(ip, hit);
                continue;
            }
            if (this.cache === null) {
                pending.push(ip);
                continue;
            }
            shared.push([ip, this.cache.fetch(key, {
                context: () => {
                    const landing = Promise.withResolvers<Result>();
                    led.set(ip, landing);
                    pending.push(ip);
                    return landing.promise;
                },
            })]);
        }
        // A per-call concurrency gets its own limiter; without one the call
        // would share the instance's budget and silently ignore the override.
        const limit = concurrency === undefined ? this.limit : pLimit(concurrency);
        const chunks = batchChunks(pending, agents);
        await Promise.all([
            ...chunks.map((chunk) => limit(async () => {
                for (const [ip, answer] of await this.lookupChunk(chunk, agents, options)) {
                    const landing = led.get(ip);
                    if (landing === undefined) {
                        out.set(ip, answer);
                    } else if (answer instanceof InternetDataError) {
                        landing.reject(answer);
                    } else {
                        landing.resolve(answer);
                    }
                }
            })),
            ...shared.map(async ([ip, answer]) => {
                try {
                    out.set(ip, (await answer)!);
                } catch (err) {
                    out.set(ip, asError(err));
                }
            }),
        ]);
        // Reinstated in input order, under the addresses as passed: chunks
        // settle in completion order, and a caller iterating the map should see
        // what they passed in. A capped answer, fresh or cached, is that entry's error.
        return new Map(asked.map((ip, i) => {
            const entry = out.get(sent[i]!)!;
            return [ip, entryOf(entry instanceof InternetDataError ? entry : ownCopy(entry))];
        }));
    }

    // One POST /batch, mapped back onto the addresses it was asked about. A
    // chunk-level failure - the call refused, the transport failing, the
    // retries exhausted - becomes every address's error, exactly as it would
    // have been had each been looked up alone.
    private async lookupChunk(
        chunk: string[], agents: Map<string, string>, options: CallOptions,
    ): Promise<Map<string, Result | InternetDataError>> {
        const out = new Map<string, Result | InternetDataError>();
        const timeoutMs = options.timeoutMs ?? this.timeoutMs;
        // Only where an address of THIS chunk carries an agent, never as `{}`,
        // and keyed by each address exactly as `ips` sends it.
        const sent = chunk.filter((ip) => agents.has(ip)).map((ip) => [ip, agents.get(ip)!] as const);
        const request = sent.length === 0 ? { ips: chunk } : { ips: chunk, user_agents: Object.fromEntries(sent) };
        let body: BatchLookupResponse;
        try {
            body = await withRetry(options.retries ?? this.retries, async () => {
                const res = await deadline(timeoutMs, (signal) => lookupBatch({
                    client: this.client, body: request, signal: signal,
                }));
                return readable<BatchLookupResponse>(res, isBatch);
            });
        } catch (err) {
            const failure = asError(err);
            for (const ip of chunk) {
                out.set(ip, failure);
            }
            return out;
        }
        // An entry is judged alone: one the client cannot read is that address's
        // error, and the rest of the chunk keeps its answers. Each map is read by
        // its own keys alone, so `__proto__`, `constructor` and `toString` never
        // read the object's prototype as a served answer.
        for (const ip of chunk) {
            const served = Object.hasOwn(body.results, ip) ? body.results[ip] : undefined;
            if (served !== undefined) {
                // Cached by the `fetch()` this batch leads it through.
                out.set(ip, isLookup(served) ? toResult(served as LookupResponse) : unreadableEntry(ip));
                continue;
            }
            const failed = Object.hasOwn(body.errors, ip) ? body.errors[ip] : undefined;
            if (failed !== undefined) {
                out.set(ip, isBatchError(failed) ? errorFromEntry(failed) : unreadableEntry(ip));
                continue;
            }
            out.set(ip, new InternetDataError(
                'server_error', `the batch answer did not include ${ip}`, 200,
            ));
        }
        return out;
    }
}

/**
 * The host the `oauth` calls go to: the apex, since the authorization server is
 * mounted there and not on the API host. `https://api.internetdata.io` is
 * `https://internetdata.io` and `https://api-<env>.internetdata.io` is
 * `https://<env>.internetdata.io`, with or without a user and password; any
 * other base URL is used as given.
 */
function apexOf(baseUrl: string): string {
    // The host may come past a login, and the lookahead keeps a user named `api.` something from passing for it.
    const apiHost = /^(https?:\/\/(?:[^/\\?#]*@)?)api(?:-([^./:@]+))?\.(?![^/\\?#]*@)/i;
    return baseUrl.replace(apiHost, (_, start: string, env?: string) => (
        env === undefined ? start : `${start}${env}.`
    ));
}

/**
 * A cache size or TTL refused where it is set, `null` reading as unset. lru-cache
 * reads a zero or NaN TTL as none, which would keep every answer for good, a free
 * key's answers included, and a zero size as no bound; anything else not whole it throws
 * a bare TypeError for.
 */
function checkCacheOption(name: 'max' | 'ttlMs', value: number | null | undefined): number | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (!(typeof value === 'number' && Number.isSafeInteger(value) && value >= 1)) {
        throw new InternetDataError('bad_request', `cache.${name} must be a whole number from 1, got ${String(value)}`);
    }
    if (name === 'max' && value > CACHE_MAX) {
        throw new InternetDataError('bad_request', `cache.max must be at most ${CACHE_MAX}`);
    }
    return value;
}

/**
 * A batch's addresses, duplicates dropped. A string is iterable too, and through 3.6.1 one passed
 * for the list was looked up a character at a time.
 */
function checkAddresses(ips: unknown): string[] {
    const iterable = typeof ips !== 'string'
        && typeof (ips as Partial<Iterable<unknown>> | null | undefined)?.[Symbol.iterator] === 'function';
    const asked = iterable ? [...new Set(ips as Iterable<unknown>)] : undefined;
    if (asked === undefined || !asked.every((ip) => typeof ip === 'string')) {
        throw new InternetDataError('bad_request', 'ips must be an array of address strings');
    }
    return asked as string[];
}

// A number written as a string is sent as one, with or without the `AS` the API takes too. Any other text is
// refused: it goes into the path, where `..` asked `/` and `.` asked `/asn/`.
function checkAsn(asn: unknown): void {
    if (typeof asn === 'string') {
        checkWellFormed('asn', asn);
    }
    if (typeof asn === 'number' || typeof asn === 'bigint' || (typeof asn === 'string' && /^(?:as)?\d+$/i.test(asn))) {
        return;
    }
    throw new InternetDataError('bad_request', 'asn must be a number');
}

// A database's ID goes into the query, where a lone surrogate has no percent-encoding.
function checkId(id: unknown): void {
    if (typeof id === 'string') {
        checkWellFormed('id', id);
    }
}

// Anything else was sent as text, `null` as the path's own placeholder.
function checkDomain(domain: unknown): void {
    if (typeof domain !== 'string') {
        throw new InternetDataError('bad_request', 'domain must be a string');
    }
    checkWellFormed('domain', domain);
    // The name goes into the path, where `..` steps up to `/`, `.` and nothing leave `/domain/`, and a
    // server can read `%2F` as a `/`. The message holds none of the text, which a visitor may have written.
    if (domain === '' || domain === '.' || domain === '..' || domain.includes('/')) {
        throw new InternetDataError('bad_request', 'not a domain name: pass the name alone, such as example.com');
    }
}

/**
 * The user agent a lookup sends, `undefined` for none: the empty string is none,
 * as the API reads `user_agent=`, and a long one is sent whole for the API to cut.
 * Anything but a string is refused before it can reach the query string. A lone
 * surrogate, which has no percent-encoding, goes as U+FFFD: the agent is a visitor's
 * to write, and refusing it would leave their request unchecked.
 */
function checkUserAgent(userAgent: unknown): string | undefined {
    if (userAgent === undefined || userAgent === null || userAgent === '') {
        return undefined;
    }
    if (typeof userAgent !== 'string') {
        throw new InternetDataError('bad_request', `userAgent must be a string, got ${typeof userAgent}`);
    }
    return userAgent.toWellFormed();
}

// A lone surrogate has no percent-encoding, so a URL holding one failed as a retried network error.
function checkWellFormed(name: string, value: string): void {
    if (!value.isWellFormed()) {
        throw illFormed(name);
    }
}

function illFormed(name: string): InternetDataError {
    return new InternetDataError('bad_request', `${name} must be well-formed Unicode, with no lone surrogate`);
}

/** A batch's user agents, keyed by each address as the batch sends it, every empty one dropped. */
function checkUserAgents(userAgents: unknown): Map<string, string> {
    const agents = new Map<string, string>();
    if (userAgents === undefined || userAgents === null) {
        return agents;
    }
    if (typeof userAgents !== 'object') {
        throw new InternetDataError('bad_request', `userAgents must map addresses to agents, got ${typeof userAgents}`);
    }
    const entries = userAgents instanceof Map ? [...userAgents.entries()] : Object.entries(userAgents);
    for (const [ip, agent] of entries) {
        const checked = checkUserAgent(agent);
        if (checked !== undefined) {
            agents.set(wireAddress(String(ip)), checked);
        }
    }
    return agents;
}

// An answer to an address with an agent carries that agent's verdict, so it is
// never served for the address alone or for another agent. The address alone
// stays the key of a lookup sending none.
function cacheKey(ip: string, agent: string | undefined): string {
    return agent === undefined ? ip : JSON.stringify([ip, agent]);
}

/**
 * The query a lookup sends its agent in, every reserved character percent-encoded,
 * `+` among them, which a server reads as a space. Set by hand, so nothing checks
 * the spec's 1024-character bound before the API cuts it.
 */
function agentQuery(agent: string | undefined): { query?: { user_agent: string }; querySerializer?: (query: Record<string, unknown>) => string } {
    if (agent === undefined) {
        return {};
    }
    return { query: { user_agent: agent }, querySerializer: strictQuery };
}

function strictQuery(query: Record<string, unknown>): string {
    return Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
        .map(([name, value]) => `${strictEncode(name)}=${strictEncode(String(value))}`).join('&');
}

function strictEncode(value: string): string {
    return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * The requests a batch is sent in, each of at most BATCH_MAX addresses and a body the API reads, so
 * over-long lines never take the rest down with them. One too long on its own is sent alone, and the
 * API's 413 is its error. Measured entry by entry and never throwing: many enormous lines together are
 * more than one string holds, and a throw here would leave the lookups awaiting this batch unsettled.
 */
function batchChunks(ips: string[], agents: Map<string, string>): string[][] {
    const utf8 = new TextEncoder();
    // A string longer than any body is not serialized at all.
    const size = (text: string) => (
        text.length > BATCH_MAX_BYTES ? text.length : utf8.encode(JSON.stringify(text)).length
    );
    const chunks: string[][] = [];
    let chunk: string[] = [];
    let bytes = BATCH_ENVELOPE.length;
    for (const ip of ips) {
        const agent = agents.get(ip);
        // Its text and a comma in `ips`, and the text again beside its agent in `user_agents`.
        const entry = size(ip) + 1 + (agent === undefined ? 0 : size(ip) + size(agent) + 2);
        if (chunk.length === BATCH_MAX || (chunk.length > 0 && bytes + entry > BATCH_MAX_BYTES)) {
            chunks.push(chunk);
            chunk = [];
            bytes = BATCH_ENVELOPE.length;
        }
        chunk.push(ip);
        bytes += entry;
    }
    if (chunk.length > 0) {
        chunks.push(chunk);
    }
    return chunks;
}

// An answer of the caller's own: a cached one, and one awaited by several callers, is a single object, and
// an edit to it would reach them all. Parsed JSON, so copied member by member, several times faster than
// `structuredClone`, with `raw` still sharing its objects with the mapped members.
function ownCopy<T>(value: T, copied = new Map<object, unknown>()): T {
    if (typeof value !== 'object' || value === null) {
        return value;
    }
    let copy = copied.get(value) as Record<string, unknown> | undefined;
    if (copy === undefined) {
        // A spread keeps a member named `__proto__` as a member.
        copy = (Array.isArray(value) ? value.slice() : { ...value }) as Record<string, unknown>;
        copied.set(value, copy);
        for (const key in copy) {
            copy[key] = ownCopy(copy[key], copied);
        }
    }
    return copy as T;
}

// An entry the batch returns: an answer with `capReached` true is its own `quota_exceeded`, as a lookup raises it,
// and every other error carries no answer.
function entryOf(entry: Result | InternetDataError): Result | InternetDataError<Result> {
    if (entry instanceof InternetDataError) {
        return entry as InternetDataError<Result>;
    }
    return entry.capReached === true ? cappedError(entry) : entry;
}

function unreadableEntry(ip: string): InternetDataError {
    return new InternetDataError('server_error', `unreadable batch answer for ${ip}, status 200`, 200);
}

/**
 * The licensed database downloads. Access is granted by contract, not self-serve, and every
 * organization holds the Open databases from the start.
 */
export class DatabaseApi {
    constructor(
        private readonly client: Client,
        private readonly retries: number,
        private readonly timeoutMs: number,
        private readonly fetchImpl: typeof globalThis.fetch,
    ) {}

    /**
     * The published catalog as your organization may see it, one entry per
     * database FAMILY, with `standing` saying where your license stands.
     *
     * This is the server's answer for this key, and it is not cached: ask again
     * rather than holding on to it, and never carry one key's answer over to
     * another.
     */
    async list(): Promise<Database[]> {
        return withRetry(this.retries, async () => {
            const res = await deadline(this.timeoutMs, (signal) => listDatabases({
                client: this.client, signal: signal,
            }));
            return readable<ListDatabasesResponses[200]>(res, isDatabaseList).databases;
        });
    }

    /**
     * What is inside one database: its columns per format, sample rows, the row
     * count, the byte size of each file, and the day it was last built.
     *
     * The cheap way to decide whether today's build is worth fetching, and the
     * only way to know what a transfer will cost before starting it.
     */
    async metadata(id: string): Promise<DatabaseMetadata> {
        checkId(id);
        return withRetry(this.retries, async () => {
            const res = await deadline(this.timeoutMs, (signal) => databaseMetadataV2({
                client: this.client, query: { id: id }, signal: signal,
            }));
            return readable<DatabaseMetadataV2Responses[200]>(res, isDatabaseMetadata);
        });
    }

    /**
     * The digests for one database file.
     *
     * Returns the whole set rather than one algorithm: which digests a database
     * publishes is the API's choice, not ours.
     */
    async checksums(id: string, format: DatabaseFormat): Promise<DbChecksums> {
        checkId(id);
        assertFormat(format);
        return withRetry(this.retries, async () => {
            const res = await deadline(this.timeoutMs, (signal) => databaseChecksumV2({
                client: this.client, query: { id: id, format: format }, signal: signal,
            }));
            return readable<DatabaseChecksumV2Responses[200]>(res, isChecksumsResponse).checksums;
        });
    }

    /**
     * Your organization's recent download attempts, newest first.
     *
     * Refusals are listed too: a denial is what answers "it stopped working",
     * and its absence answers nothing.
     */
    async downloads(options: DownloadsOptions = {}): Promise<Download[]> {
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return withRetry(this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => listDownloads({
                client: this.client,
                ...(options.limit === undefined ? {} : { query: { limit: options.limit } }),
                signal: signal,
            }));
            return readable<ListDownloadsResponses[200]>(res, isDownloadList).downloads;
        });
    }

    /**
     * The time-limited URL for one database file.
     *
     * The API answers `302` to object storage. The URL is returned rather than
     * the bytes so the caller decides how to transfer a file that runs to
     * gigabytes; it carries its own authorization, so it can be handed to
     * something that holds no API key. The link only has to be valid when a
     * transfer starts, so one already running isn't cut off when it lapses.
     * Anything but a whole `http` or `https` URL is a `server_error`.
     */
    async downloadUrl(
        id: string, format: DatabaseFormat, options: DownloadUrlOptions = {},
    ): Promise<string> {
        checkId(id);
        assertFormat(format);
        const build = checkBuild(options.build);
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return withRetry(this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => downloadRedirect({
                client: this.client,
                query: { id: id, format: format, ...(build === undefined ? {} : { build: build }) },
                redirect: 'manual',
                signal: signal,
            }));
            if (res.response === undefined) {
                throw new InternetDataError('network', 'no response from the API');
            }
            if (res.response.status === 302) {
                const location = res.response.headers.get('location');
                // Without a whole URL there is nothing to fetch. The message never quotes it.
                if (location !== null && isWholeUrl(location)) {
                    return location;
                }
            } else {
                unwrap<unknown>(res);
            }
            throw new InternetDataError(
                'server_error', 'expected a redirect to object storage', res.response.status,
            );
        });
    }

    /**
     * Download one database file, streaming it to `destination`.
     *
     * `destination` is either a path or a writable stream you opened yourself.
     * A path is written through a neighboring `.part` file and renamed on
     * completion, so a transfer that dies half way leaves no truncated file
     * that reads as a whole database. A stream you pass is ended once the file is
     * written, so write nothing to it afterwards, and destroyed if the transfer
     * fails part way. A call refused before the transfer leaves it untouched.
     * Nothing is ever held in memory beyond a single chunk, whatever the file
     * weighs.
     *
     * Returns the number of bytes written.
     *
     * A failure DURING the transfer surfaces as the underlying error rather
     * than an `InternetDataError`: a reset socket and a full disk are different
     * problems and only one of them is ours.
     */
    async download(
        id: string, format: DatabaseFormat, destination: DownloadDestination,
        options: DownloadOptions = {},
    ): Promise<number> {
        const res = await this.fetchDatabaseFile(id, format, options);
        if (res.body === null) {
            throw new InternetDataError(
                'server_error', 'object storage answered with no body', res.status,
            );
        }
        const { Readable } = await loadNodeBuiltin<typeof import('node:stream')>('node:stream');
        const { pipeline } = await loadNodeBuiltin<typeof import('node:stream/promises')>('node:stream/promises');
        // `node:stream/web` and the DOM lib declare the same runtime object as
        // two unrelated types, so `fromWeb` needs it restated.
        const source = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);

        let bytes = 0;
        async function* counted() {
            for await (const chunk of source) {
                bytes += chunk.length;
                yield chunk;
            }
        }

        if (typeof destination !== 'string') {
            await pipeline(counted(), destination);
            return bytes;
        }
        const { createWriteStream } = await loadNodeBuiltin<typeof import('node:fs')>('node:fs');
        const { rename, unlink } = await loadNodeBuiltin<typeof import('node:fs/promises')>('node:fs/promises');
        const partial = `${destination}.part`;
        try {
            await pipeline(counted(), createWriteStream(partial));
        } catch (err) {
            await unlink(partial).catch(() => {});
            throw err;
        }
        await rename(partial, destination);
        return bytes;
    }

    /**
     * Download one database file and hand back its bytes.
     *
     * **This holds the entire file in memory**, and the catalog spans seven
     * orders of magnitude: the smallest published build is a few hundred bytes,
     * which is nothing, while the largest is over 5 GiB, which will cost you
     * that much resident memory in one allocation and can fail outright. Reach
     * for this at the small end, where the bytes are going straight into a
     * parser; use `download` for anything you have not measured, and `metadata`
     * to measure it before you do.
     */
    async downloadBytes(
        id: string, format: DatabaseFormat, options: DownloadOptions = {},
    ): Promise<Uint8Array> {
        const res = await this.fetchDatabaseFile(id, format, options);
        return new Uint8Array(await res.arrayBuffer());
    }

    // Follows the 302 as a SECOND, unauthenticated request: the presigned URL
    // carries its own authorization, so forwarding the API key would hand a
    // credential to a host that has no business holding it.
    private async fetchDatabaseFile(
        id: string, format: DatabaseFormat, options: DownloadOptions,
    ): Promise<Response> {
        if ((options as DownloadUrlOptions).timeoutMs !== undefined) {
            throw new InternetDataError(
                'bad_request', 'a transfer takes no timeoutMs: it runs as long as the file does',
            );
        }
        const url = await this.downloadUrl(id, format, { build: options.build });
        try {
            return await withRetry(this.retries, async () => {
                const res = await this.fetchImpl(url);
                if (!res.ok) {
                    // Left unread: the status is what separates a lapsed link from
                    // a refused one, and the body is not bounded by anything.
                    void res.body?.cancel();
                    throw errorFromResponse(
                        res.status, res.headers,
                        `object storage refused the download link with status ${res.status}`,
                    );
                }
                return res;
            });
        } catch (err) {
            const failure = asError(err);
            if (failure.status !== undefined) {
                throw failure;
            }
            // fetch quotes a link it cannot use in its own message, and the link
            // authorizes itself, so none of that text is passed on.
            throw new InternetDataError('network', 'object storage could not be reached');
        }
    }
}

// A link a transfer can start from as it is: `/x`, `//host/x` and `x` are relative to a host the caller never saw.
function isWholeUrl(link: string): boolean {
    return /^https?:\/\/[^/\\?#]/i.test(link) && URL.canParse(link);
}

/**
 * A build's name as the API takes it, and none for an empty one, so a value
 * read from an unset setting downloads the live build.
 */
function checkBuild(build: unknown): string | undefined {
    if (build === undefined || build === '') {
        return undefined;
    }
    if (typeof build !== 'string') {
        throw new InternetDataError('bad_request', `build must be a string, got ${typeof build}`);
    }
    checkWellFormed('build', build);
    return build;
}

/**
 * The key without the blanks around it, and no key at all for blanks alone,
 * which went out as `Authorization: Bearer` (2.5.1, measured 2026-10-10). A
 * control character inside it is refused here: fetch refuses such a header, so
 * every call failed as a retried `network` error with nothing sent. `null` is no
 * key.
 */
function checkApiKey(apiKey: unknown): string | undefined {
    if (apiKey === undefined || apiKey === null) {
        return undefined;
    }
    if (typeof apiKey !== 'string') {
        throw new InternetDataError('bad_request', `apiKey must be a string, got ${typeof apiKey}`);
    }
    const key = apiKey.trim();
    if (/[\u0000-\u001f\u007f]/.test(key)) {
        throw new InternetDataError('bad_request', 'apiKey must not contain a control character');
    }
    // fetch sends a header as Latin-1 and refuses anything past it, so through 2.7.3
    // such a key failed every call as a retried network error with nothing sent.
    if (/[^\u0000-\u00ff]/.test(key)) {
        throw new InternetDataError('bad_request', 'apiKey must not contain a character past U+00FF');
    }
    return key === '' ? undefined : key;
}

/**
 * Sends the key in the `Authorization` header and nowhere else.
 *
 * The API accepts three credential forms and the spec documents all three, so
 * the generator applies EVERY one of them - putting the key in the query string
 * of every request alongside the headers. A query string is the one place a
 * secret should never be: it lands in access logs, proxy logs and browser
 * history, none of which we control. `?apikey=` exists for a human with curl or
 * a browser bar, not for a client that can set a header.
 *
 * Returning undefined for the other schemes is what suppresses them; the
 * generated `getAuthToken` drops a scheme whose callback yields nothing.
 */
function bearerOnly(apiKey: string): (auth: { scheme?: string }) => string | undefined {
    return (auth) => (auth.scheme === 'bearer' ? apiKey : undefined);
}

/**
 * The generated client, for every runtime. It builds a `Request` from a call's options as they are, and one of those is
 * `client`, itself, where Deno's `Request` takes a `client` of its own and throws on any other.
 */
function portable(config: Parameters<typeof createClient>[0]): Client {
    const generated = createClient(config);
    const without = (send: Client['get']) => ((options) => send({ ...options, client: undefined } as typeof options)) as Client['get'];
    return {
        ...generated, get: without(generated.get), post: without(generated.post), put: without(generated.put),
        delete: without(generated.delete),
    };
}

/**
 * Names the SDK on every request it sends, the API's, OAuth's and object
 * storage's alike: without it a request reads as fetch's `node`, so neither this
 * SDK's traffic nor which versions are still in use can be counted. A fetch passed
 * in sees the header already set, so a program wrapping the SDK can put its own
 * name first.
 */
function named(fetchImpl: typeof globalThis.fetch): typeof globalThis.fetch {
    const userAgent = `internetdata-nodejs/${VERSION}`;
    return (input, init) => {
        if (input instanceof Request) {
            if (!input.headers.has('user-agent')) {
                input.headers.set('user-agent', userAgent);
            }
            return fetchImpl(input, init);
        }
        const headers = new Headers(init?.headers);
        if (!headers.has('user-agent')) {
            headers.set('user-agent', userAgent);
        }
        return fetchImpl(input, { ...init, headers: headers });
    };
}

/**
 * Refuses a format the API does not publish, before the network sees it.
 *
 * The generated union guards a TypeScript caller at compile time and nobody
 * else: a format arriving from a CLI flag, a form field or a model is a plain
 * string, and without this it costs a round trip and comes back as a 400 whose
 * message names nothing the caller can act on. Every download method reaches the
 * network through `downloadUrl`, so this covers all three of them.
 */
function assertFormat(format: DatabaseFormat): void {
    if (DATABASE_FORMATS.includes(format)) {
        return;
    }
    throw new InternetDataError(
        'bad_request',
        `invalid format ${JSON.stringify(format)}; must be one of ${DATABASE_FORMATS.join(', ')}`,
    );
}

// A capped answer ends once the quota resets or the plan changes, so it stays a minute at most
// rather than the TTL. It is still cached, or a busy process would send every repeat of an
// address to the API.
function lifeMs(result: Result, ttlMs: number): number {
    if (result.capReached === true) {
        return Math.min(ttlMs, REDUCED_TTL_MS);
    }
    return ttlMs;
}

const REDUCED_TTL_MS = 60_000;
