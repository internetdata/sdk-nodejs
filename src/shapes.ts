// The members each answer must carry before the client hands it back: every one
// the spec requires and never sends as null, the rule go 2.6.1 holds to and
// checked against the real API. The test reads them against the generated
// types, so a member the spec adds fails the suite until it is here.

import { hasMembers } from './transport.js';

export const LOOKUP_MEMBERS = [
    'ip', 'is_bogon', 'is_tor', 'is_relay', 'is_anycast', 'tor', 'relay', 'location', 'asn', 'hostname',
] as const;
export const WEB_DETAIL_MEMBERS = [
    'port', 'tls_ok', 'session_ok', 'status_code', 'server', 'location', 'title', 'cert_subject_cn',
    'cert_subject_o', 'cert_issuer_dn', 'cert_browser_trusted', 'tls_version', 'first_seen', 'last_seen',
] as const;
export const LOCATION_MEMBERS = [
    'continent', 'continent_name', 'country', 'country_name', 'timezone', 'currency_code', 'currency_name',
    'currency_symbol', 'flag_emoji', 'flag_unicode',
] as const;
export const ASN_MEMBERS = ['asn', 'name', 'domain', 'prefix', 'country', 'rpki_status'] as const;
export const USER_AGENT_VERDICT_MEMBERS = ['agent', 'kind', 'verdict'] as const;
export const COMPANY_MEMBERS = ['name', 'domain'] as const;
export const ABUSE_CONTACT_MEMBERS = ['email'] as const;
export const WHOIS_MEMBERS = [
    'id', 'name', 'org', 'country', 'status', 'source', 'domain', 'abuse_email', 'asn',
] as const;
export const RWHOIS_MEMBERS = ['id', 'name', 'country', 'source', 'domain', 'abuse_email'] as const;
export const REVERSE_IP_MEMBERS = ['total'] as const;
export const REVERSE_ASN_MEMBERS = ['total'] as const;
export const HOSTED_DOMAINS_MEMBERS = ['total'] as const;
export const ASN_LOOKUP_MEMBERS = ['asn', 'name', 'country', 'registry', 'allocated', 'domain'] as const;
export const ASN_PREFIX_MEMBERS = [
    'prefix', 'peer_count', 'rpki_status', 'first_seen', 'country', 'size', 'other_origins',
] as const;
export const DOMAIN_LOOKUP_MEMBERS = [
    'domain', 'is_registered', 'has_a', 'has_aaaa', 'has_mx', 'has_ns', 'has_cname',
] as const;
export const DOMAIN_DNS_MEMBERS = ['a', 'aaaa', 'mx', 'ns', 'cname'] as const;
export const DNS_ADDRESS_RECORD_MEMBERS = ['ip', 'last_seen'] as const;
export const DNS_MX_RECORD_MEMBERS = ['priority', 'host', 'last_seen'] as const;
export const DNS_NS_RECORD_MEMBERS = ['host', 'last_seen'] as const;
export const DNS_CNAME_RECORD_MEMBERS = ['target', 'last_seen'] as const;
export const DOMAIN_IP_RANGES_MEMBERS = ['domain', 'redirects_to', 'total', 'ipv4', 'ranges'] as const;
export const DOMAIN_IP_RANGES_DOMAIN_MEMBERS = ['domain', 'total', 'ipv4'] as const;
export const DOMAIN_IP_RANGE_MEMBERS = ['range', 'name', 'country'] as const;
export const DOMAIN_HOST_MEMBERS = ['ip', 'asn'] as const;
export const DOMAIN_REVERSE_IP_MEMBERS = ['ip', 'total', 'domains'] as const;
export const COHOSTED_DOMAINS_MEMBERS = ['ip', 'total', 'domains'] as const;
export const DOMAIN_REVERSE_NS_MEMBERS = ['total', 'domains'] as const;
export const DOMAIN_REVERSE_MX_MEMBERS = ['total', 'domains'] as const;
export const DOMAIN_COMPANY_MEMBERS = ['name', 'domain', 'type', 'country'] as const;
export const DOMAIN_WEB_MEMBERS = ['url', 'title', 'description', 'last_seen', 'links'] as const;
export const DOMAIN_WEB_LINKS_MEMBERS = ['total', 'hosts'] as const;
export const DOMAIN_REDIRECTS_MEMBERS = ['total', 'domains'] as const;
export const DOMAIN_BACKLINKS_MEMBERS = ['total', 'domains'] as const;
export const BATCH_MEMBERS = ['results', 'errors'] as const;
export const BATCH_ERROR_MEMBERS = ['status', 'error'] as const;
export const ENTITLEMENT_MEMBERS = ['org_id', 'apikey', 'plan', 'usage'] as const;
export const ENTITLEMENT_APIKEY_MEMBERS = ['id', 'allowed_cidrs'] as const;
export const ENTITLEMENT_PLAN_MEMBERS = ['key', 'name', 'tier'] as const;
export const ENTITLEMENT_USAGE_MEMBERS = ['requests', 'quota', 'window_start', 'window_end'] as const;

