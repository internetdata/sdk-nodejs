import type {
    AbuseContact, Asn as WireAsn, AsnHostedDomains, AsnLookupResponse, AsnPrefix, BitTorrentDetail, BotDetail,
    CarrierDetail, ClassDetail, Company,
    Database, DatabaseFormat, DatabaseMetadata, DatabaseMetadataColumn, DatabaseVersion, DbChecksums,
    CohostedDomains, DisposableDetail, DnsAddressRecord, DnsCnameRecord, DnsMxRecord, DnsNsRecord, DnsResolverDetail,
    DomainBacklinks, DomainDns, DomainHost as WireDomainHost, DomainIpRange, DomainIpRanges,
    DomainLookupResponse as WireDomainLookupResponse, DomainRedirects,
    DomainWeb, DomainWebLinks, Download, Entitlement, EntitlementApikey,
    EntitlementPlan, EntitlementUsage, HostedDomains, Location, LookupResponse as WireLookupResponse, ProxyDetail,
    PubproxyDetail, Rwhois, SatelliteDetail, SmtpDetail, SshDetail, Standing, UserAgentVerdict, WebDetail, Whois,
} from './generated/types.gen.js';

export type {
    AbuseContact, AsnHostedDomains, AsnLookupResponse, AsnPrefix, BitTorrentDetail, BotDetail, CarrierDetail,
    ClassDetail, Company,
    Database, DatabaseFormat, DatabaseMetadata, DatabaseMetadataColumn, DatabaseVersion, DbChecksums,
    CohostedDomains, DisposableDetail, DnsAddressRecord, DnsCnameRecord, DnsMxRecord, DnsNsRecord, DnsResolverDetail,
    DomainBacklinks, DomainDns, DomainIpRange, DomainIpRanges, DomainRedirects,
    DomainWeb, DomainWebLinks, Download, Entitlement, EntitlementApikey,
    EntitlementPlan, EntitlementUsage, HostedDomains, Location, ProxyDetail, PubproxyDetail,
    Rwhois, SatelliteDetail, SmtpDetail, SshDetail, Standing, UserAgentVerdict, WebDetail, Whois,
};

// Members every answer carries that a type written out by hand before 2.16.0 lacks.
// They stay optional in these types, so such code still compiles; the client
// still refuses an answer without them.

// The seven flags an answer once carried on every plan. `is_bot`, the eighth, was already optional.
type HeldFlag = 'is_carrier' | 'is_satellite' | 'is_ssh' | 'is_smtp' | 'is_web' | 'is_dns_resolver'
    | 'is_bittorrent';

// The two objects a keyless answer no longer carries.
type HeldObject = 'company' | 'abuse';

/**
 * The wire's name for each flag a keyless answer no longer carries, by its `Result` name. Their public
 * types are held, so an absent one reads `false` until the next major; `raw` says which were sent.
 */
export const HELD_FLAGS: Readonly<Record<string, HeldFlag>> = {
    isCarrier: 'is_carrier', isSatellite: 'is_satellite', isSsh: 'is_ssh', isSmtp: 'is_smtp', isWeb: 'is_web',
    isDnsResolver: 'is_dns_resolver', isBittorrent: 'is_bittorrent',
};

/**
 * What an absent `company` or `abuse` reads as in a `Result`: the object with each member its type requires
 * empty, as a bogon's answer has them, a fresh one each time so no caller shares or alters another's.
 */
const EMPTY_OBJECTS: Readonly<Record<HeldObject, () => Company | AbuseContact>> = {
    company: () => ({ name: '', domain: '' }),
    abuse: () => ({ email: '' }),
};

/** Every member of a `Result` whose public type is held, by the name the wire gives it. */
export const HELD_MEMBERS: Readonly<Record<string, string>> = {
    ...HELD_FLAGS, ...Object.fromEntries(Object.keys(EMPTY_OBJECTS).map((member) => [member, member])),
};

/**
 * The network announcing an address. Every answer carries `country` and `rpki_status`. The spec makes
 * `type` a paid plan's, so an answer may lack it, and it stays a string in this type until the next major.
 */
export type Asn = Omit<WireAsn, 'type' | 'country' | 'rpki_status'> & Required<Pick<WireAsn, 'type'>>
    & Partial<Pick<WireAsn, 'country' | 'rpki_status'>>;

