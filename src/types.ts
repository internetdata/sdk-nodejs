import type {
    AbuseContact, Asn as WireAsn, AsnHostedDomains, AsnLookupResponse, AsnPrefix, BitTorrentDetail, BotDetail,
    CarrierDetail, ClassDetail, Company,
    Database, DatabaseFormat, DatabaseMetadata, DatabaseMetadataColumn, DatabaseVersion, DbChecksums,
    CohostedDomains, DisposableDetail, DnsAddressRecord, DnsCnameRecord, DnsMxRecord, DnsNsRecord, DnsResolverDetail,
    DomainBacklinks, DomainCompany, DomainDns, DomainHost as WireDomainHost, DomainIpRange, DomainIpRanges,
    DomainIpRangesDomain, DomainLookupResponse as WireDomainLookupResponse, DomainRedirects, DomainReverseIp,
    DomainReverseMx, DomainReverseNs, DomainWeb, DomainWebLinks, Download, Entitlement, EntitlementApikey,
    EntitlementPlan, EntitlementUsage, HostedDomains, IspproxyDetail, Location, LookupResponse as WireLookupResponse,
    PlaceDetail, ProxyDetail, PubproxyDetail, ReverseAsn, ReverseIp, Rwhois, SatelliteDetail, SmtpDetail, SshDetail,
    Standing, UserAgentVerdict, WebDetail, Whois,
} from './generated/types.gen.js';

export type {
    AbuseContact, AsnHostedDomains, AsnLookupResponse, AsnPrefix, BitTorrentDetail, BotDetail, CarrierDetail,
    ClassDetail, Company,
    Database, DatabaseFormat, DatabaseMetadata, DatabaseMetadataColumn, DatabaseVersion, DbChecksums,
    CohostedDomains, DisposableDetail, DnsAddressRecord, DnsCnameRecord, DnsMxRecord, DnsNsRecord, DnsResolverDetail,
    DomainBacklinks, DomainCompany, DomainDns, DomainIpRange, DomainIpRanges, DomainIpRangesDomain, DomainRedirects,
    DomainReverseIp, DomainReverseMx, DomainReverseNs, DomainWeb, DomainWebLinks, Download, Entitlement,
    EntitlementApikey, EntitlementPlan, EntitlementUsage, HostedDomains, IspproxyDetail, Location, PlaceDetail,
    ProxyDetail, PubproxyDetail, ReverseAsn, ReverseIp, Rwhois, SatelliteDetail, SmtpDetail, SshDetail, Standing,
    UserAgentVerdict, WebDetail, Whois,
};

/**
 * The network announcing an address. Every answer carries `country` and `rpki_status`, and they stay
 * optional here so a value built by hand compiles. The spec makes `type` a paid plan's, so the basics lack it.
 */
export type Asn = Omit<WireAsn, 'country' | 'rpki_status'> & Partial<Pick<WireAsn, 'country' | 'rpki_status'>>;

/**
 * A lookup's answer as it came off the wire. `is_bot`, the seven flags from `is_carrier` to
 * `is_bittorrent`, `company` and `abuse` are on a paid plan that includes them: a free key's answers
 * lack all ten.
 */
export type LookupResponse = Omit<WireLookupResponse, 'asn'> & { asn: Asn };

/** An address the domain resolves to, and the network announcing it. */
export type DomainHost = Omit<WireDomainHost, 'asn'> & { asn: Asn };

/** A domain lookup's answer as it came off the wire. */
export type DomainLookupResponse = Omit<WireDomainLookupResponse, 'hosting'> & { hosting?: DomainHost[] };

/** What a license permits you to do with the data. `null` when there is none. */
export type LicenseType = Database['license_type'];

// The runtime halves of the three closed vocabularies above, for a caller that
// wants to validate or enumerate rather than switch. Each is TYPED by the
// generated union, so a value the spec does not define will not compile; that a
// value is MISSING is what the shared conformance corpus pins.
export const DATABASE_FORMATS: readonly DatabaseFormat[] = ['csvgz', 'mmdb'];
export const STANDINGS: readonly Standing[] = ['licensed', 'expired', 'unlicensed'];
export const LICENSE_TYPES: readonly NonNullable<LicenseType>[] = [
    'evaluation', 'standard', 'redistribute',
];