export const DATABASE_MEMBERS = ['base', 'name', 'summary', 'standing', 'open', 'versions'] as const;
export const DATABASE_VERSION_MEMBERS = ['id', 'version', 'summary', 'formats'] as const;
export const DATABASE_METADATA_MEMBERS = ['id', 'updated', 'entries', 'schema', 'size'] as const;
export const DB_CHECKSUMS_MEMBERS = ['md5', 'sha1', 'sha256', 'sha512'] as const;
// `checksums` hands back the digests alone, so through 2.7.3 nothing read `id` or
// `format`, and an answer without either came back as whole (measured 2026-10-23).
export const CHECKSUM_ANSWER_MEMBERS = ['id', 'format', 'checksums'] as const;
export const DOWNLOAD_MEMBERS = ['dataset_id', 'format', 'outcome', 'sample', 'open', 'created'] as const;

// Every member's type, the nullable and optional ones included. Through 2.5.4
// only presence was checked, so a version served as "3" came back as that
// string where a number is promised (read 2026-10-16). Only a member the spec
// makes nullable, listed in a `*_NULLABLE` below, may be null: through 3.8.1
// any member the spec did not require could be, though no type says so.
//
// A `date` or `date-time` member is RFC 3339's, on a day that exists. Through
// 2.7.4 one was checked as a string alone, so `x`, `tomorrow`, 30 February, 24:00,
// a time with no offset, `+0500` and a date alone where a date-time is due all came
// back as served (measured 2026-10-28). The test holds these kinds to the spec's
// `format`, which the lookups' first and last seen days carry from 2.17.0.
export type Kind = 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array' | 'date' | 'date-time';

const FLAG: Kind = 'boolean';