/**
 * A lookup's answer as it came off the wire. `is_bot`, the seven flags from `is_carrier` to
 * `is_bittorrent`, `company` and `abuse` are on a paid plan or a free key's full answers: the basics lack
 * all ten, though the seven flags and the two objects stay present in this type until the next major.
 */
export type LookupResponse = Omit<WireLookupResponse, 'asn' | 'is_bot' | HeldFlag | HeldObject> & { asn: Asn }
    & Partial<Pick<WireLookupResponse, 'is_bot'>> & Required<Pick<WireLookupResponse, HeldFlag | HeldObject>>;

/** An address the domain resolves to, and the network announcing it. */
export type DomainHost = Omit<WireDomainHost, 'asn'> & { asn: Asn };

/** A domain lookup's answer as it came off the wire. */
export type DomainLookupResponse = Omit<WireDomainLookupResponse, 'hosting'> & { hosting?: DomainHost[] };

/** What a license permits you to do with the data. `null` when there is none. */
export type LicenseType = Database['license_type'];

/**
 * @deprecated Use {@link DatabaseFormat}. Kept so existing imports keep
 * compiling; this brand's Java, .NET and Swift SDKs have always called it
 * `DatabaseFormat`, and so does every VPNDetection SDK.
 */
export type DatasetFormat = DatabaseFormat;

// The runtime halves of the three closed vocabularies above, for a caller that
// wants to validate or enumerate rather than switch. Each is TYPED by the
// generated union, so a value the spec does not define will not compile; that a
// value is MISSING is what the shared conformance corpus pins.
export const DATABASE_FORMATS: readonly DatabaseFormat[] = ['csvgz', 'mmdb'];

/** @deprecated Use {@link DATABASE_FORMATS}. */
export const DATASET_FORMATS: readonly DatabaseFormat[] = DATABASE_FORMATS;
export const STANDINGS: readonly Standing[] = ['licensed', 'expired', 'unlicensed'];
export const LICENSE_TYPES: readonly NonNullable<LicenseType>[] = [
    'evaluation', 'standard', 'redistribute',
];

/**
 * What a lookup answers about one address.
 *
 * An **optional** member is one your plan does not include. It never means "we
 * could not check", so `undefined` and `false` are genuinely different answers:
 * `undefined` is "not in your plan", `false` is "checked, and no". Use
 * `?? false` when you only care whether the address is flagged. The same holds
 * inside `location`, `asn`, `company` and `abuse`, whose paid members are
 * absent from the basics, `company` and `abuse` themselves included.
 *
 * A detail object that is present but empty (`{}`, and Web IP's `[]`) means the
 * flag above it is false. A populated one always carries every one of its keys.
 */
export interface Result {
    /** The address that was looked up, as parsed: `::ffff:a.b.c.d` answers as `a.b.c.d`. */
    ip: string;
    /** Reserved space, answered from the address alone. Such an address never reaches the network. */
    isBogon: boolean;

    isVpn?: boolean;
    isTor: boolean;
    isRelay: boolean;
    isResproxy?: boolean;
    isDcproxy?: boolean;
    isMobproxy?: boolean;
    isPubproxy?: boolean;
    isHosting?: boolean;
    isCdn?: boolean;
    isAnycast: boolean;
    /**
     * `isCarrier` to `isBittorrent` are the flags of Carrier IP, Satellite IP, SSH IP, SMTP IP, Web IP, DNS
     * Resolver IP and BitTorrent IP, on a paid plan or a free key's full answers. The basics do not send
     * them, and they read `false` there so code written when they did keeps working; they become optional
     * at the next major. `raw` has a member only when the API sent it, and a `blockCondition` on one an
     * answer lacks is reported as a plan gap.
     */
    isCarrier: boolean;
    isSatellite: boolean;
    isSsh: boolean;
    isSmtp: boolean;
    isWeb: boolean;
    isDnsResolver: boolean;
    isBittorrent: boolean;
    /**
     * In Bot IP: an automated client's address, such as a search engine's or an AI
     * company's crawler; `bot` says whose. On a paid plan or a free key's full answers, so it is
     * `undefined` on the basics.
     */
    isBot?: boolean;
    /**
     * On answers to a key on the free plan only: `false` while the organization's full answers
     * for the UTC day last, `true` once they are used and the answer has the basics.
     */
    trialExpired?: boolean;
    /**
     * On answers to a key on a paid plan only: `false` while the answer has every
     * field, `true` once the organization's overage cap is reached and the answer
     * has the basics. Lookups answered past the cap are not billed.
     */
    capReached?: boolean;

