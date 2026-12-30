import type { AsnResult, DomainResult, Result } from './types.js';

/**
 * Why a request failed.
 *
 * `rate_limited` and `quota_exceeded` both arrive as HTTP 429 and are NOT the
 * same thing. A rate limit is the API protecting itself and carries
 * `Retry-After`; retrying works. A spent quota, the organization's, or with no
 * key the address's own, carries no such header, and retrying will not help
 * until it resets (or, for a paid key's overage cap, until it is raised). A
 * free key answers where an address has used its own. The header is the only
 * thing that distinguishes the two.
 *
 * A second `quota_exceeded` has status 200: an answer whose `capReached` is true (none is today),
 * raised with the answer as `result`.
 */
export type ErrorKind =
    | 'bad_request'
    | 'unauthorized'
    | 'forbidden'
    | 'rate_limited'
    | 'quota_exceeded'
    | 'server_error'
    | 'network';

/**
 * The message of the `quota_exceeded` a capped answer raises: no figure and no plan, since the same
 * words serve a free key and a paid one.
 */
export const CAPPED_MESSAGE =
    'this organization\'s quota is used up; this answer has the basics';

/**
 * What every failed call raises, and what a failed batch entry holds. `R` is the answer a capped call
 * carries as `result`: a `Result` for a lookup and a batch entry, an `AsnResult` for `lookupAsn`.
 */
export class InternetDataError<R = unknown> extends Error {
    readonly kind: ErrorKind;
    readonly status?: number;
    readonly retryAfterSeconds?: number;
    /**
     * The answer of a `quota_exceeded` raised for an answer whose `capReached` is true (`kind`
     * `quota_exceeded`, `status` 200). Absent on every other error.
     */
    readonly result?: R;
    /**
     * What an account call refused, one `field:CODE` each, such as `url:BAD_URL`: with `INVALID`, and with a
     * 403 `EXCEEDS_KEY`. Absent on every other error.
     */
    declare readonly errors?: string[];
    /** The organization's limit, with the `LIMIT_REACHED` of an account call. */
    declare readonly limit?: number;

    constructor(
        kind: ErrorKind, message: string, status?: number, retryAfterSeconds?: number, result?: R,
        errors?: string[], limit?: number,
    ) {
        super(message);
        this.name = 'InternetDataError';
        this.kind = kind;
        this.status = status;
        this.retryAfterSeconds = retryAfterSeconds;
        this.result = result;
        if (errors !== undefined) {
            this.errors = errors;
        }
        if (limit !== undefined) {
            this.limit = limit;
        }
    }

    /** As `Error`'s, with what was refused after the message: `InternetDataError: INVALID (url:BAD_URL)`. */
    override toString(): string {
        const text = super.toString();
        return this.errors === undefined || this.errors.length === 0 ? text : `${text} (${this.errors.join(', ')})`;
    }

    /**
     * Whether retrying this exact request could succeed. It says nothing of what a request that changes
     * something already did: one whose answer was lost may have taken effect.
     */
    get retryable(): boolean {
        return this.kind === 'rate_limited' || this.kind === 'server_error' || this.kind === 'network';
    }
}

/**
 * An answer whose `capReached` is true (none is today), as the error it raises, so an integration never
 * runs on without the fields it was built on. `kind` is `quota_exceeded`, status 200, never retryable and
 * never retried; `result` is the answer, always present, so a catch still has it. `R` is the call's
 * answer: a `Result` from `lookup`, `myIp` and a batch entry, an `AsnResult` from `lookupAsn`, a
 * `DomainResult` from `lookupDomain`. A batch entry's value is this error, as a failing address's is.
 * No client option turns it off: catching it is the one way to carry on.
 */
export class CappedAnswerError<R = Result | AsnResult | DomainResult> extends InternetDataError<R> {
    declare readonly result: R;

    constructor(result: R) {
        super('quota_exceeded', CAPPED_MESSAGE, 200, undefined, result);
        this.name = 'CappedAnswerError';
    }
}

/** The `quota_exceeded` a capped answer raises, carrying the answer. */
export function cappedError<R extends { capReached?: boolean }>(result: R): CappedAnswerError<R> {
    return new CappedAnswerError(result);
}

/** The answer itself unless it is a capped one, which raises. */
export function unlessCapped<R extends { capReached?: boolean }>(result: R): R {
    if (result.capReached === true) {
        throw cappedError(result);
    }
    return result;
}