export const LOOKUP_TYPES: Record<string, Kind> = {
    ip: 'string', is_bogon: FLAG, is_vpn: FLAG, is_tor: FLAG, is_relay: FLAG, is_resproxy: FLAG, is_dcproxy: FLAG,
    is_mobproxy: FLAG, is_ispproxy: FLAG, is_pubproxy: FLAG, is_hosting: FLAG, is_cdn: FLAG, is_anycast: FLAG,
    is_carrier: FLAG, is_satellite: FLAG, is_ssh: FLAG, is_smtp: FLAG, is_web: FLAG, is_dns_resolver: FLAG,
    is_bittorrent: FLAG, is_bot: FLAG, is_place: FLAG, bot: 'object', place: 'object', user_agent: 'object',
    vpn: 'object', tor: 'object', relay: 'object', resproxy: 'object', dcproxy: 'object', mobproxy: 'object',
    ispproxy: 'object', pubproxy: 'object', hosting: 'object', cdn: 'object', carrier: 'object', satellite: 'object',
    ssh: 'object', smtp: 'object', web: 'array', dns_resolver: 'object', bittorrent: 'object', location: 'object',
    asn: 'object', company: 'object', hostname: 'string', abuse: 'object', whois: 'object', rwhois: 'object',
    reverse_ip: 'object', hosted_domains: 'object', cap_reached: FLAG,
};
export const CLASS_DETAIL_TYPES: Record<string, Kind> = {
    provider: 'string', provider_name: 'string', confidence: 'string', last_seen: 'date',
};
// `match` is a closed list in the spec, read as a string so a value added later comes back as served.
export const PROXY_DETAIL_TYPES: Record<string, Kind> = {
    match: 'string', provider: 'string', provider_name: 'string', first_seen: 'date', last_seen: 'date', hits: 'integer',
    hits_days_pct: 'integer', providers_num: 'integer',
};
// `confidence` is a closed list in the spec, read as a string so a value added later comes back as served.
export const ISPPROXY_DETAIL_TYPES: Record<string, Kind> = {
    provider: 'string', provider_name: 'string', first_seen: 'date', last_seen: 'date', confidence: 'string',
};
export const PUBPROXY_DETAIL_TYPES: Record<string, Kind> = {
    entry: 'boolean', exit: 'boolean', protocols: 'array', num_ports: 'integer', num_proxies: 'integer',
    last_seen: 'date', last_usable: 'string',
};
export const BOT_DETAIL_TYPES: Record<string, Kind> = {
    provider: 'string', provider_name: 'string', agents: 'array', categories: 'array', verified: 'boolean',
    identity: 'string', verified_by: 'string', confidence: 'string', first_seen: 'date', last_seen: 'date',
};
// A place that moves has no point: its `latitude` and `longitude` are null.
export const PLACE_DETAIL_NULLABLE = ['latitude', 'longitude'] as const;
export const PLACE_DETAIL_TYPES: Record<string, Kind> = {
    category: 'string', name: 'string', brand: 'string', latitude: 'number', longitude: 'number', city: 'string',
    country: 'string', iata: 'string', confidence: 'string', region: 'string', coord_precision: 'string',
};
// `verdict` is a closed list in the spec, read as a string so a value added later comes back as served.
export const USER_AGENT_VERDICT_TYPES: Record<string, Kind> = { agent: 'string', kind: 'string', verdict: 'string' };
export const CARRIER_DETAIL_TYPES: Record<string, Kind> = {
    name: 'string', mcc: 'string', mnc: 'string', country: 'string', confidence: 'string',
};
export const SATELLITE_DETAIL_TYPES: Record<string, Kind> = {
    provider: 'string', provider_name: 'string', orbit: 'string', segment: 'string', country: 'string',
    asn: 'integer', confidence: 'string',
};
export const SSH_DETAIL_TYPES: Record<string, Kind> = {
    port: 'integer', banner: 'string', host_key_fp: 'string', session_ok: 'boolean', first_seen: 'date',
    last_seen: 'date',
};
export const SMTP_DETAIL_TYPES: Record<string, Kind> = {
    port: 'integer', banner: 'string', session_ok: 'boolean', first_seen: 'date', last_seen: 'date',
};
export const WEB_DETAIL_TYPES: Record<string, Kind> = {
    port: 'integer', tls_ok: 'boolean', session_ok: 'boolean', status_code: 'integer', server: 'string',
    location: 'string', title: 'string', cert_subject_cn: 'string', cert_subject_o: 'string',
    cert_issuer_dn: 'string', cert_browser_trusted: 'boolean', tls_version: 'string', first_seen: 'date',
    last_seen: 'date',
};
export const DNS_RESOLVER_DETAIL_TYPES: Record<string, Kind> = {
    port: 'integer', recursion_available: 'boolean', rcode: 'integer', answer_correct: 'boolean',
    first_seen: 'date', last_seen: 'date',
};
export const BITTORRENT_DETAIL_TYPES: Record<string, Kind> = {
    verified: 'boolean', id_matches_ip: 'boolean', first_seen: 'date', last_seen: 'date',
    last_reachable: 'string', days_seen: 'integer', num_ports: 'integer', peak_num_ports: 'integer',
    indexer: 'boolean', clients: 'array',
};
export const LOCATION_TYPES: Record<string, Kind> = {
    ...Object.fromEntries(LOCATION_MEMBERS.map((m) => [m, 'string'] as const)),
    region: 'string', region_code: 'string', city: 'string', postal_code: 'string', latitude: 'number',
    longitude: 'number', accuracy_radius: 'integer', geoname_id: 'string', dma_code: 'string',
    last_changed: 'string',
};
export const ASN_TYPES: Record<string, Kind> = {
    asn: 'integer', name: 'string', domain: 'string', type: 'string', prefix: 'string', country: 'string',
    rpki_status: 'string',
};
export const COMPANY_TYPES: Record<string, Kind> = {
    name: 'string', domain: 'string', type: 'string', country: 'string',
};
export const ABUSE_CONTACT_TYPES: Record<string, Kind> = {
    email: 'string', name: 'string', phone: 'string', address: 'string', country: 'string', network: 'string',
    validated: 'boolean', unvalidated_since: 'string',
};
export const WHOIS_TYPES: Record<string, Kind> = {
    id: 'string', name: 'string', org: 'string', country: 'string', status: 'string', source: 'string',
    domain: 'string', abuse_email: 'string', asn: 'integer',
};
export const RWHOIS_TYPES: Record<string, Kind> = {
    id: 'string', name: 'string', country: 'string', source: 'string', domain: 'string', abuse_email: 'string',
};
export const REVERSE_IP_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const REVERSE_ASN_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const HOSTED_DOMAINS_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const ASN_LOOKUP_TYPES: Record<string, Kind> = {
    asn: 'integer', name: 'string', country: 'string', registry: 'string', allocated: 'string', domain: 'string',
    type: 'string', num_ips: 'integer', num_prefixes4: 'integer', num_prefixes6: 'integer', rpki_valid: 'integer',
    rpki_invalid: 'integer', rpki_not_found: 'integer', whois: 'object', prefixes: 'array', rank: 'integer',
    tier1: FLAG, num_upstreams: 'integer', upstreams: 'array', num_peers: 'integer', peers: 'array',
    num_downstreams: 'integer', downstreams: 'array', reverse_asn: 'object', hosted_domains: 'object',
    cap_reached: FLAG,
};
export const ASN_PREFIX_TYPES: Record<string, Kind> = {
    prefix: 'string', peer_count: 'integer', rpki_status: 'string', first_seen: 'date', country: 'string',
    size: 'integer', other_origins: 'array',
};
export const DOMAIN_LOOKUP_TYPES: Record<string, Kind> = {
    domain: 'string', is_registered: FLAG, is_disposable: FLAG, has_a: FLAG, has_aaaa: FLAG, has_mx: FLAG,
    has_ns: FLAG, has_cname: FLAG, dns: 'object', ip_ranges: 'object', disposable: 'object', hosting: 'array',
    reverse_ip: 'object', cohosted_domains: 'object', reverse_ns: 'object', reverse_mx: 'object', company: 'object',
    web: 'object', redirects: 'object', backlinks: 'object', cap_reached: FLAG,
};
export const DOMAIN_DNS_TYPES: Record<string, Kind> = {
    a: 'array', aaaa: 'array', mx: 'array', ns: 'array', cname: 'array',
};
export const DNS_ADDRESS_RECORD_TYPES: Record<string, Kind> = { ip: 'string', last_seen: 'date' };
export const DNS_MX_RECORD_TYPES: Record<string, Kind> = {
    priority: 'integer', host: 'string', last_seen: 'date',
};
export const DNS_NS_RECORD_TYPES: Record<string, Kind> = { host: 'string', last_seen: 'date' };
export const DNS_CNAME_RECORD_TYPES: Record<string, Kind> = { target: 'string', last_seen: 'date' };
export const DOMAIN_IP_RANGES_TYPES: Record<string, Kind> = {
    domain: 'string', redirects_to: 'string', total: 'integer', ipv4: 'integer', domains: 'array', ranges: 'array',
};
export const DOMAIN_IP_RANGES_DOMAIN_TYPES: Record<string, Kind> = {
    domain: 'string', total: 'integer', ipv4: 'integer',
};
export const DOMAIN_IP_RANGE_TYPES: Record<string, Kind> = {
    range: 'string', name: 'string', country: 'string', domain: 'string',
};
export const DOMAIN_HOST_TYPES: Record<string, Kind> = { ip: 'string', asn: 'object' };
export const DOMAIN_REVERSE_IP_TYPES: Record<string, Kind> = { ip: 'string', total: 'integer', domains: 'array' };
export const COHOSTED_DOMAINS_TYPES: Record<string, Kind> = { ip: 'string', total: 'integer', domains: 'array' };
export const DOMAIN_REVERSE_NS_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const DOMAIN_REVERSE_MX_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const DOMAIN_COMPANY_TYPES: Record<string, Kind> = {
    name: 'string', domain: 'string', type: 'string', country: 'string',
};
export const DOMAIN_WEB_TYPES: Record<string, Kind> = {
    url: 'string', title: 'string', description: 'string', last_seen: 'string', links: 'object',
};
export const DOMAIN_WEB_LINKS_TYPES: Record<string, Kind> = { total: 'integer', hosts: 'array' };
export const DOMAIN_REDIRECTS_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const DOMAIN_BACKLINKS_TYPES: Record<string, Kind> = { total: 'integer', domains: 'array' };
export const DISPOSABLE_DETAIL_TYPES: Record<string, Kind> = {
    confidence: 'string', providers: 'array', first_seen: 'date', last_seen: 'date',
};
export const BATCH_ERROR_TYPES: Record<string, Kind> = { status: 'integer', error: 'string' };
export const ENTITLEMENT_TYPES: Record<string, Kind> = {
    org_id: 'string', apikey: 'object', plan: 'object', usage: 'object',
};
export const ENTITLEMENT_APIKEY_NULLABLE = ['expires'] as const;
export const ENTITLEMENT_APIKEY_TYPES: Record<string, Kind> = {
    id: 'string', expires: 'date-time', allowed_cidrs: 'array',
};
export const ENTITLEMENT_PLAN_TYPES: Record<string, Kind> = { key: 'string', name: 'string', tier: 'string' };
export const ENTITLEMENT_USAGE_NULLABLE = ['hard_limit'] as const;
export const ENTITLEMENT_USAGE_TYPES: Record<string, Kind> = {
    requests: 'integer', quota: 'integer', hard_limit: 'integer', window_start: 'date-time',
    window_end: 'date-time',
};