/**
 * What a lookup answers about one address.
 *
 * An **optional** member is one your plan does not include. It
 * never means "we could not check", so `undefined` and `false` are genuinely different answers: `undefined`
 * is "not in this answer", `false` is "checked, and no". Use `?? false` when you only care whether the
 * address is flagged. The same holds inside `location`, `asn`, `company` and `abuse`, whose paid members are
 * absent on a free key, `company` and `abuse` themselves included.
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
    /**
     * An ISP proxy: a proxy server in a datacenter, on address space an internet service provider registers or
     * announces, so you can treat it apart from a datacenter proxy. On a paid plan, so it is `undefined` on a free
     * key's answers; `ispproxy` says whose.
     */
    isIspproxy?: boolean;
    isPubproxy?: boolean;
    isHosting?: boolean;
    isCdn?: boolean;
    isAnycast: boolean;
    /**
     * `isCarrier` to `isBittorrent` are the flags of Carrier IP, Satellite IP, SSH IP, SMTP IP, Web IP, DNS
     * Resolver IP and BitTorrent IP, on a paid plan. A free key's answers do not carry
     * them, and they read `undefined` there. `raw` has a member only when the API sent it, and a
     * `blockCondition` on one an answer lacks is reported as a plan gap.
     */
    isCarrier?: boolean;
    isSatellite?: boolean;
    isSsh?: boolean;
    isSmtp?: boolean;
    isWeb?: boolean;
    isDnsResolver?: boolean;
    isBittorrent?: boolean;
    /**
     * In Bot IP: an automated client's address, such as a search engine's or an AI
     * company's crawler; `bot` says whose. On a paid plan, so it is
     * `undefined` on a free key's answers.
     */
    isBot?: boolean;
    /**
     * In IP Place: the address's range serves a place, such as an airport, a hotel or a campus; `place` says
     * which. On a paid plan, so it is `undefined` on a free key's answers.
     */
    isPlace?: boolean;
    /**
     * On every answer, `false`: a key past its organization's quota, or a paid key's overage cap, is
     * refused with a 429 rather than answered, and the member stays for the clients that read it. A `true`
     * answer would raise `quota_exceeded` (a `CappedAnswerError`) and carry it as `result`.
     */
    capReached?: boolean;

    vpn?: ClassDetail;
    tor: ClassDetail;
    relay: ClassDetail;
    resproxy?: ProxyDetail;
    dcproxy?: ProxyDetail;
    mobproxy?: ProxyDetail;
    /** Whose ISP proxy it is and how sure the listing is. `{}` when `isIspproxy` is false. */
    ispproxy?: IspproxyDetail;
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
    /**
     * What the range serves: its category, name, brand, city, region, country, an airport's IATA code and how
     * sure the match is, with the place's `latitude` and `longitude` where the plan includes them, `null` for a
     * place that moves, and `coord_precision`, what that point is of. `{}` when `isPlace` is false.
     */
    place?: PlaceDetail;
    /** Only on an answer to a request that sent a user agent: the agent it names, and whether this address bears it out. */
    userAgent?: UserAgentVerdict;

    location: Location;
    asn: Asn;
    /**
     * Who uses the address. On a paid plan that includes it: a free key's answers lack it, and it reads
     * `undefined` there. `raw` has it only when the API sent it, and a `blockCondition` naming a member of it
     * is reported as a plan gap, as `company`, when the answer lacks it.
     */
    company?: Company;
    /** The name the address's reverse DNS (PTR) record points to, empty when it has none. */
    hostname: string;
    /** Where to report abuse. On a paid plan that includes it, `undefined` on a free key's answers. */
    abuse?: AbuseContact;
    whois?: Whois;
    rwhois?: Rwhois;
    /** The registered domains resolving to the address, how many and the 10 most popular: on a paid plan that includes it. */
    reverseIp?: ReverseIp;
    /** @deprecated `reverseIp` under its former name, the same object, served until the next major version. */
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
    /** The registered domains the AS hosts, how many and the 10 most popular: on a paid plan that includes it. */
    reverseAsn?: ReverseAsn;
    /** @deprecated `reverseAsn` under its former name, the same object, served until the next major version. */
    hostedDomains?: AsnHostedDomains;
    /**
     * `true` only on an answer the call raised as `quota_exceeded` (a `CappedAnswerError`), carrying it as
     * `result`.
     */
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
    reverseIp?: DomainReverseIp;
    /** @deprecated `reverseIp` under its former name, the same object, served until the next major version. */
    cohostedDomains?: CohostedDomains;
    /** The registered domains naming it their nameserver. */
    reverseNs?: DomainReverseNs;
    /** The registered domains naming it their mail server. */
    reverseMx?: DomainReverseMx;
    /** The company IP Company names by the domain, every member `''` when it names none. */
    company?: DomainCompany;
    /** What its home page said of itself, and the hosts it links to, when last read. */
    web?: DomainWeb;
    /** The registered domains whose home page redirects to it. */
    redirects?: DomainRedirects;
    /** The registered domains whose home page links to it. */
    backlinks?: DomainBacklinks;
    /**
     * `true` only on an answer the call raised as `quota_exceeded` (a `CappedAnswerError`), carrying it as
     * `result`.
     */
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
    is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy', is_ispproxy: 'isIspproxy',
    is_pubproxy: 'isPubproxy', is_hosting: 'isHosting', is_cdn: 'isCdn', is_anycast: 'isAnycast',
    is_carrier: 'isCarrier', is_satellite: 'isSatellite', is_ssh: 'isSsh', is_smtp: 'isSmtp', is_web: 'isWeb',
    is_dns_resolver: 'isDnsResolver', is_bittorrent: 'isBittorrent', is_bot: 'isBot', is_place: 'isPlace',
    cap_reached: 'capReached', bot: 'bot', place: 'place', user_agent: 'userAgent',
    vpn: 'vpn', tor: 'tor', relay: 'relay', resproxy: 'resproxy', dcproxy: 'dcproxy', mobproxy: 'mobproxy',
    ispproxy: 'ispproxy', pubproxy: 'pubproxy', hosting: 'hosting', cdn: 'cdn', carrier: 'carrier',
    satellite: 'satellite', ssh: 'ssh', smtp: 'smtp', web: 'web', dns_resolver: 'dnsResolver',
    bittorrent: 'bittorrent', location: 'location', asn: 'asn', company: 'company', hostname: 'hostname',
    abuse: 'abuse', whois: 'whois', rwhois: 'rwhois', reverse_ip: 'reverseIp', hosted_domains: 'hostedDomains',
};