/**
 * The authorization server refusing an OAuth request: a 4xx whose body names an
 * OAuth error code. Never retryable as it stands.
 *
 * `kind` follows the status like any other failure's. A 401 here means the
 * client ID is not registered, never the API key, which OAuth requests do not
 * carry. The two codes a sign-in ends on have their own subclasses.
 */
export class OauthError extends InternetDataError {
    /** The server's code, such as `authorization_pending` or `invalid_grant`, kept as sent. */
    readonly errorCode: string;
    /** The server's explanation, when it sent one. */
    readonly errorDescription?: string;

    constructor(errorCode: string, errorDescription?: string, status?: number) {
        super(
            status === undefined ? 'bad_request' : errorFromResponse(status, NO_HEADERS).kind,
            errorDescription === undefined ? errorCode : `${errorCode}: ${errorDescription}`,
            status,
        );
        this.name = 'OauthError';
        this.errorCode = errorCode;
        this.errorDescription = errorDescription;
    }

    override get retryable(): boolean {
        return false;
    }
}

/** The person refused the sign-in. Its device code is spent, so a new attempt starts over. */
export class OauthAccessDeniedError extends OauthError {
    constructor(errorDescription?: string, status?: number) {
        super('access_denied', errorDescription, status);
        this.name = 'OauthAccessDeniedError';
    }
}

/**
 * The device code is no longer valid: it expired, or was already used or
 * refused. A poll that outlives the code raises this itself, with no `status`.
 */
export class OauthExpiredTokenError extends OauthError {
    constructor(errorDescription?: string, status?: number) {
        super('expired_token', errorDescription, status);
        this.name = 'OauthExpiredTokenError';
    }
}

export function oauthErrorFrom(
    errorCode: string, errorDescription: string | undefined, status: number,
): OauthError {
    if (errorCode === 'access_denied') {
        return new OauthAccessDeniedError(errorDescription, status);
    }
    if (errorCode === 'expired_token') {
        return new OauthExpiredTokenError(errorDescription, status);
    }
    return new OauthError(errorCode, errorDescription, status);
}

const NO_HEADERS = { get: () => null };

export function errorFromResponse(
    status: number, headers: { get(name: string): string | null }, message?: string,
): InternetDataError {
    const text = message ?? `request failed with status ${status}`;
    const retryAfter = parseRetryAfter(headers.get('retry-after'));

    if (status === 429) {
        // Present means transient, absent means a quota is spent. Nothing
        // else in the response separates the two.
        return retryAfter === undefined
            ? new InternetDataError('quota_exceeded', text, status)
            : new InternetDataError('rate_limited', text, status, retryAfter);
    }
    if (status === 400) {
        return new InternetDataError('bad_request', text, status);
    }
    if (status === 401) {
        return new InternetDataError('unauthorized', text, status);
    }
    if (status === 403) {
        return new InternetDataError('forbidden', text, status);
    }
    // Any other 4xx is a CLIENT error. Falling through to the server_error
    // default would make it retryable, so a misspelled dataset ID (404
    // UNKNOWN_DATASET) would be retried twice before failing. Only 5xx and
    // transport failures are worth a retry.
    if (status < 500) {
        return new InternetDataError('bad_request', text, status);
    }
    return new InternetDataError('server_error', text, status);
}

// A wait the API asks for that can run to an hour, so the caller decides what to do with it.
const WAITED_BY_THE_CALLER = new WeakSet<InternetDataError>();

/** Whether the SDK may send a failed call again by itself. */
export function mayResend(error: InternetDataError): boolean {
    return error.retryable && !WAITED_BY_THE_CALLER.has(error);
}

/**
 * An account call's refusal: `errorFromResponse`'s, with the body's `errors` and `limit`. A 429 whose `rc` is
 * `TOO_SOON` is a rate limit with or without `Retry-After`, never a spent quota, and is never waited out here.
 * A detail of the wrong type is left out.
 */
export function accountErrorFromResponse(
    status: number, headers: { get(name: string): string | null }, body: unknown,
): InternetDataError {
    const plain = errorFromResponse(status, headers, messageFromBody(body));
    const sent = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const errors = Array.isArray(sent.errors) && sent.errors.every((e) => typeof e === 'string')
        ? sent.errors as string[]
        : undefined;
    const limit = Number.isInteger(sent.limit) ? sent.limit as number : undefined;
    const tooSoon = status === 429 && sent.rc === 'TOO_SOON';
    const error = new InternetDataError(
        tooSoon ? 'rate_limited' : plain.kind, plain.message, status,
        tooSoon ? plain.retryAfterSeconds ?? secondsUntil(sent.retry_after) : plain.retryAfterSeconds,
        undefined, errors, limit,
    );
    if (tooSoon) {
        WAITED_BY_THE_CALLER.add(error);
    }
    return error;
}