    vpn?: ClassDetail;
    tor: ClassDetail;
    relay: ClassDetail;
    resproxy?: ProxyDetail;
    dcproxy?: ProxyDetail;
    mobproxy?: ProxyDetail;
    pubproxy?: PubproxyDetail;
    hosting?: ClassDetail;
    cdn?: ClassDetail;
    carrier?: CarrierDetail;
    satellite?: SatelliteDetail;
    ssh?: SshDetail;
    smtp?: SmtpDetail;
    /** A row per port that answered, lowest first. */
    web?: WebDetail[];
    dnsResolver?: DnsResolverDetail;
    bittorrent?: BitTorrentDetail;
    /** Whose bot uses the address, what it does and whether its operator vouches for it. `{}` when `isBot` is false. */
    bot?: BotDetail;
    /** Only on an answer to a request that sent a user agent: the agent it names, and whether this address bears it out. */
    userAgent?: UserAgentVerdict;

    location: Location;
    asn: Asn;
    /**
     * Who uses the address. On a paid plan or a free key's full answers: the basics lack it, and it reads
     * `{ name: '', domain: '' }` there so code written when every answer had it keeps working; it becomes
     * optional at the next major. `raw` has it only when the API sent it, and a `blockCondition` naming a
     * member of it is reported as a plan gap, as `company`, when the answer lacks it.
     */
    company: Company;
    /** The name the address's reverse DNS (PTR) record points to, empty when it has none. */
    hostname: string;
    /**
     * Where to report abuse. On a paid plan or a free key's full answers, held like `company`: it reads
     * `{ email: '' }` when the answer lacks it.
     */
    abuse: AbuseContact;
    whois?: Whois;
    rwhois?: Rwhois;
    hostedDomains?: HostedDomains;

    /** The response exactly as it came off the wire, with its original names. */
    raw: LookupResponse;
}

/** What `lookupAsn` answers. An optional member is one your plan does not include, as on `Result`. */
export interface AsnResult {
    asn: number;
    name: string;
    country: string;
    registry: string;
    allocated: string;
    domain: string;
    type?: string;
    numIps?: number;
    numPrefixes4?: number;
    numPrefixes6?: number;
    rpkiValid?: number;
    rpkiInvalid?: number;
    rpkiNotFound?: number;
    whois?: { [key: string]: string };
    prefixes?: AsnPrefix[];
    /** Its rank in ASN Extended by customer cone, 1 the largest; `0` for an AS seen in no AS path. */
    rank?: number;
    tier1?: boolean;
    numUpstreams?: number;
    upstreams?: number[];
    numPeers?: number;
    peers?: number[];
    numDownstreams?: number;
    downstreams?: number[];
    hostedDomains?: AsnHostedDomains;
    trialExpired?: boolean;
    capReached?: boolean;
    /** The response exactly as it came off the wire, with its original names. */
    raw: AsnLookupResponse;
}

/** What `lookupDomain` answers. An optional member is one your plan does not include, as on `Result`. */
export interface DomainResult {
    domain: string;
    isRegistered: boolean;
    isDisposable?: boolean;
    hasA: boolean;
    hasAaaa: boolean;
    hasMx: boolean;
    hasNs: boolean;
    hasCname: boolean;
    dns?: DomainDns;
    ipRanges?: DomainIpRanges;
    /** `{}` when `isDisposable` is false. */
    disposable?: DisposableDetail;
    /** The network announcing each address in `dns.a`, then `dns.aaaa`. */
    hosting?: DomainHost[];
    /** The other registered domains on its first IPv4 address. */
    cohostedDomains?: CohostedDomains;
    /** What its home page said of itself, and the hosts it links to, when last read. */
    web?: DomainWeb;
    /** The registered domains whose home page redirects to it. */
    redirects?: DomainRedirects;
    /** The registered domains whose home page links to it. */
    backlinks?: DomainBacklinks;
    trialExpired?: boolean;
    capReached?: boolean;
    /** The response exactly as it came off the wire, with its original names. */
    raw: DomainLookupResponse;
}