export const DATABASE_NULLABLE = ['license_type', 'starts', 'expires', 'renews_at', 'notice_due_at'] as const;
export const DATABASE_TYPES: Record<string, Kind> = {
    base: 'string', name: 'string', summary: 'string', standing: 'string', open: 'boolean',
    license_type: 'string', starts: 'date-time', expires: 'date-time', renews_at: 'date-time', notice_due_at: 'date-time',
    versions: 'array',
};
export const DATABASE_VERSION_TYPES: Record<string, Kind> = {
    id: 'string', version: 'integer', summary: 'string', formats: 'array', sample_formats: 'array',
};
export const DATABASE_METADATA_TYPES: Record<string, Kind> = {
    id: 'string', update_freq: 'string', updated: 'date', entries: 'integer', schema: 'object',
    sample: 'object', size: 'object', sample_size: 'object', sample_entries: 'integer',
};
export const COLUMN_TYPES: Record<string, Kind> = { name: 'string', type: 'string', description: 'string' };
export const DOWNLOAD_NULLABLE = ['bytes', 'http_status', 'apikey_id', 'client_ip', 'user_agent'] as const;
export const DOWNLOAD_TYPES: Record<string, Kind> = {
    dataset_id: 'string', format: 'string', outcome: 'string', sample: 'boolean', open: 'boolean',
    bytes: 'integer', http_status: 'integer', apikey_id: 'string', client_ip: 'string', user_agent: 'string',
    created: 'date-time',
};

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isKind(value: unknown, kind: Kind): boolean {
    switch (kind) {
        case 'string': return typeof value === 'string';
        case 'integer': return Number.isInteger(value);
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'boolean': return typeof value === 'boolean';
        case 'object': return isObject(value);
        case 'array': return Array.isArray(value);
        case 'date': return typeof value === 'string' && isFullDate(value);
        case 'date-time': return typeof value === 'string' && isDateTime(value);
    }
}