function secondsUntil(when: unknown): number | undefined {
    const at = typeof when === 'string' && /^\d{4}-\d{2}-\d{2}[Tt]/.test(when) ? Date.parse(when) : Number.NaN;
    return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/**
 * A per-entry failure inside a successful batch: the status the single lookup
 * would have answered, and its message, with no headers at all - so a 429 here
 * is a spent quota, which is the only kind the API puts in an entry.
 */
export function errorFromEntry(entry: { status: number, error: string }): InternetDataError {
    return errorFromResponse(entry.status, NO_HEADERS, entry.error);
}

/**
 * The message an error envelope carries. The two APIs behind this host answer
 * with different envelopes: the lookups use `error`, the database endpoints
 * `rc`. Both are read here so a caller never has to know which one they hit.
 *
 * Deliberately not an enum, in the spec or here: a code added later must stay
 * readable to a client generated today, and the string IS the message a caller
 * wants to see.
 */
export function messageFromBody(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null) {
        return undefined;
    }
    const b = body as Record<string, unknown>;
    // An empty `error` says nothing, so the `rc` beside it is the message; a non-empty one wins over it.
    if (typeof b.error === 'string' && b.error !== '') {
        return b.error;
    }
    if (typeof b.rc === 'string' && b.rc !== '') {
        return b.rc;
    }
    return undefined;
}

function parseRetryAfter(value: string | null): number | undefined {
    if (value === null) {
        return undefined;
    }
    const text = value.trim();
    // Digits alone, as RFC 9110's delay-seconds is: `Number` also read `+1`,
    // `0x10`, `1e3` and `1.5` as counts (2.5.1, measured 2026-10-10).
    if (/^\d+$/.test(text)) {
        const seconds = Number(text);
        return Number.isFinite(seconds) ? seconds : undefined;
    }
    const when = httpDate(text);
    if (when === undefined) {
        return undefined;
    }
    return Math.max(0, Math.ceil((when - Date.now()) / 1000));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = MONTHS.join('|');
const IMF_FIXDATE = new RegExp(`^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\\d{2}) (${MONTH}) (\\d{4}) (\\d{2}):(\\d{2}):(\\d{2}) GMT$`);
const RFC850_DATE = new RegExp(
    `^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\\d{2})-(${MONTH})-(\\d{2}) (\\d{2}):(\\d{2}):(\\d{2}) GMT$`,
);
const ASCTIME_DATE = new RegExp(`^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (${MONTH}) ( \\d|\\d{2}) (\\d{2}):(\\d{2}):(\\d{2}) (\\d{4})$`);

/**
 * An HTTP date in milliseconds, in exactly the three forms RFC 9110 has a
 * recipient read, all GMT. `Date.parse` took far more: ISO 8601 and words such
 * as `Jan 1 2099`, a zone such as `PST` or `+0500`, a day the month lacks
 * (`31 Nov`, rolled into December), `-1` as a year, and an asctime date as
 * LOCAL time, so a throttle five seconds out waited none on a box east of GMT
 * (2.5.1, measured 2026-10-10).
 */
function httpDate(text: string): number | undefined {
    let parts: [string, string, number, string, string, string] | undefined;
    let m = IMF_FIXDATE.exec(text);
    if (m !== null) {
        parts = [m[1]!, m[2]!, Number(m[3]), m[4]!, m[5]!, m[6]!];
    } else if ((m = RFC850_DATE.exec(text)) !== null) {
        // A two-digit year more than 50 years ahead is the last such year past.
        let year = 2000 + Number(m[3]);
        if (year > new Date().getUTCFullYear() + 50) {
            year -= 100;
        }
        parts = [m[1]!, m[2]!, year, m[4]!, m[5]!, m[6]!];
    } else if ((m = ASCTIME_DATE.exec(text)) !== null) {
        parts = [m[2]!.trim(), m[1]!, Number(m[6]), m[3]!, m[4]!, m[5]!];
    }
    if (parts === undefined) {
        return undefined;
    }
    const [day, month, year, hour, minute, second] = parts;
    const d = Number(day);
    const mo = MONTHS.indexOf(month);
    const h = Number(hour);
    const mi = Number(minute);
    const s = Number(second);
    const date = new Date(Date.UTC(year, mo, d));
    if (date.getUTCDate() !== d || date.getUTCMonth() !== mo || h > 23 || mi > 59 || s > 60) {
        return undefined;
    }
    return Date.UTC(year, mo, d, h, mi, s);
}
