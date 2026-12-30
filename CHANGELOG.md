# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff. Releases before 2.2.1 are described by their release commits.

## 3.11.0 - 2026-12-30

### Features

- Add `client.delivery`: webhooks and storage that each new database build is sent to ([`98e0786`](https://github.com/internetdata/sdk-nodejs/commit/98e078630bf80a5ebd777827e4b323fa78ecb039))
- Add `client.usage`: requests over time, the most frequent values and the usage alerts ([`98e0786`](https://github.com/internetdata/sdk-nodejs/commit/98e078630bf80a5ebd777827e4b323fa78ecb039))
- Add `client.apiKeys`: make a narrower key, and rotate or revoke the asking key ([`98e0786`](https://github.com/internetdata/sdk-nodejs/commit/98e078630bf80a5ebd777827e4b323fa78ecb039))
- Add `client.billing`: the plans on sale and the one you are on ([`98e0786`](https://github.com/internetdata/sdk-nodejs/commit/98e078630bf80a5ebd777827e4b323fa78ecb039))
- Add `errors` and `limit` to `InternetDataError`, and read an account call's `TOO_SOON` as `rate_limited` ([`98e0786`](https://github.com/internetdata/sdk-nodejs/commit/98e078630bf80a5ebd777827e4b323fa78ecb039))

### Fixes

- Refuse every base URL with an @ past its host ([`792fd79`](https://github.com/internetdata/sdk-nodejs/commit/792fd79620b5552010329dfcb61cd926a975dfea))
- Give each caller a copy of a cached answer ([`264ea75`](https://github.com/internetdata/sdk-nodejs/commit/264ea751ba3490778cdba0859f8bba5834b478b1))
- Send a lone surrogate in a user agent as U+FFFD ([`21389c7`](https://github.com/internetdata/sdk-nodejs/commit/21389c7739c23e4f6b44af701b2f982916004b3b))
- Middleware: await an async ipSelector ([`fb19991`](https://github.com/internetdata/sdk-nodejs/commit/fb19991c2d76426d57a345be7a9280fd9565b59a))
- Refuse text that is no AS number ([`e7121e4`](https://github.com/internetdata/sdk-nodejs/commit/e7121e481cf965c8182a30ea52ff9062974d5cc1))
- Middleware: recognize more crawlers ([`5c7ca92`](https://github.com/internetdata/sdk-nodejs/commit/5c7ca929850fb80be7f37f4fbe17d89727fb937a))

## 3.10.1 - 2026-12-29

### Fixes

- Middleware: recognize three more crawlers ([`9cf7fde`](https://github.com/internetdata/sdk-nodejs/commit/9cf7fde154ed19c77ebc2b9c3ee8b2adeac9899a))
- Middleware: look up a visitor's address written with its port ([`7f19aba`](https://github.com/internetdata/sdk-nodejs/commit/7f19aba7a4b5d82a7332b833d2dc43eafaaa5b4a))
- Middleware: await an async skip ([`c1f725f`](https://github.com/internetdata/sdk-nodejs/commit/c1f725f7313cce946f1597cb03112f726c238fa1))
- Refuse domain text that would ask another path ([`ca3b3bf`](https://github.com/internetdata/sdk-nodejs/commit/ca3b3bf9598c1f20f6c4a9984687eafcdbea9d61))
- Refuse a base URL whose password would send the key elsewhere ([`ec9ddcd`](https://github.com/internetdata/sdk-nodejs/commit/ec9ddcd40b2bb187949c7d263505271247719243))
- Refuse more base URLs whose password cut the host short ([`9221655`](https://github.com/internetdata/sdk-nodejs/commit/9221655d536b0dc60597675337eddcd74f06d390))

## 3.10.0 - 2026-12-28

### Features

- Answer how a residential or mobile proxy address matched ([`eff941f`](https://github.com/internetdata/sdk-nodejs/commit/eff941f92579fee6ede2726306005b41291fd356))

### Fixes

- Middleware: recognize five more crawlers ([`b18d67d`](https://github.com/internetdata/sdk-nodejs/commit/b18d67d25cae0d024cacff59eefbfbf2ad1f7090))
- Keep over-long batch lines from failing the addresses sent with them ([`7d03d53`](https://github.com/internetdata/sdk-nodejs/commit/7d03d5324c470d9daaaee56f863157a5655cbca3))
- Send the API key alone where the base URL holds a login ([`4eab599`](https://github.com/internetdata/sdk-nodejs/commit/4eab599804b5d6c0e042c887eab4f0a232fa882a))
- Hand back no download link that is not a whole URL ([`5a15477`](https://github.com/internetdata/sdk-nodejs/commit/5a15477a61b12705ee211394c71fedfe595853c7))
- Middleware: a log function whose promise rejects no longer ends the process ([`26e2fbf`](https://github.com/internetdata/sdk-nodejs/commit/26e2fbf4ecfd46597f2c8946c5d89570355a6db8))

## 3.9.1 - 2026-12-27

### Fixes

- Let cached answers expire on Cloudflare Workers ([`7888d5e`](https://github.com/internetdata/sdk-nodejs/commit/7888d5efcc81fe13e266f15624cfc3f22e22a05e))
- Middleware: an onWarn that throws no longer stops the app or fails a request ([`04a99fb`](https://github.com/internetdata/sdk-nodejs/commit/04a99fbcdff9c3da2c09dd8cb8729b7aa314ffb3))
- Middleware: log nothing for a 404 to a zoned address ([`f4dd196`](https://github.com/internetdata/sdk-nodejs/commit/f4dd196acaa0430c1b9cecfd08878effdbab7532))
- Send the sign-in calls to the apex when the base URL holds a login ([`c087b34`](https://github.com/internetdata/sdk-nodejs/commit/c087b34a33d144fe9f15ee02bfcb31a627798892))
- Middleware: recognize four more crawlers ([`57d837b`](https://github.com/internetdata/sdk-nodejs/commit/57d837bfc1779c86f911029c5d9ba8d1513f4f86))

## 3.9.0 - 2026-12-26

### Features

- Add a place's region and how exact its point is ([`8a487d5`](https://github.com/internetdata/sdk-nodejs/commit/8a487d5c61579c7de21ef18d5a5cd2a680b83172))

### Fixes

- Refuse a null wherever the API spec allows none ([`2846da0`](https://github.com/internetdata/sdk-nodejs/commit/2846da000adebd675420c31e3161550f989ba715))
- lookup: keep the text it refuses out of the error message ([`1532a2c`](https://github.com/internetdata/sdk-nodejs/commit/1532a2c11e15d7f9db058a90b07e7a0c3e80a3fe))
- Refuse a base URL with a login where it cannot be sent ([`74d91e8`](https://github.com/internetdata/sdk-nodejs/commit/74d91e85e7f8f154a6d409b0e5e85a662ebb46e7))
- Refuse a base URL whose password holds /, ? or # too ([`b9f6455`](https://github.com/internetdata/sdk-nodejs/commit/b9f6455cb6faf7ff00d92c5efbe473e6bccdbc15))
- Keep the signed download link out of a download's errors ([`c5ee7c8`](https://github.com/internetdata/sdk-nodejs/commit/c5ee7c839625877c565a21bca80a0f9db65ee76a))
- Middleware: say at error level when a base URL answers 404 ([`d225754`](https://github.com/internetdata/sdk-nodejs/commit/d225754ad200e70f7e93c13dda1c77c4affb6ac7))
- Middleware: recognize eight more crawlers ([`8535f7a`](https://github.com/internetdata/sdk-nodejs/commit/8535f7a4bdff1a33a3a3b1e3fd78ad53846157e3))

## 3.8.1 - 2026-12-25

### Fixes

- Middleware: refuse a list entry that names nothing ([`77e6f00`](https://github.com/internetdata/sdk-nodejs/commit/77e6f006eb8d3f3c4bd2506bc023031a57308179))
- Middleware: recognize seven more crawlers ([`becabbb`](https://github.com/internetdata/sdk-nodejs/commit/becabbbf288ac1775c5592e1216107620475b835))

## 3.8.0 - 2026-12-24

### Features

- Middleware: say when a crawler's agent was withheld from the lookup ([`365c920`](https://github.com/internetdata/sdk-nodejs/commit/365c920a6633ec35df8fd9a3c6a77a45582f3284))

### Fixes

- Middleware: a list entry that names nothing no longer matches everything ([`8fbc08e`](https://github.com/internetdata/sdk-nodejs/commit/8fbc08e12ca4821bea7fae3f5557cf3f8d106c6f))
- Read an octet with a leading zero as no address ([`2b5b047`](https://github.com/internetdata/sdk-nodejs/commit/2b5b047d4f6e72c855f00a266c1a919a50f2e753))
- BlockCondition takes a list of objects for a list member ([`86aaeb0`](https://github.com/internetdata/sdk-nodejs/commit/86aaeb0352672aa8663b0ba82b3955db9c1b7558))

## 3.7.0 - 2026-12-24

### Features

- Middleware: say when a lookup fails, and when no API key is set ([`6f7cee8`](https://github.com/internetdata/sdk-nodejs/commit/6f7cee88071494c1b0c6feecac4ea70ae2df515b))

### Fixes

- Middleware: a log function that throws no longer fails the request ([`13e8f09`](https://github.com/internetdata/sdk-nodejs/commit/13e8f09093d01cb04cd7adbd42c53ae4e1158e38))
- Find the middleware types under moduleResolution node ([`86e5818`](https://github.com/internetdata/sdk-nodejs/commit/86e58181c7b3ecc6073975d5a1d17ca17d2f496e))
- Read as an address only text that is one ([`7fecd2a`](https://github.com/internetdata/sdk-nodejs/commit/7fecd2a7f292c08d331c275401360b70a01de0d8))
- Retry a download redirect with no Location, or an empty one, as a server_error ([`161016e`](https://github.com/internetdata/sdk-nodejs/commit/161016e33e1339f3119b5b9611d3b458da1159cd))
- Refuse a database ID or build holding a lone surrogate as bad_request ([`83515c1`](https://github.com/internetdata/sdk-nodejs/commit/83515c1b2631a4aa54635b47ef89a5e329a4a3ab))
- Middleware: refuse a skip or ipSelector that is no function when it is built ([`7e6650f`](https://github.com/internetdata/sdk-nodejs/commit/7e6650ffb51e46e24f28bcba0cbd86552df2cf2c))
- Refuse a middleware timeout or retry count no lookup can run when it is built ([`0c6bc20`](https://github.com/internetdata/sdk-nodejs/commit/0c6bc202d483ff1a1b622c7f35b31234a1df8d7a))
- Middleware: report a misspelled bound operator by its path ([`4559414`](https://github.com/internetdata/sdk-nodejs/commit/4559414e9fcc30eeeede3f294333f3109e92a754))
- Middleware: cut a long User-Agent to the 1,024 bytes the API reads ([`da45a0f`](https://github.com/internetdata/sdk-nodejs/commit/da45a0fd7bfb8dedf0e8bc3b4485609603cac51d))
- Middleware: allowBots sends the User-Agent of 8 more named crawlers ([`5bc76ca`](https://github.com/internetdata/sdk-nodejs/commit/5bc76ca89532ed6890ed12d855bf07af2dc9a209))

## 3.6.3 - 2026-12-23

### Fixes

- Work under Deno, where no call was ever sent ([`ad2386b`](https://github.com/internetdata/sdk-nodejs/commit/ad2386b08a8d6e3ff7050c1a9749c96be833a6f6))

## 3.6.2 - 2026-12-23

### Fixes

- A batch refuses an address holding a lone surrogate alone ([`8f9f8d9`](https://github.com/internetdata/sdk-nodejs/commit/8f9f8d97f27ac0ffd97b18877491e1323cc91eda))
- Judge an address of thousands of characters at once ([`bf2f27c`](https://github.com/internetdata/sdk-nodejs/commit/bf2f27c14a679e062acd067e7e8fd53b39dbf3ff))
- Refuse an address, AS number or domain holding a lone surrogate ([`2d9eae0`](https://github.com/internetdata/sdk-nodejs/commit/2d9eae0cd87f737697feee506e17b79c62ad2667))
- Refuse a user agent holding a lone surrogate as bad_request ([`21568da`](https://github.com/internetdata/sdk-nodejs/commit/21568da798291639653f5a5a1c95c47e891a381a))
- Refuse an address, AS number or domain of the wrong type as bad_request ([`b39b336`](https://github.com/internetdata/sdk-nodejs/commit/b39b3368db830fa115e9b7376e327a5f5a8cf928))
- Refuse a cache size past 16,777,216 and hold at most 8,388,608 addresses ([`c7f1a33`](https://github.com/internetdata/sdk-nodejs/commit/c7f1a336e031c3cd043ffc5bfdf838af407f0754))
- Middleware: allowBots remembers only a public client address ([`6ffc499`](https://github.com/internetdata/sdk-nodejs/commit/6ffc499acd61ca21a1ae350463db62734661a22e))
- Middleware: name a non-public client address without its zone ([`dcdcfa6`](https://github.com/internetdata/sdk-nodejs/commit/dcdcfa664aa6519be7d9254dfa8845396b741bde))
- Middleware: warn of a non-public client address once, whatever the address ([`5890c63`](https://github.com/internetdata/sdk-nodejs/commit/5890c63f69a95ef77bbbc5dfb8fabe1c779e9325))
- Cache: one entry for every spelling of an IPv6 address ([`65aeff7`](https://github.com/internetdata/sdk-nodejs/commit/65aeff70b0f91975ef142179f17ebd9fcb9fe92b))
- Spec 2026.12.22.2: a spent quota, and is_tor as any Tor node ([`da47f76`](https://github.com/internetdata/sdk-nodejs/commit/da47f7605122cea957cd62c6b379031961288ed0))
- Middleware: allowBots sends the User-Agent of 14 more named crawlers ([`253b4b0`](https://github.com/internetdata/sdk-nodejs/commit/253b4b0c4d984f6c2bf17d7e78db7843f19c802d))
- Answer a private IPv6 address with a zone locally ([`f45135e`](https://github.com/internetdata/sdk-nodejs/commit/f45135e7545172c0833bc63ce5695e5a495c0e70))
- Spec 2026.12.22: the 429 for a spent keyless quota, and how sure a confidence is ([`3d13131`](https://github.com/internetdata/sdk-nodejs/commit/3d13131af2c3863f29f401e69bb10e7418f37777))
- Middleware: allowBots sends the User-Agent of Klaviyo's crawler ([`96ff743`](https://github.com/internetdata/sdk-nodejs/commit/96ff743673c0789f2c9dcb677cb9a0f601e6d37c))

## 3.6.1 - 2026-12-21

### Fixes

- Middleware: a bound with no number to compare is refused when it is built ([`c635e55`](https://github.com/internetdata/sdk-nodejs/commit/c635e5532583627569e464eb11d1e8ebbb8c6e7d))
- Test corpus: six more crawler terms ([`6eeaab4`](https://github.com/internetdata/sdk-nodejs/commit/6eeaab407d38de44531b3f467145de53786a29d8))
- Middleware: allowBots sends the User-Agent of 6 more named crawlers ([`4be5171`](https://github.com/internetdata/sdk-nodejs/commit/4be5171b753c43d567ce11bee8b40682a6230f05))
- Test corpus: six more crawler terms ([`517ec48`](https://github.com/internetdata/sdk-nodejs/commit/517ec489ba7e77747971ccf439aec4575000866c))
- Middleware: allowBots sends the User-Agent of 6 more named crawlers ([`20b2c6f`](https://github.com/internetdata/sdk-nodejs/commit/20b2c6f0cd26a83e261e3495bf7b2f79aab9b648))
- Re-pin the spec to 2026.12.19: other_origins items are int64 ([`0412cca`](https://github.com/internetdata/sdk-nodejs/commit/0412cca6008c18fd7074556b5ca1c63b4646a067))
- Test corpus: seven more crawler terms ([`edc06d6`](https://github.com/internetdata/sdk-nodejs/commit/edc06d6c7861a829c02634a3603613415afcfa16))
- Middleware: allowBots sends the User-Agent of 7 more named crawlers ([`64664fc`](https://github.com/internetdata/sdk-nodejs/commit/64664fcd98c419b00367634445cf39f9242906d9))
- Middleware: allowBots sends the User-Agent of 2 more named crawlers ([`3140b24`](https://github.com/internetdata/sdk-nodejs/commit/3140b24fab6e47e3ceb5d280e03de5654fd9e18e))
- Test corpus: two more crawler terms, and seven agents that are no crawler ([`d704750`](https://github.com/internetdata/sdk-nodejs/commit/d70475017ef10c2dbc78cb3afc0eb8afacb46823))
- Middleware: allowBots sends the User-Agent of 4 more named crawlers ([`c21a4eb`](https://github.com/internetdata/sdk-nodejs/commit/c21a4eb29f6f8358d00279e19f3504d19ff3eb02))
- Test corpus: a bogon's is_place and place, and four more crawler terms ([`3aaa066`](https://github.com/internetdata/sdk-nodejs/commit/3aaa06672ee9db45cbe938fa60468979e0764298))

## 3.6.0 - 2026-12-16

### Features

- Read the place an address serves: isPlace and place ([`4c45420`](https://github.com/internetdata/sdk-nodejs/commit/4c454209a35cedc535060fb4003d095d65a1da41))

### Fixes

- A capped answer's message says the organization's quota is used up ([`e25db1d`](https://github.com/internetdata/sdk-nodejs/commit/e25db1deede3f0e18bd8c84d105c93857508f82c))
- Middleware: allowBots sends the User-Agent of 9 more named crawlers ([`04655ac`](https://github.com/internetdata/sdk-nodejs/commit/04655ac26821335ec40c3839463d156acdc1d902))

## 3.5.1 - 2026-12-15

### Fixes

- An empty error message falls back to the API's rc ([`c070a86`](https://github.com/internetdata/sdk-nodejs/commit/c070a86a02174ad50bc5f2ee7f4d875ab3f60fc0))
- README: a paid plan, at the volume you need, with no plan named ([`5ca7844`](https://github.com/internetdata/sdk-nodejs/commit/5ca7844ab35431ae74c4104717844732a45e6463))
- Spec 2026.12.14.2: what a paid plan answers, with no plan named ([`fe94916`](https://github.com/internetdata/sdk-nodejs/commit/fe949165a2acb8cfee423b7fd0b025a67fa04b6d))
- Middleware: allowBots sends the User-Agent of 2 more named crawlers ([`f26686c`](https://github.com/internetdata/sdk-nodejs/commit/f26686cc1ff9c1a4181ef06699a09da7172250fd))
- Test corpus: two more crawler terms ([`33d22f9`](https://github.com/internetdata/sdk-nodejs/commit/33d22f9c101ac6591c36fd0fd0293dca9711bc1e))
- Spec 2026.12.14: an ISP proxy's medium confidence, reworded ([`1a8c7fa`](https://github.com/internetdata/sdk-nodejs/commit/1a8c7fa0befd1105b5d0eb44f9c4e360234ef358))
- Test corpus: five more crawler terms ([`6aea8b4`](https://github.com/internetdata/sdk-nodejs/commit/6aea8b4840b9333c2f87244c18a04ffa42ce428f))
- Middleware: allowBots sends the User-Agent of 5 more named crawlers ([`74071c2`](https://github.com/internetdata/sdk-nodejs/commit/74071c209e1b8a904019ace42181cd6033a46e15))
- README: plainer wording ([`b1fa616`](https://github.com/internetdata/sdk-nodejs/commit/b1fa616a3ceaee386fda18366a2214d7a73f949a))
- Spec 2026.12.12.2: two response examples follow what the API answers ([`b68715e`](https://github.com/internetdata/sdk-nodejs/commit/b68715e3fa52a5c95c3229c1682b866de3973baa))
- Middleware: allowBots sends the User-Agent of 4 more named crawlers ([`1b78c0e`](https://github.com/internetdata/sdk-nodejs/commit/1b78c0e9c01842ed14f40c851e408c00cac930e4))
- Middleware: allowBots sends the User-Agent of 7 more named crawlers ([`53f1e66`](https://github.com/internetdata/sdk-nodejs/commit/53f1e667edee214afce43eaf66e5cade4b92688d))

## 3.5.0 - 2026-12-11

### Features

- Middleware: warn at build of an option it does not read ([`7354f61`](https://github.com/internetdata/sdk-nodejs/commit/7354f618a7bf83790293ef921b2aaf934a5e20fc))
- Read the domains an organization's IP ranges are listed under: ip_ranges.domains and a range's domain ([`f6e05c2`](https://github.com/internetdata/sdk-nodejs/commit/f6e05c2804e035a8bfa86f6ed1f2a381e190f15a))
- Middleware: allowBots sends the User-Agent of 9 more named crawlers ([`00a9c07`](https://github.com/internetdata/sdk-nodejs/commit/00a9c073970ca974216eb386a46d52d63b1142b8))
- Five more crawler terms, and five more OAuth host test vectors ([`4592e8c`](https://github.com/internetdata/sdk-nodejs/commit/4592e8cafc1718021fc3e3f5e8ef3ed5ce32c89d))
- Middleware: allowBots sends the User-Agent of 5 more named crawlers ([`ae89c83`](https://github.com/internetdata/sdk-nodejs/commit/ae89c83aa3a2ac91e404e620ce32eadd5eb9558c))

## 3.4.1 - 2026-12-08

### Fixes

- Middleware: allowBots sends the User-Agent of 36 more named crawlers ([`2a72865`](https://github.com/internetdata/sdk-nodejs/commit/2a72865b8ea1012f59f81372ca0cb8659a1f1695))

## 3.4.0 - 2026-12-07

### Fixes

- Middleware: log a spent quota (429 quota_exceeded) once a minute ([`fada34f`](https://github.com/internetdata/sdk-nodejs/commit/fada34fc9c8b60b37c34ef6c289f476eb8a717ad))
- Spec 2026.12.06: is_pubproxy names its 90-day window; list and downloads document a 503 ([`f10783d`](https://github.com/internetdata/sdk-nodejs/commit/f10783ddcb32bd03e57eae7f29b47bcde3c6b6fc))

## 3.3.0 - 2026-12-05

### Features

- Read whether an address is an ISP proxy: isIspproxy and ispproxy ([`2a74a28`](https://github.com/internetdata/sdk-nodejs/commit/2a74a282bc9107f551091ade1abb452718291d17))

### Fixes

- Docs: a free key answers the basics on its quota, and examples pass a key ([`da40321`](https://github.com/internetdata/sdk-nodejs/commit/da40321aabe6e8e989e9f4f599537aab6f354ed8))
- Docs: the client's doc comments no longer describe a client without a key ([`06a1fa8`](https://github.com/internetdata/sdk-nodejs/commit/06a1fa8a506b90da7c8f4f25c6709664778b2435))

## 3.2.0 - 2026-12-03

### Features

- Add reverse_ip, reverse_asn, reverse_ns, reverse_mx and a domain's company; deprecate hosted_domains and cohosted_domains ([`06d31d7`](https://github.com/internetdata/sdk-nodejs/commit/06d31d7c8e77ed17cfc4c33d6a42158a12f74a83))

## 3.1.0 - 2026-11-29

### Features

- Export CappedAnswerError, the error a capped answer raises: an InternetDataError of kind quota_exceeded whose result is always present and typed as the call's answer, so a catch can name it ([`d60a582`](https://github.com/internetdata/sdk-nodejs/commit/d60a58238618746c626436395ba153aa76086ebd))

### Fixes

- Spec 2026.11.29: the account endpoints take an OAuth token, members typed ([`0c2d73d`](https://github.com/internetdata/sdk-nodejs/commit/0c2d73de1be9904fb1c65212d74fa5d7a0a3c737))

## 3.0.0 - 2026-11-29

### Breaking changes

- A capped answer raises quota_exceeded, with the answer as its result: an answer with the basics because your organization's lookups with every field are used up now raises from lookup, myIp, lookupAsn, lookupDomain and each batch entry, cached or not, never retried, with no option to turn it off ([`da1454a`](https://github.com/internetdata/sdk-nodejs/commit/da1454a175233cb5cd8a4165154f1324aedcfa84))
- trialExpired is removed from every answer: capReached alone marks a capped answer, and it stays cached a minute at most ([`da1454a`](https://github.com/internetdata/sdk-nodejs/commit/da1454a175233cb5cd8a4165154f1324aedcfa84))
- The flags, company, abuse and asn.type an answer leaves out read undefined, never false or an empty object ([`da1454a`](https://github.com/internetdata/sdk-nodejs/commit/da1454a175233cb5cd8a4165154f1324aedcfa84))
- Remove the deprecated DatasetFormat type and DATASET_FORMATS constant, which DatabaseFormat and DATABASE_FORMATS replaced ([`e5ffbbf`](https://github.com/internetdata/sdk-nodejs/commit/e5ffbbf4d8646be7844ee3a5446775ee1fd3c507))

### Features

- Middleware: a capped lookup fails open with nothing attached, refuses under failClosed, and logs at error level naming quota_exceeded once a minute at most, through the new onError option ([`da1454a`](https://github.com/internetdata/sdk-nodejs/commit/da1454a175233cb5cd8a4165154f1324aedcfa84))

### Fixes

- Spec 2026.11.29: cap_reached on every answer to a key, trial_expired gone ([`4be735f`](https://github.com/internetdata/sdk-nodejs/commit/4be735f1b2aa0550d65030fa6c64076c74983cf7))

## 2.21.0 - 2026-11-29

### Fixes

- Read a lookup answer without company or abuse, each reading empty ([`66658de`](https://github.com/internetdata/sdk-nodejs/commit/66658ded52a225f34ef4ab9355010d684fbc71b2))
- README: what a lookup without a key answers ([`166c20b`](https://github.com/internetdata/sdk-nodejs/commit/166c20b1bec5126139030329a8ea85ffd67b30ce))

## 2.20.0 - 2026-11-28

### Features

- Middleware: allowBots sends only a crawler's User-Agent, at most four an address ([`e00de05`](https://github.com/internetdata/sdk-nodejs/commit/e00de059758ac662d61226ae75f36b0d7a00640f))

### Fixes

- Middleware: a condition on the verdict is no plan gap for a request that sent no agent ([`77fdc70`](https://github.com/internetdata/sdk-nodejs/commit/77fdc70efd1c05617f72cbe4909ed8e4ff011222))
- Middleware: a bogon's answer reports no missing member ([`8c30de6`](https://github.com/internetdata/sdk-nodejs/commit/8c30de6f45e7b7d2e6778bdbfce6fd08781a4369))
- Spec 2026.11.27: the free plan's trial is a window, not the UTC month ([`826531c`](https://github.com/internetdata/sdk-nodejs/commit/826531cb8ebccd5d2002da0aa46b87fbb8a1b7e6))

## 2.19.0 - 2026-11-26

### Fixes

- Read a keyless answer without the bot, carrier, satellite and service flags ([`34c9b65`](https://github.com/internetdata/sdk-nodejs/commit/34c9b658a8f96ad18ff6d906dd911d9d0ed78608))

## 2.18.0 - 2026-11-25

### Features

- Send a user agent with a lookup, myIp and a batch, and read the verdict it brings back ([`25b9c14`](https://github.com/internetdata/sdk-nodejs/commit/25b9c14343fd2bc8e94a3e28beb2f20ecf19a877))
- Let a verified crawler through the middleware with allowBots ([`4c2ec97`](https://github.com/internetdata/sdk-nodejs/commit/4c2ec9781982710650b4b4d9e91e658124c93006))

### Fixes

- Re-pin the spec to 2026.11.25: a paid plan's field wording, and the Data plan ([`a436094`](https://github.com/internetdata/sdk-nodejs/commit/a4360945f8d356b2395790b7f9505891eb930230))
- README: one paid plan, Data; the entitlement example names it ([`fad7fe6`](https://github.com/internetdata/sdk-nodejs/commit/fad7fe6ded87cc82ada47092d45c62f3e03cef8f))

## 2.17.0 - 2026-11-24

### Features

- Match a condition on a list member when any element matches ([`1b3d933`](https://github.com/internetdata/sdk-nodejs/commit/1b3d9338352f6bca26880bf7f52ed6b6e4f00979))

### Fixes

- Read each first and last seen day as a date ([`6b80832`](https://github.com/internetdata/sdk-nodejs/commit/6b808325a9c8b5b5f40fa3f37ceb4c324be687a5))

## 2.16.1 - 2026-11-23

### Fixes

- Re-pin the spec to 2026.11.22: whose bot an unverified address names ([`9173f11`](https://github.com/internetdata/sdk-nodejs/commit/9173f117b1cf8c554cf530e1cd3f0bdab4e68a12))

## 2.16.0 - 2026-11-22

### Features

- Read whether a bot uses an address, and whose: isBot and bot ([`3ceae93`](https://github.com/internetdata/sdk-nodejs/commit/3ceae93159b0ae1826ff73b28f813a61977e7b63))
- README: the bot flag on every plan, and whose bot it is on a paid plan ([`3073391`](https://github.com/internetdata/sdk-nodejs/commit/307339139cb2d8f2a93597654136fac6b6d178d2))

### Fixes

- Refuse a cache TTL or size that is not a whole number from 1 ([`8b58319`](https://github.com/internetdata/sdk-nodejs/commit/8b583191ab4989edc76ef88d44bd76b7f665deb1))

## 2.15.0 - 2026-11-20

### Features

- Read a paid domain answer's hosting, co-hosted domains, home page, redirects and backlinks ([`0f51d9c`](https://github.com/internetdata/sdk-nodejs/commit/0f51d9c33c26dd33561b30299e65dfc35a04acaa))
- README: the paid domain answer's new members, and usage without a period ([`56d79c8`](https://github.com/internetdata/sdk-nodejs/commit/56d79c88042034e42fac41b6a949f9c1c11dd9ab))

## 2.14.2 - 2026-11-20

### Fixes

- Re-pin the spec to 2026.11.20: the trial without a count, and no per-minute limit ([`380f8c6`](https://github.com/internetdata/sdk-nodejs/commit/380f8c6f860c721d98c18ce437537f038124c7a1))

## 2.14.1 - 2026-11-19

### Fixes

- Cache a spent trial's or a reached cap's answer for a minute at most ([`4ed93a9`](https://github.com/internetdata/sdk-nodejs/commit/4ed93a9f8f61cf00cc0ae26479f091c84e1bfd8a))

## 2.14.0 - 2026-11-18

### Features

- Name the SDK in every request's User-Agent ([`9818db3`](https://github.com/internetdata/sdk-nodejs/commit/9818db3e4acfebb89b88fdb4530bcf178241138f))

### Fixes

- Re-pin the spec to 2026.11.17 as republished: KEY_OVER_HTTP on the account 403 ([`ab0505f`](https://github.com/internetdata/sdk-nodejs/commit/ab0505fa5280ab0d283b861d7d6878851c2da49d))
- Say ASNs, not ASes, in the package description ([`0b2260c`](https://github.com/internetdata/sdk-nodejs/commit/0b2260cada0b7e2bc344926ba159cd564143e432))

## 2.13.0 - 2026-11-17

### Features

- Read cap_reached on a paid answer past its overage cap ([`3d38261`](https://github.com/internetdata/sdk-nodejs/commit/3d38261588077b30d8b1d1cc33d4008601699d10))

## 2.12.0 - 2026-11-16

### Features

- Read an AS's rank, neighbors and hosted domains, and the plan's name ([`4e39861`](https://github.com/internetdata/sdk-nodejs/commit/4e3986199fc541429f7294585cb201e03cbf5a69))

## 2.11.0 - 2026-11-15

### Features

- Read hosted_domains' 10 most popular domains ([`e547ea0`](https://github.com/internetdata/sdk-nodejs/commit/e547ea0fb086ea91b4da4c1404bcee6c63de8898))

## 2.10.1 - 2026-11-14

### Fixes

- Re-pin the spec to 2026.11.13 as republished: the ip.lookup scope 403 ([`00a68e9`](https://github.com/internetdata/sdk-nodejs/commit/00a68e9184f5359ca92f105c703929ddbe47be92))

## 2.10.0 - 2026-11-13

### Features

- Add the framework middleware core ([`415cdc4`](https://github.com/internetdata/sdk-nodejs/commit/415cdc43e45a93dabb5fedf3cdde9c912933a15e))
- Build for an Edge runtime: import no Node.js builtin ([`da5ed9a`](https://github.com/internetdata/sdk-nodejs/commit/da5ed9af6beb4b7724c5eeff052b8e3199f8db81))

## 2.9.1 - 2026-11-13

### Fixes

- Refuse a lookup of what is not an address, and re-pin the spec ([`f7f7d45`](https://github.com/internetdata/sdk-nodejs/commit/f7f7d4559c0398bb0465c2f03f9b0f8c262a594e))

## 2.9.0 - 2026-11-13

### Features

- Look up an address, an AS or a domain, at api.internetdata.io ([`590d790`](https://github.com/internetdata/sdk-nodejs/commit/590d7900511bd06db066fc1c02f1b283e53f477a))

## 2.8.1 - 2026-11-09

### Fixes

- Re-pin the spec to 2026.11.08: the token and revoke descriptions ([`a8d9db2`](https://github.com/internetdata/sdk-nodejs/commit/a8d9db24c3751ef739027cda1cdf932b1a5315bd))

## 2.8.0 - 2026-11-07

### Features

- Download a named build: downloadUrl, download and downloadBytes take build ([`e6cca04`](https://github.com/internetdata/sdk-nodejs/commit/e6cca04935a86f98537e30e71001751914500301))

## 2.7.8 - 2026-11-06

### Fixes

- Re-pin the spec to 2026.11.05: the download's build parameter ([`2ebc3f7`](https://github.com/internetdata/sdk-nodejs/commit/2ebc3f7c2d9de8f570ef7d203d106ef21facc227))

## 2.7.7 - 2026-11-04

### Fixes

- Send no poll at the deadline after a wait that ran to it ([`2c5a127`](https://github.com/internetdata/sdk-nodejs/commit/2c5a127387ec489d7c5b2a1432b62b2360100de5))

## 2.7.6 - 2026-11-03

### Fixes

- Re-pin the spec to 2026.11.02: ID and IDs in its descriptions ([`63ea5fe`](https://github.com/internetdata/sdk-nodejs/commit/63ea5fea193658bb07d3c24ed0503e53c46ec4fe))
- Write ID and IDs in prose, never id or ids ([`db8c48a`](https://github.com/internetdata/sdk-nodejs/commit/db8c48a05ed881021316fd51dd5cb701b338b33f))

## 2.7.5 - 2026-10-28

### Fixes

- Refuse a date that is not RFC 3339 ([`9b5127a`](https://github.com/internetdata/sdk-nodejs/commit/9b5127ab73fab4075fe546e791dcb09406e7884d))

## 2.7.4 - 2026-10-23

### Fixes

- Refuse a checksum answer without its ID or format ([`5a27c14`](https://github.com/internetdata/sdk-nodejs/commit/5a27c147182f7c59f1fadcc2db5f77b3df0ad537))
- Refuse an OAuth integer member that is not a whole number ([`4c51681`](https://github.com/internetdata/sdk-nodejs/commit/4c51681d5bf13f31159e634a3b88a763a82a82b8))
- Refuse a key past U+00FF and a bad retry count where they are set ([`da94dc8`](https://github.com/internetdata/sdk-nodejs/commit/da94dc8e284b350e9e9ba31c21ee4bc10fb7668b))

## 2.7.3 - 2026-10-21

### Fixes

- Re-pin the spec to 2026.10.21: a 403 for a refused address ([`b294a39`](https://github.com/internetdata/sdk-nodejs/commit/b294a39c09ce7a564a63300e37613a78849a109c))

## 2.7.2 - 2026-10-19

### Fixes

- Refuse a database sample that is not rows of objects ([`2dd3733`](https://github.com/internetdata/sdk-nodejs/commit/2dd37332bb1c667176a1a99edca30193ac6c4bdf))

## 2.7.1 - 2026-10-18

### Fixes

- Re-pin the spec to 2026.10.18: client_id_issued_at is int64 ([`46e57e6`](https://github.com/internetdata/sdk-nodejs/commit/46e57e6a6bb2099c2afe530ead56bcb559e5b476))

## 2.7.0 - 2026-10-18

### Features

- Add oauth.register, for RFC 7591 dynamic client registration ([`f4b08d6`](https://github.com/internetdata/sdk-nodejs/commit/f4b08d68bc55cb0b276d6101eae89b6efaebc8e3))

### Fixes

- Report an OAuth answer that is not JSON as a server_error with its status ([`e9c0fa6`](https://github.com/internetdata/sdk-nodejs/commit/e9c0fa60e748ad9fe0d4575d1e0d94a22a643d92))

## 2.6.0 - 2026-10-17

### Features

- Re-pin the spec to 2026.10.16: dynamic client registration ([`da4aaf3`](https://github.com/internetdata/sdk-nodejs/commit/da4aaf3ae67e228921c0f780d7d1e385aba6a5b4))

## 2.5.5 - 2026-10-16

### Fixes

- Retry a database answer whose member has the wrong type ([`419892f`](https://github.com/internetdata/sdk-nodejs/commit/419892f1cc044028c992583507c91e5eed14d509))

## 2.5.4 - 2026-10-16

### Fixes

- Re-pin the spec to 2026.10.15: three descriptions in US spelling ([`2570c67`](https://github.com/internetdata/sdk-nodejs/commit/2570c6728580aec5528f93814050fd7c332d344c))

## 2.5.3 - 2026-10-13

### Fixes

- Re-pin the spec to 2026.10.13: Open databases come with a license ([`f9c7166`](https://github.com/internetdata/sdk-nodejs/commit/f9c7166971fce0c0d706aac22e0fc6bad476eee8))

## 2.5.2 - 2026-10-10

### Fixes

- Read a Retry-After as seconds or an HTTP date, and nothing else ([`790afe2`](https://github.com/internetdata/sdk-nodejs/commit/790afe286ea954cf91171b4ebc931815e8f351cb))
- Retry a 2xx a database call cannot read, as a server_error with its status ([`0108438`](https://github.com/internetdata/sdk-nodejs/commit/0108438e37a716ac8bef2ee4bde0cac181774f39))
- Send the API key trimmed, none for blanks, and refuse a control character ([`2c25cc5`](https://github.com/internetdata/sdk-nodejs/commit/2c25cc5478cc0f6cc3a48a8e588aa89014dac62b))

## 2.5.1 - 2026-10-10

### Fixes

- Re-pin the spec to 2026.10.09: rotating a key needs apikeys.reveal ([`e932898`](https://github.com/internetdata/sdk-nodejs/commit/e9328981d9929d7bdd5f0490627030b30a28973f))
- Fail a throttled call at once when no retry is left ([`349f0dd`](https://github.com/internetdata/sdk-nodejs/commit/349f0ddf543e4dd88e4dd0717e00532ed05b2fe5))

## 2.5.0 - 2026-10-09

### Features

- Re-pin the spec to 2026.10.08, adding the Open databases' open flag ([`043104a`](https://github.com/internetdata/sdk-nodejs/commit/043104ae94fe417825691360b7d267111118b938))

## 2.4.1 - 2026-10-04

### Fixes

- Re-pin the spec to 2026.10.03: metadata needs no license ([`e064300`](https://github.com/internetdata/sdk-nodejs/commit/e06430099723639ce29ac67e18af30186bb922b0))

## 2.4.0 - 2026-09-29

### Features

- Add the authorization code sign-in, with PKCE ([`b4a875e`](https://github.com/internetdata/sdk-nodejs/commit/b4a875e41b76881b31178a6cac57166553e15f42))

## 2.3.2 - 2026-09-29

### Fixes

- README: link the evaluation request, not a mailbox ([`dca724b`](https://github.com/internetdata/sdk-nodejs/commit/dca724b0c86351998a0a85bc9239d4ab6fe72b40))

## 2.3.1 - 2026-09-28

### Fixes

- Drop every trailing slash, and refuse a timeout no attempt can meet ([`679b0d8`](https://github.com/internetdata/sdk-nodejs/commit/679b0d84aece8c0f52a4c0b16171f4e62a2d6af2))
- End the poll's sleep at its deadline, and wait past setTimeout's ceiling ([`2b0f7f0`](https://github.com/internetdata/sdk-nodejs/commit/2b0f7f023a2d4aba537b2c5486d03eff52c80556))

## 2.3.0 - 2026-09-27

### Features

- Re-pin the spec to 2026.09.26, adding its evaluation-sample fields ([`76d7ab1`](https://github.com/internetdata/sdk-nodejs/commit/76d7ab1d8d1a3e04749496b807d1c1c2b4cf8f24))

## 2.2.1 - 2026-09-22

### Fixes

- Stop explaining in the docs how a private database is hidden ([`638e03e`](https://github.com/internetdata/sdk-nodejs/commit/638e03e0aa0a427a0d8d3552886f6142fddca786))
- README: only the database calls need a key; oauth takes none ([`c7fbfd7`](https://github.com/internetdata/sdk-nodejs/commit/c7fbfd7ce907a03db9bf2c12b8d39793451936d8))