const FULL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|[+-](\d{2}):(\d{2}))$/;

/** RFC 3339's `full-date`, naming a day its month has. */
function isFullDate(value: string): boolean {
    const m = FULL_DATE.exec(value);
    return m !== null && isDay(m[1]!, m[2]!, m[3]!);
}

/**
 * RFC 3339's `date-time`, its lowercase `t` and `z` included, with an hour below 24,
 * a minute and a second below 60 and an offset of at most 23:59.
 */
function isDateTime(value: string): boolean {
    const m = DATE_TIME.exec(value);
    return m !== null && isDay(m[1]!, m[2]!, m[3]!) && Number(m[4]) < 24 && Number(m[5]) < 60 && Number(m[6]) < 60
        && (m[7] === undefined || (Number(m[7]) < 24 && Number(m[8]) < 60));
}

// setUTCFullYear rather than Date.UTC, which reads a year below 100 as 19xx.
function isDay(year: string, month: string, day: string): boolean {
    const date = new Date(0);
    date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
    return date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1
        && date.getUTCDate() === Number(day);
}

function typed(
    value: unknown, required: readonly string[], types: Record<string, Kind>, nullable: readonly string[] = [],
): value is Record<string, unknown> {
    return hasMembers(value, required) && Object.entries(types).every(([member, kind]) => {
        const v = value[member];
        if (v === null) {
            return nullable.includes(member);
        }
        return v === undefined ? !required.includes(member) : isKind(v, kind);
    });
}

