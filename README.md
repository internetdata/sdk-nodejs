# [<img src="https://s3.internetdata.io/internetdata-public/brand/mark.svg" alt="InternetData" height="28"/>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) InternetData Node.js Client Library

[![npm](https://img.shields.io/npm/v/@internetdata/internetdata.svg)](https://www.npmjs.com/package/@internetdata/internetdata)
[![license](https://img.shields.io/npm/l/@internetdata/internetdata.svg)](LICENSE)

The official Node.js client library for the [InternetData](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) API.

It looks up what every InternetData database says about an IP address, an AS or a domain, and downloads the databases your organization is licensed for.

## Getting Started

```bash
npm install @internetdata/internetdata
```

Requires Node.js 22 or newer. TypeScript types are included.

## Usage

**Start with a free API key**, no card needed: create one in the [console](https://app.internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) and pass it in. A free key answers the basics on its organization's quota: the Tor, relay and anycast flags, the hostname, `location` to the country and `asn` without its `type`, an AS's registry row, and a domain's registration and record-type flags. Past the quota, each lookup raises `quota_exceeded` until the quota resets. A paid plan answers more, the company and its abuse contact, the VPN and proxy flags, the city, WHOIS, the services and a domain's records among them, at the volume you need ([pricing](https://internetdata.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs)).

```js
import { InternetData } from '@internetdata/internetdata';

const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });

const result = await client.lookup('146.70.116.130');
console.log(result.isTor);              // false
console.log(result.isAnycast);          // whether it is announced from many places at once
console.log(result.location.country);   // the ISO 3166 country code
console.log(result.asn.name);           // the network announcing it
```

### On a paid plan

A paid plan answers more: `is_vpn`, `is_hosting`, `is_cdn`, the five proxy flags, `is_bot`, `is_carrier`, `is_satellite` and the five service flags (SSH, SMTP, web, DNS resolver and BitTorrent) as well, the company and its abuse contact, city-level location, the whois records, the detail behind each flag, and `user_agent` for a lookup that sends one, each on a plan that includes it. `is_ispproxy` and `ispproxy` mark an ISP proxy, a proxy server in a datacenter on address space an internet service provider registers or announces, so you can treat it apart from a datacenter proxy. `is_place` (on a paid plan) says the address's range serves a place, such as an airport, a hotel or a campus, and `place` (on a paid plan that includes it) says which: its category, name, brand, city, region, country, an airport's IATA code and how sure the match is, with the place's `latitude` and `longitude` where the plan includes them, `null` for a place that moves, and `coord_precision`, what that point is of: the place itself, its street address, or the center of its postal code or city. A lookup raises `quota_exceeded` once a key's organization has spent its quota, or a paid key has reached its overage cap ([a capped answer raises](#a-capped-answer-raises)).

```js
const result = await client.lookup('146.70.116.130');
console.log(result.isVpn);           // on a paid plan
console.log(result.vpn?.provider);   // on a paid plan
console.log(result.location.city);   // on a paid plan
console.log(result.company?.name);   // who uses the address, on a paid plan that includes it
console.log(result.bot?.agents);     // ['Googlebot'] for a crawler's address, on a paid plan
console.log(result.place?.name);    // 'London Heathrow Airport' for an airport's range, on a paid plan that includes it
```

### An AS or a domain

```js
const asn = await client.lookupAsn(9009);
console.log(asn.name);           // M247 Europe SRL
console.log(asn.prefixes);       // on a paid plan

const domain = await client.lookupDomain('example.com');
console.log(domain.isRegistered);   // true
console.log(domain.dns?.mx);        // on a paid plan
```

The basics answer an AS's registration, and whether a domain is registered and which record types it has. A paid plan adds, by its tier, the AS's whois record, prefixes, rank, Tier 1 flag, upstreams, peers, downstreams and reverse ASN (`reverseAsn`, the domains it hosts), and the domain's records, IP ranges, whether it is disposable, the network behind each of its addresses, reverse IP (`reverseIp`, the other domains on its first IPv4 address), reverse NS and MX (`reverseNs`, `reverseMx`, the domains naming it their nameserver or mail server), its `company`, what its home page says and links to, and the domains whose home pages redirect or link to it. Each is absent on a plan that does not include it. A paid plan's address lookup carries `reverseIp` too, the domains resolving to the address, on a plan that includes it. Neither lookup is cached or batched, and `lookup` refuses an AS or a domain before sending it.

### Your own address

```js
const result = await client.myIp();
console.log(result.ip);   // the address we saw this call come from
```

### The visitor's user agent

Pass the `User-Agent` of the request you are deciding on, and on a paid plan that includes it the answer's `userAgent` names the client it claims to be and whether this address bears that out: `verified` (its operator vouches for this address), `spoofed`, `unverifiable` or `not_bot`. A crawler claiming to be Googlebot from an address Google does not vouch for reads `spoofed`:

```js
const result = await client.lookup('66.249.66.1', { userAgent: req.headers['user-agent'] });
if (result.userAgent?.verdict === 'verified') {
    // a crawler its operator vouches for
}

await client.myIp({ userAgent: 'my-app/1.0' });
await client.lookupBatch(['66.249.66.1', '45.83.91.1'], { userAgents: { '66.249.66.1': 'Googlebot/2.1' } });
```

The empty string sends none, and `userAgent` is absent on an answer to a lookup that sent none, on the basics and on a private address, which is answered locally. A batch's `userAgents` is keyed by each address as you list it. The cache keeps an address's answer apart for each agent, so the same address with another agent is another request.

### Your plan and usage

```js
const ent = await client.myEntitlement();
console.log(ent.plan.key);          // the plan's key, which is never renamed
console.log(ent.plan.name);         // the plan's name, the one to show
console.log(ent.usage.requests);    // 580
console.log(ent.usage.window_end);  // when the quota resets
```

Usage counts against your organization's quota, from `window_start` to `window_end`: the same number a lookup is gated on. `hard_limit` is where answers stop (on the free plan, the quota); null means never, the normal state of a paid plan with no overage cap, which is not the same as zero.

### Batch lookup

Look up as many addresses as you like in one call. Bogons and cached answers are handled locally, and the rest go to the batch endpoint in chunks of up to 1000 addresses and 512 KB, in parallel, so a very long line never fails the others. The batch endpoint needs a paid plan:

```js
const results = await client.lookupBatch(['146.70.116.130', '8.8.8.8', '1.1.1.1']);

for (const [ip, result] of results) {
    if (result instanceof Error) {
        console.log(`${ip}: ${result.message}`);
        continue;
    }
    console.log(`${ip}: ${result.isVpn}`);
}
```

Results are keyed by address, in the order you first listed each one, so duplicates in your list collapse into a single entry and one address failing never loses the rest: it carries its error as its value, with the status the API would have given that address on its own. An address the API answers with a `429` carries its own `quota_exceeded`, and the rest of the batch is answered; a `429` for a whole request marks every address in it the same way. An answer whose `capReached` is true (none is today) is that address's `CappedAnswerError`, with the answer as its `result`.

How many chunks are in flight at once, how many times a failed chunk is retried, and how long each request may take are configurable per call:

```js
const results = await client.lookupBatch(manyIps, { concurrency: 4, retries: 4, timeoutMs: 10_000 });
```

### Caching

Answers are cached by default, so repeat lookups of the same address are free:

```js
const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });

const result = await client.lookup('146.70.116.130');
console.log(result.isTor);   // false, API request

const result2 = await client.lookup('146.70.116.130');
console.log(result2.isTor);  // false, no API request, result was cached
```

You can change the default cache variables (max size, TTL, etc) on initialization, or even disable it. Each is a whole number from 1, and `max` at most 16,777,216 (no more than 8,388,608 addresses are held, past which a full cache cannot reliably evict):

```js
const client = new InternetData({
    apiKey: process.env.INTERNETDATA_API_KEY,
    cache: { max: 50_000, ttlMs: 6 * 60 * 60 * 1000 },
});
const clientNoCache = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY, cache: false });
```

Each call gets an answer of its own, so changing one changes no other. An answer whose `capReached` is true (none is today) is cached for a minute at most, and each call it answers raises again, from the cache too.

### Private and reserved addresses

Private, loopback, link-local, documentation and multicast addresses (and their IPv6 equivalents, including the 6to4 and Teredo ranges) are answered locally, so they cost no request and no quota. Each gets the answer the API gives one, every flag false bar `is_bogon` and every other field empty:

```js
const result = await client.lookup('192.168.1.1');
result.isBogon;   // true
result.isVpn;     // false
```

An IPv6 address with a zone, such as `fe80::1%eth0` from a peer on a local interface, is judged without it. A private one is answered locally, and its answer names the address as you passed it.

The check is available on the client, which is handy when your inputs are addresses anyway:

```js
client.isBogon('10.0.0.1');    // true
client.isBogon('8.8.8.8');     // false
```

It is also importable on its own, if you want it without a client:

```js
import { isBogon } from '@internetdata/internetdata';

isBogon('10.0.0.1');    // true
```

### Errors

Failures throw an `InternetDataError` carrying a `kind` and a `retryable` flag:

```js
import { InternetDataError } from '@internetdata/internetdata';

try {
    await client.lookup('146.70.116.130');
} catch (err) {
    if (err instanceof InternetDataError) {
        console.error(err.kind, err.status, err.retryable);
    }
}
```

`kind` is one of `bad_request`, `unauthorized`, `forbidden`, `rate_limited`, `quota_exceeded`, `server_error` or `network`. The message is the API's own: a sentence from a lookup, and from a database call its result code, such as `NOT_LICENSED` or `LICENSE_EXPIRED`.

`rate_limited` is a 429 that carries `Retry-After`, and the library retries it for you. `quota_exceeded` is a 429 without `Retry-After`: a spent quota, the organization's (or a paid key's overage cap), or with no key the calling address's own, and a free key answers where that one is spent. It lasts until the quota resets, so it is never retried. It is also status 200 for a capped answer, below. The database calls have no quota, so only a lookup answers `quota_exceeded`.

### A capped answer raises

The API answers a spent quota with a `429`, raised as `quota_exceeded`. An answer whose `capReached` is true (none is today) raises a `CappedAnswerError`, an `InternetDataError` of kind `quota_exceeded` with status 200, never retried, with the answer on the error as `result`, always present, so an integration never runs on without the fields it was built on. No option turns it off; catch it to carry on:

```js
import { CappedAnswerError, InternetData } from '@internetdata/internetdata';

const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });

try {
    const result = await client.lookup('146.70.116.130');
    console.log(result.isVpn);
} catch (err) {
    if (err instanceof CappedAnswerError) {
        console.log(err.result.location.country);   // the basics, as the error's result
    } else {
        throw err;
    }
}
```

`lookup`, `myIp`, `lookupAsn` and `lookupDomain` raise it, its `result` the call's own answer, as does each entry of a batch (its value is the error, and the batch still returns). A `quota_exceeded` 429 is no `CappedAnswerError` and carries no `result`. A private address never raises either. Cached or not, each call such an answer serves raises again. Its `name` is `CappedAnswerError` from 3.1.0 and was `InternetDataError` in 3.0.0, so check `kind === 'quota_exceeded'` or `instanceof` rather than `name`.

A failure part way through a transfer is rethrown as it arrived rather than wrapped: a reset socket and a full disk are different problems, and only one of them is ours.

### Timeouts

A request that hasn't finished after 30 seconds is abandoned and surfaces as a retryable `network` error. The limit applies to each attempt, so a call that gets retried can take longer in total. Set it for the client, or for a single lookup:

```js
const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY, timeoutMs: 10_000 });

const result = await client.lookup('146.70.116.130', { timeoutMs: 2000 });
```

A database transfer is exempt, because a large one takes minutes.

### Database downloads

Every database call needs an API key carrying the `db.download` scope; create one in the [console](https://app.internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs). The Open databases are licensed to every organization from the start and are free under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and `list()` marks them `open`. The rest are licensed by contract rather than bought self-serve; see the [API documentation](https://docs.internetdata.io/api?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs), or [request an evaluation](https://internetdata.io/contact?purpose=evaluation&subject=Evaluation+license&utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) if your organization doesn't have a license yet.

```js
import { InternetData } from '@internetdata/internetdata';

const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });

for (const db of await client.database.list()) {
    console.log(db.base, db.standing, db.versions.map((v) => v.id).join(', '));
}
```

`list()` returns one entry per database FAMILY, because a license is held against the family while a download names a specific version. `standing` is `licensed` if the family is yours today, `expired` if the term has ended, and `unlicensed` if it is published but has never been bought. `versions` carries the IDs you pass everywhere else, oldest first, and the formats each one is actually built in.

### What is inside a database

```js
const meta = await client.database.metadata('vpn_ip_v1');

console.log(meta.updated);        // '2026-09-04', the day this build was generated
console.log(meta.entries);        // rows in the build
console.log(meta.size.csvgz);     // bytes you are about to move
console.log(meta.schema.csvgz);   // [{ name, type, description }, ...]
console.log(meta.sample?.mmdb);   // a few real rows
```

Poll `updated` and `entries` to decide whether today's build is worth fetching; both are free of the transfer. `size` is also the honest way to budget a download before starting one.

### Downloading

`download` streams a file to a path and returns the number of bytes written. Nothing larger than a chunk is ever held in memory, whatever the database weighs:

```js
const written = await client.database.download('vpn_ip_v1', 'mmdb', './vpn_ip_v1.mmdb');
console.log(`${written} bytes`);
```

The bytes go to a neighboring `.part` file and the name only appears once the transfer completes, so an interruption cannot leave a truncated file that reads as a whole database. You can pass a writable stream instead of a path, which gets no such treatment: `download` ends it once the file is written, so write nothing to it afterwards, and destroys it if the transfer fails part way.

Or take the link and run the transfer yourself. The API answers a redirect to time-limited object storage, and that URL authorizes itself, so it can be handed to something holding no API key:

```js
const url = await client.database.downloadUrl('vpn_ip_v1', 'mmdb');
```

Or, for a small database, take the bytes directly:

```js
const bytes = await client.database.downloadBytes('bogon_ip_v1', 'csvgz');
```

Each of the three downloads the build that is live unless you name one. A `database.updated` webhook names the build it announces and carries its `sha256`, so a receiver that downloads after the next publish asks for that build to get the file the hash is of:

```js
await client.database.download('vpn_ip_v1', 'mmdb', './vpn_ip_v1.mmdb', { build: event.data.build });
```

A build is kept 7 days. Past that the call fails as `bad_request` with the message `BUILD_GONE`, and downloading without `build` fetches the live one.

The formats are `csvgz` and `mmdb`. They're exported as `DATABASE_FORMATS`, beside `STANDINGS` and `LICENSE_TYPES`, for code that takes one from a command line or a config file. Anything else is refused before a request goes out, as a `bad_request` naming the formats that exist:

```js
import { DATABASE_FORMATS } from '@internetdata/internetdata';

if (!DATABASE_FORMATS.includes(format)) {
    console.error(`--format must be one of ${DATABASE_FORMATS.join(', ')}`);
}
```

`downloadBytes` holds the whole file in memory and the catalog spans seven orders of magnitude, from a few hundred bytes to over 5 GiB, so use `download` for anything you have not checked with `metadata` first.

### Verifying what you got

```js
const sums = await client.database.checksums('vpn_ip_v1', 'mmdb');
console.log(sums.sha256);   // also md5, sha1, sha512
```

### Download history

Your organization's recent attempts, newest first, refusals included, because a denial is what answers "it stopped working" and its absence answers nothing:

```js
for (const d of await client.database.downloads({ limit: 20 })) {
    console.log(d.created, d.dataset_id, d.format, d.outcome, d.http_status);
}
```

### Sign in with OAuth (device flow)

A program running on the person's own machine can let them sign in with a browser and pick one of their API keys, instead of asking them to paste it:

```js
const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });

const device = await client.oauth.deviceAuthorization('your-client-id', {
    scope: 'account.read apikeys.read apikeys.reveal',
});
console.log(`Open ${device.verification_uri} and enter ${device.user_code}`);

const token = await client.oauth.pollDeviceToken('your-client-id', device);
if (token.apikey === undefined) {
    throw new Error("no API key came back: none was picked, or it can't be shown again");
}
const keyed = new InternetData({ apiKey: token.apikey });
```

A denied sign-in rejects with `OauthAccessDeniedError` and a code that ran out with `OauthExpiredTokenError`. `client.oauth.revoke('your-client-id', token.refresh_token)` signs the machine out again. Only a client we registered, such as our CLI, can use the device flow: an app of your own signs people in with the authorization code flow below.

### Sign in with OAuth (authorization code)

An app that can take a browser redirect signs the person in there instead, with a PKCE pair made for that one sign-in:

```js
const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });
const redirectUri = 'http://127.0.0.1:8765/callback';
const pkce = client.oauth.createPkce();

const url = client.oauth.authorizationUrl('your-client-id', redirectUri, pkce.challenge, {
    scope: 'apikeys.use', state: 'your-state',
});
// Open url in the browser. Its redirect to redirectUri carries code and state.
const token = await client.oauth.exchangeAuthorizationCode('your-client-id', code, pkce.verifier, redirectUri);
```

Check that `state` came back as you sent it before you exchange `code`, which works once. The client ID can also be the https URL of a client metadata document your app serves, and such an app is never handed a key, so `token.apikey` stays absent.

### Register a client

An app with no client ID, and no client metadata document to use as one, registers itself, then signs in with the `client_id` it gets back as the client ID for `authorizationUrl` and `exchangeAuthorizationCode`:

```js
const client = new InternetData({ apiKey: process.env.INTERNETDATA_API_KEY });
const registration = await client.oauth.register(['http://127.0.0.1:8765/callback'], {
    clientName: 'Your App',
});
```

Each redirect URI must be https on a public host name, or http on a loopback address, which then matches any port. Nothing is kept until a person approves the client, so an app with no client ID saved can register again.

`createPkce` and `pkceChallenge` hash with `node:crypto`, so they need Node.js 22.3 or newer. They and `database.download` are the only calls that need Node.js: the rest of the client, and `@internetdata/internetdata/middleware`, run on an Edge runtime too.

### Absent is not false

The basics, what a free key answers, leave out `isVpn`, `isHosting`, `isCdn`, the five proxy flags, `isBot`, `isPlace`, `isCarrier`, `isSatellite` and the five service flags, the detail behind them, `userAgent`, `company` and `abuse`, and the paid members inside `location` and `asn`, such as `location.city` and `asn.type`. The same answer would reach you as the `result` of a `CappedAnswerError`. A field the answer leaves out is `undefined`, which means "not in this answer" rather than "checked, and no": every one reads that way, the flags, `company` and `abuse` included, and `result.raw` has a member only when the API sent it.

```js
result.isVpn ?? false            // when you only want the flag
result.isVpn === undefined       // on the basics: not in this answer
result.company?.name             // undefined on the basics
'company' in result.raw          // false when the API sent none
```

## Your account, by API key

The same client reaches your organization's account. Each call needs a key carrying the right it names, which you pick in the console when you make the key.

| Accessor | What it does | The key needs |
| --- | --- | --- |
| `client.delivery` | Webhooks told of each new database build, and storage each build is written to: list, create, change, test, activate, pause, resume, deliver now, history, webhook events and their secret | `delivery.manage` (Manage database delivery) |
| `client.usage` | Requests over time, the most frequent values, and the usage alerts | `usage.read` (See usage); `alerts.manage` (Manage usage alerts) to change an alert |
| `client.apiKeys` | Make a key no wider than the one asking, and rotate or revoke the asking key itself | `apikeys.create` (Make narrower keys) |
| `client.billing` | The plans on sale and the one you are on | any active key |

A key made by `apiKeys.create` can't be given `delivery.manage`, `usage.read`, `alerts.manage` or `apikeys.create`, and it is accepted within about 30 seconds.

Set up a webhook, try it, then turn it on:

```js
const { destination, signingSecret } = await client.delivery.create({
    kind: 'webhook',
    name: 'Builds',
    config: { url: 'https://example.com/hooks/internetdata' },
    files: [{ datasetId: 'vpn_ip_v1', format: 'mmdb' }],
});
const test = await client.delivery.test(destination.id);
if (test.ok) {
    await client.delivery.activate(destination.id);
}
```

Store `signingSecret`: your endpoint verifies each event with it. `console.log`, `console.dir` and `util.inspect` of the answer don't show it, nor a new API key's `key`, while the member, `JSON.stringify` and a copy such as `{ ...answer }` hold the value.

Read the last week of usage:

```js
const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
const usage = await client.usage.series({ since: since, by: 'status' });
for (const series of usage.series) {
    console.log(series.label, series.total);
}
```

Members are the API's in camelCase, while `config`, `secret` and `setup` keep their own keys. Only the calls that read are retried. `retryable` on the error of any other says the failure was transient, not that it is safe to send again: one whose answer was lost may have taken effect, so check before you repeat it. A refusal's `message` is its result code, and where the API names the fields it refused they are in `err.errors`, one `field:CODE` each, such as `url:BAD_URL`, and in the error's text: `InternetDataError: INVALID (url:BAD_URL)`. A `LIMIT_REACHED` carries `err.limit`. A `TOO_SOON` is `rate_limited` with the wait in `err.retryAfterSeconds`, which can be long, so it is left to you rather than waited out.

## Other Libraries

There are official InternetData client libraries available for many languages including PHP, Python, Go, Java, and Ruby. See our GitHub at https://github.com/internetdata for more.

## About InternetData

Geolocation, anonymity, ownership, network, service and domain data for any IP address, AS or domain, by API or as databases you download.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.internetdata.io/internetdata-public/brand/logo-dark.svg"><img src="https://s3.internetdata.io/internetdata-public/brand/logo.svg" alt="InternetData" height="40"/></picture>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs)

## License

This project is licensed under the [MIT License](LICENSE).