const ASN_RESULT_NAMES: Record<keyof AsnLookupResponse, Exclude<keyof AsnResult, 'raw'>> = {
    asn: 'asn', name: 'name', country: 'country', registry: 'registry', allocated: 'allocated', domain: 'domain',
    type: 'type', num_ips: 'numIps', num_prefixes4: 'numPrefixes4', num_prefixes6: 'numPrefixes6',
    rpki_valid: 'rpkiValid', rpki_invalid: 'rpkiInvalid', rpki_not_found: 'rpkiNotFound', whois: 'whois',
    prefixes: 'prefixes', rank: 'rank', tier1: 'tier1', num_upstreams: 'numUpstreams', upstreams: 'upstreams',
    num_peers: 'numPeers', peers: 'peers', num_downstreams: 'numDownstreams', downstreams: 'downstreams',
    reverse_asn: 'reverseAsn', hosted_domains: 'hostedDomains', cap_reached: 'capReached',
};

const DOMAIN_RESULT_NAMES: Record<keyof DomainLookupResponse, Exclude<keyof DomainResult, 'raw'>> = {
    domain: 'domain', is_registered: 'isRegistered', is_disposable: 'isDisposable', has_a: 'hasA',
    has_aaaa: 'hasAaaa', has_mx: 'hasMx', has_ns: 'hasNs', has_cname: 'hasCname', dns: 'dns',
    ip_ranges: 'ipRanges', disposable: 'disposable', hosting: 'hosting', reverse_ip: 'reverseIp',
    cohosted_domains: 'cohostedDomains', reverse_ns: 'reverseNs', reverse_mx: 'reverseMx', company: 'company',
    web: 'web', redirects: 'redirects', backlinks: 'backlinks', cap_reached: 'capReached',
};

export function toResult(body: LookupResponse): Result {
    return renamed<LookupResponse, Result>(body, RESULT_NAMES);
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