function every(value: unknown, valid: (entry: unknown) => boolean): boolean {
    return Array.isArray(value) && value.every(valid);
}

function isString(value: unknown): boolean {
    return typeof value === 'string';
}

function values(value: unknown, valid: (entry: unknown) => boolean): boolean {
    return isObject(value) && Object.values(value).every(valid);
}

/** An optional member: absent, or valid. The spec makes no detail, list or map nullable. */
function optional(value: unknown, valid: (value: unknown) => boolean): boolean {
    return value === undefined || valid(value);
}

function lists(value: unknown, member: string, valid: (entry: unknown) => boolean): boolean {
    return optional((value as Record<string, unknown>)[member], (list) => every(list, valid));
}

const DETAILS: [string, Record<string, Kind>, (readonly string[])?][] = [
    ['vpn', CLASS_DETAIL_TYPES], ['tor', CLASS_DETAIL_TYPES], ['relay', CLASS_DETAIL_TYPES],
    ['resproxy', PROXY_DETAIL_TYPES], ['dcproxy', PROXY_DETAIL_TYPES], ['mobproxy', PROXY_DETAIL_TYPES],
    ['ispproxy', ISPPROXY_DETAIL_TYPES],
    ['pubproxy', PUBPROXY_DETAIL_TYPES], ['hosting', CLASS_DETAIL_TYPES], ['cdn', CLASS_DETAIL_TYPES],
    ['carrier', CARRIER_DETAIL_TYPES], ['satellite', SATELLITE_DETAIL_TYPES], ['ssh', SSH_DETAIL_TYPES],
    ['smtp', SMTP_DETAIL_TYPES], ['dns_resolver', DNS_RESOLVER_DETAIL_TYPES],
    ['bittorrent', BITTORRENT_DETAIL_TYPES], ['bot', BOT_DETAIL_TYPES],
    ['place', PLACE_DETAIL_TYPES, PLACE_DETAIL_NULLABLE],
];

// Required where the lookup itself requires them, and optional otherwise.
const SHARED: [string, readonly string[], Record<string, Kind>][] = [
    ['location', LOCATION_MEMBERS, LOCATION_TYPES],
    ['asn', ASN_MEMBERS, ASN_TYPES],
    ['company', COMPANY_MEMBERS, COMPANY_TYPES],
    ['abuse', ABUSE_CONTACT_MEMBERS, ABUSE_CONTACT_TYPES],
    ['whois', WHOIS_MEMBERS, WHOIS_TYPES],
    ['rwhois', RWHOIS_MEMBERS, RWHOIS_TYPES],
    ['reverse_ip', REVERSE_IP_MEMBERS, REVERSE_IP_TYPES],
    ['hosted_domains', HOSTED_DOMAINS_MEMBERS, HOSTED_DOMAINS_TYPES],
];