// The one place the wire's snake_case becomes idiomatic camelCase. Every member
// is copied when its key is PRESENT rather than truthy, so a plan that includes a
// field and answers `false` keeps it, and a plan that does not include it stays
// undefined. A member the spec adds fails to compile here until it is named.
const RESULT_NAMES: Record<keyof LookupResponse, Exclude<keyof Result, 'raw'>> = {
    ip: 'ip', is_bogon: 'isBogon', is_vpn: 'isVpn', is_tor: 'isTor', is_relay: 'isRelay',
    is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy', is_pubproxy: 'isPubproxy',
    is_hosting: 'isHosting', is_cdn: 'isCdn', is_anycast: 'isAnycast', is_carrier: 'isCarrier',
    is_satellite: 'isSatellite', is_ssh: 'isSsh', is_smtp: 'isSmtp', is_web: 'isWeb',
    is_dns_resolver: 'isDnsResolver', is_bittorrent: 'isBittorrent', is_bot: 'isBot', trial_expired: 'trialExpired',
    cap_reached: 'capReached', bot: 'bot', user_agent: 'userAgent',
    vpn: 'vpn', tor: 'tor', relay: 'relay', resproxy: 'resproxy', dcproxy: 'dcproxy', mobproxy: 'mobproxy',
    pubproxy: 'pubproxy', hosting: 'hosting', cdn: 'cdn', carrier: 'carrier', satellite: 'satellite', ssh: 'ssh',
    smtp: 'smtp', web: 'web', dns_resolver: 'dnsResolver', bittorrent: 'bittorrent', location: 'location',
    asn: 'asn', company: 'company', hostname: 'hostname', abuse: 'abuse', whois: 'whois', rwhois: 'rwhois',
    hosted_domains: 'hostedDomains',
};

const ASN_RESULT_NAMES: Record<keyof AsnLookupResponse, Exclude<keyof AsnResult, 'raw'>> = {
    asn: 'asn', name: 'name', country: 'country', registry: 'registry', allocated: 'allocated', domain: 'domain',
    type: 'type', num_ips: 'numIps', num_prefixes4: 'numPrefixes4', num_prefixes6: 'numPrefixes6',
    rpki_valid: 'rpkiValid', rpki_invalid: 'rpkiInvalid', rpki_not_found: 'rpkiNotFound', whois: 'whois',
    prefixes: 'prefixes', rank: 'rank', tier1: 'tier1', num_upstreams: 'numUpstreams', upstreams: 'upstreams',
    num_peers: 'numPeers', peers: 'peers', num_downstreams: 'numDownstreams', downstreams: 'downstreams',
    hosted_domains: 'hostedDomains', trial_expired: 'trialExpired', cap_reached: 'capReached',
};

const DOMAIN_RESULT_NAMES: Record<keyof DomainLookupResponse, Exclude<keyof DomainResult, 'raw'>> = {
    domain: 'domain', is_registered: 'isRegistered', is_disposable: 'isDisposable', has_a: 'hasA',
    has_aaaa: 'hasAaaa', has_mx: 'hasMx', has_ns: 'hasNs', has_cname: 'hasCname', dns: 'dns',
    ip_ranges: 'ipRanges', disposable: 'disposable', hosting: 'hosting', cohosted_domains: 'cohostedDomains',
    web: 'web', redirects: 'redirects', backlinks: 'backlinks', trial_expired: 'trialExpired',
    cap_reached: 'capReached',
};

export function toResult(body: LookupResponse): Result {
    const result = renamed<LookupResponse, Result>(body, RESULT_NAMES);
    const held = result as unknown as Record<string, unknown>;
    // Held at their public type: an answer without one reads as the type's empty value, false for a flag,
    // as the basics did before they lacked it.
    for (const member of Object.keys(HELD_FLAGS)) {
        held[member] ??= false;
    }
    for (const [member, empty] of Object.entries(EMPTY_OBJECTS)) {
        held[member] ??= empty();
    }
    return result;
}

export function toAsnResult(body: AsnLookupResponse): AsnResult {
    return renamed(body, ASN_RESULT_NAMES);
}

export function toDomainResult(body: DomainLookupResponse): DomainResult {
    return renamed(body, DOMAIN_RESULT_NAMES);
}

function renamed<W extends object, R extends { raw: W }>(body: W, names: Record<keyof W, string>): R {
    const out: Record<string, unknown> = {};
    for (const [from, to] of Object.entries<string>(names)) {
        if (from in body && body[from as keyof W] !== undefined) {
            out[to] = body[from as keyof W];
        }
    }
    out['raw'] = body;
    return out as R;
}