export function isLookup(data: unknown): boolean {
    return typed(data, LOOKUP_MEMBERS, LOOKUP_TYPES)
        && DETAILS.every(([member, types, nullable]) => optional(
            data[member], (detail) => typed(detail, [], types, nullable),
        ))
        && optional(data['pubproxy'], (pubproxy) => lists(pubproxy, 'protocols', isString))
        && optional(data['bittorrent'], (bittorrent) => lists(bittorrent, 'clients', isString))
        && optional(data['bot'], (bot) => lists(bot, 'agents', isString) && lists(bot, 'categories', isString))
        && optional(data['user_agent'], (ua) => typed(ua, USER_AGENT_VERDICT_MEMBERS, USER_AGENT_VERDICT_TYPES))
        && optional(data['web'], (web) => every(web, (row) => typed(row, WEB_DETAIL_MEMBERS, WEB_DETAIL_TYPES)))
        && optional(data['reverse_ip'], (reverse) => lists(reverse, 'domains', isString))
        && optional(data['hosted_domains'], (hosted) => lists(hosted, 'domains', isString))
        && SHARED.every(([member, required, types]) => optional(data[member], (o) => typed(o, required, types)));
}

export function isAsnLookup(data: unknown): boolean {
    return typed(data, ASN_LOOKUP_MEMBERS, ASN_LOOKUP_TYPES)
        && optional(data['whois'], (whois) => values(whois, isString))
        && lists(data, 'prefixes', (prefix) => typed(prefix, ASN_PREFIX_MEMBERS, ASN_PREFIX_TYPES)
            && every(prefix['other_origins'], Number.isInteger))
        && lists(data, 'upstreams', Number.isInteger)
        && lists(data, 'peers', Number.isInteger)
        && lists(data, 'downstreams', Number.isInteger)
        && optional(data['reverse_asn'], (reverse) => typed(reverse, REVERSE_ASN_MEMBERS, REVERSE_ASN_TYPES)
            && lists(reverse, 'domains', isString))
        && optional(data['hosted_domains'], (hosted) => typed(hosted, HOSTED_DOMAINS_MEMBERS, HOSTED_DOMAINS_TYPES)
            && lists(hosted, 'domains', isString));
}

export function isDomainLookup(data: unknown): boolean {
    return typed(data, DOMAIN_LOOKUP_MEMBERS, DOMAIN_LOOKUP_TYPES)
        && optional(data['dns'], (dns) => typed(dns, DOMAIN_DNS_MEMBERS, DOMAIN_DNS_TYPES)
            && every(dns['a'], (r) => typed(r, DNS_ADDRESS_RECORD_MEMBERS, DNS_ADDRESS_RECORD_TYPES))
            && every(dns['aaaa'], (r) => typed(r, DNS_ADDRESS_RECORD_MEMBERS, DNS_ADDRESS_RECORD_TYPES))
            && every(dns['mx'], (r) => typed(r, DNS_MX_RECORD_MEMBERS, DNS_MX_RECORD_TYPES))
            && every(dns['ns'], (r) => typed(r, DNS_NS_RECORD_MEMBERS, DNS_NS_RECORD_TYPES))
            && every(dns['cname'], (r) => typed(r, DNS_CNAME_RECORD_MEMBERS, DNS_CNAME_RECORD_TYPES)))
        && optional(data['ip_ranges'], (ranges) => typed(ranges, DOMAIN_IP_RANGES_MEMBERS, DOMAIN_IP_RANGES_TYPES)
            && lists(ranges, 'domains', (d) => typed(d, DOMAIN_IP_RANGES_DOMAIN_MEMBERS, DOMAIN_IP_RANGES_DOMAIN_TYPES))
            && every(ranges['ranges'], (r) => typed(r, DOMAIN_IP_RANGE_MEMBERS, DOMAIN_IP_RANGE_TYPES)))
        && optional(data['disposable'], (d) => typed(d, [], DISPOSABLE_DETAIL_TYPES)
            && lists(d, 'providers', isString))
        && optional(data['hosting'], (hosting) => every(hosting, (h) => typed(h, DOMAIN_HOST_MEMBERS, DOMAIN_HOST_TYPES)
            && typed(h['asn'], ASN_MEMBERS, ASN_TYPES)))
        && optional(data['reverse_ip'], (r) => typed(r, DOMAIN_REVERSE_IP_MEMBERS, DOMAIN_REVERSE_IP_TYPES)
            && every(r['domains'], isString))
        && optional(data['cohosted_domains'], (c) => typed(c, COHOSTED_DOMAINS_MEMBERS, COHOSTED_DOMAINS_TYPES)
            && every(c['domains'], isString))
        && optional(data['reverse_ns'], (r) => typed(r, DOMAIN_REVERSE_NS_MEMBERS, DOMAIN_REVERSE_NS_TYPES)
            && every(r['domains'], isString))
        && optional(data['reverse_mx'], (r) => typed(r, DOMAIN_REVERSE_MX_MEMBERS, DOMAIN_REVERSE_MX_TYPES)
            && every(r['domains'], isString))
        && optional(data['company'], (c) => typed(c, DOMAIN_COMPANY_MEMBERS, DOMAIN_COMPANY_TYPES))
        && optional(data['web'], (web) => typed(web, DOMAIN_WEB_MEMBERS, DOMAIN_WEB_TYPES)
            && typed(web['links'], DOMAIN_WEB_LINKS_MEMBERS, DOMAIN_WEB_LINKS_TYPES)
            && every((web['links'] as Record<string, unknown>)['hosts'], isString))
        && optional(data['redirects'], (r) => typed(r, DOMAIN_REDIRECTS_MEMBERS, DOMAIN_REDIRECTS_TYPES)
            && every(r['domains'], isString))
        && optional(data['backlinks'], (b) => typed(b, DOMAIN_BACKLINKS_MEMBERS, DOMAIN_BACKLINKS_TYPES)
            && every(b['domains'], isString));
}

/** Both maps present. An entry in either is judged on its own, as that address's answer. */
export function isBatch(data: unknown): boolean {
    return hasMembers(data, BATCH_MEMBERS) && isObject(data['results']) && isObject(data['errors']);
}

export function isBatchError(entry: unknown): boolean {
    return typed(entry, BATCH_ERROR_MEMBERS, BATCH_ERROR_TYPES);
}

export function isEntitlement(data: unknown): boolean {
    return typed(data, ENTITLEMENT_MEMBERS, ENTITLEMENT_TYPES)
        && typed(data['apikey'], ENTITLEMENT_APIKEY_MEMBERS, ENTITLEMENT_APIKEY_TYPES, ENTITLEMENT_APIKEY_NULLABLE)
        && every((data['apikey'] as Record<string, unknown>)['allowed_cidrs'], isString)
        && typed(data['plan'], ENTITLEMENT_PLAN_MEMBERS, ENTITLEMENT_PLAN_TYPES)
        && typed(data['usage'], ENTITLEMENT_USAGE_MEMBERS, ENTITLEMENT_USAGE_TYPES, ENTITLEMENT_USAGE_NULLABLE);
}

function isVersion(version: unknown): boolean {
    return typed(version, DATABASE_VERSION_MEMBERS, DATABASE_VERSION_TYPES)
        && every(version['formats'], isString)
        && lists(version, 'sample_formats', isString);
}

function isDatabase(entry: unknown): boolean {
    return typed(entry, DATABASE_MEMBERS, DATABASE_TYPES, DATABASE_NULLABLE) && every(entry['versions'], isVersion);
}

export function isDatabaseList(data: unknown): boolean {
    return hasMembers(data, ['databases']) && every(data['databases'], isDatabase);
}

export function isDatabaseMetadata(data: unknown): boolean {
    return typed(data, DATABASE_METADATA_MEMBERS, DATABASE_METADATA_TYPES)
        && values(data['schema'], (columns) => every(columns, (c) => typed(c, ['name', 'type'], COLUMN_TYPES)))
        && values(data['size'], Number.isInteger)
        && optional(data['sample'], (sample) => values(sample, (rows) => every(rows, isObject)))
        && optional(data['sample_size'], (size) => values(size, Number.isInteger));
}

export function isChecksumsResponse(data: unknown): boolean {
    return typed(data, CHECKSUM_ANSWER_MEMBERS, { id: 'string', format: 'string', checksums: 'object' })
        && typed(data['checksums'], DB_CHECKSUMS_MEMBERS, { md5: 'string', sha1: 'string', sha256: 'string', sha512: 'string' });
}

export function isDownloadList(data: unknown): boolean {
    return hasMembers(data, ['downloads']) && every(data['downloads'], (entry) => typed(
        entry, DOWNLOAD_MEMBERS, DOWNLOAD_TYPES, DOWNLOAD_NULLABLE,
    ));
}
