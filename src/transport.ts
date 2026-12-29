import pRetry from 'p-retry';

import { errorFromResponse, InternetDataError, messageFromBody } from './errors.js';

// The generated client puts a non-2xx body on `error` rather than `data`, and
// types `response` as optional because a transport failure produces neither.
export interface Res { data?: unknown, error?: unknown, response?: Response }

/**
 * A 2xx the call cannot read as its answer: a proxy's HTML page, a cut-off,
 * empty or non-object body, or an object without what the call returns. The
 * server's fault, so a retried `server_error` carrying the status. The
 * generated client handed each back as data, so `list` answered `undefined`
 * for `{}` and `metadata` answered a page of HTML (2.5.1, measured 2026-10-10).
 */
export function readable<T>(res: Res, valid: (data: unknown) => boolean): T {
    const data = unwrap<unknown>(res);
    if (!valid(data)) {
        const status = res.response!.status;
        throw new InternetDataError('server_error', `unreadable answer from the API, status ${status}`, status);
    }
    return data as T;
}

/** An object holding every member named, none of them missing. */
export function hasMembers(value: unknown, members: readonly string[]): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        && members.every((member) => (value as Record<string, unknown>)[member] !== undefined);
}

export function unwrap<T>(res: Res): T {
    if (res.response === undefined) {
        throw new InternetDataError('network', 'no response from the API');
    }
    if (!res.response.ok) {
        throw errorFromResponse(
            res.response.status, res.response.headers, messageFromBody(res.error ?? res.data),
        );
    }
    return res.data as T;
}

// A user and password in a URL, after the scheme or a leading `//`. The URL parser reads any run of either
// slash there, and drops tabs, newlines and leading blanks wherever they are.
const LOGIN = /^([a-z][a-z0-9+.-]*:[/\\]*|[/\\]{2,})[^/\\?#]*@/i;

// Any `@` in a URL naming a host, past a line or paragraph separator too. A password holding an unescaped `/`,
// `?` or `#` ends the host early, so LOGIN misses its `@`, and the URL parser refuses the whole, or takes it.
const AT = /^([a-z][a-z0-9+.-]*:|[/\\]{2}).*@/is;

function parsedText(url: string): string {
    return url.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+/, '');
}

// The host, and what follows it, of a URL naming one. The URL parser reads `\` as `/`.
const HOST_AND_REST = /^(?:[a-z][a-z0-9+.-]*:[/\\]*|[/\\]{2,})([^/\\?#]*)(.*)$/is;

// A host no user is named as: an IP address or `localhost`.
const ADDRESS_HOST = /^(?:\[|(?:localhost|(?:\d{1,3}\.){3}\d{1,3})(?::|$))/i;

/**
 * Whether a password holding a raw `/`, `?` or `#` ended the host early. `https://alice:123/456@host` parses
 * as the host `alice`, port 123, and the key would go there, its `@` left past the host. An `@` past the host
 * is taken only as a literal one: before text with no `.` or `:`, as a real host's name would have, and either
 * past an address or `localhost`, or opening a later path segment past a host with a `.`.
 */
function hostCutShort(url: string): boolean {
    const found = HOST_AND_REST.exec(url);
    if (found === null) {
        return false;
    }
    const [, authority, rest] = found;
    const host = authority.slice(authority.lastIndexOf('@') + 1);
    const address = ADDRESS_HOST.test(host);
    return [...rest.matchAll(/@([^/\\?#]*)/g)].some((at) => /[.:]/.test(at[1])
        || !(address || (host.includes('.') && /^[/\\][^?#]*[/\\]$/.test(rest.slice(0, at.index)))));
}

/**
 * The base URL as given, or refused where it holds a login this runtime cannot send: the `Request` of
 * Node.js and of a browser takes no URL with one, so every call would fail. Deno's sends it as basic auth,
 * and there it stays. One whose password cut its host short is refused everywhere. No message repeats it.
 */
export function checkBaseUrl(baseUrl: string): string {
    const text = parsedText(baseUrl);
    if (AT.test(text)) {
        try {
            new Request(baseUrl);
        } catch {
            throw new InternetDataError(
                'bad_request', 'baseUrl must not hold a user or password, which fetch cannot send',
            );
        }
        if (hostCutShort(text)) {
            throw new InternetDataError('bad_request', 'baseUrl must not hold an @ past its host, where a password '
                + 'with a /, ? or # leaves one: write an @ in a path as %40');
        }
    }
    return baseUrl;
}

/** A URL less any user and password in it, for a link meant for a visitor's browser. */
export function withoutLogin(url: string): string {
    const text = parsedText(url);
    // An empty login, a bare `@`, is left as it is: it names nobody.
    const cut = text.replace(LOGIN, (all, before: string) => (/[^:@]/.test(all.slice(before.length)) ? before : all));
    return cut === text ? url : cut;
}

/**
 * The longest delay `setTimeout` runs as asked. It runs anything longer, and
 * anything that is not a positive number, as 1 ms, with a warning on stderr.
 */
export const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Refuses a timeout no attempt can meet where it is set, on the client or the
 * call, rather than failing every call as a timeout 1 ms in.
 */
export function checkTimeout(timeoutMs: number | undefined): number | undefined {
    if (timeoutMs !== undefined
        && !(typeof timeoutMs === 'number' && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS)) {
        throw new InternetDataError(
            'bad_request', `timeoutMs must be from 1 to ${MAX_TIMEOUT_MS} milliseconds, got ${String(timeoutMs)}`,
        );
    }
    return timeoutMs;
}

/**
 * A retry count p-retry can run, refused where it is set, on the client or the
 * call: through 2.7.3 a negative, NaN or non-number failed every call with
 * p-retry's own TypeError as a `network` error, and a fraction ended a failing
 * call as one too (measured 2026-10-23). `Infinity` is p-retry's own unbounded
 * count.
 */
export function checkRetries(retries: number | null | undefined): number | undefined {
    // Unset, as `??` has always read a null.
    if (retries === undefined || retries === null) {
        return undefined;
    }
    if (!(typeof retries === 'number' && retries >= 0 && (Number.isInteger(retries) || retries === Infinity))) {
        throw new InternetDataError('bad_request', `retries must be a whole number from 0, got ${String(retries)}`);
    }
    return retries;
}

/**
 * How many batch requests may be in flight, refused where it is set, on the
 * client or the call, where p-limit would throw its own bare TypeError.
 * `Infinity` is p-limit's own unbounded count, and `null` reads as unset.
 */
export function checkConcurrency(concurrency: number | null | undefined): number | undefined {
    if (concurrency === undefined || concurrency === null) {
        return undefined;
    }
    if (!(typeof concurrency === 'number' && concurrency >= 1
        && (Number.isInteger(concurrency) || concurrency === Infinity))) {
        throw new InternetDataError(
            'bad_request', `concurrency must be a whole number of at least 1, got ${String(concurrency)}`,
        );
    }
    return concurrency;
}

/**
 * Bound one attempt, and report an expiry as our own error rather than the
 * runtime's `TimeoutError`, whose message says nothing about which call gave up.
 *
 * The signal is built per call, so a retried request gets a fresh budget - the
 * same per-attempt semantics the Go and Python clients have. Aborting `cancel`
 * ends the attempt at once, rejecting with its reason.
 */
export async function deadline<T>(
    timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>, cancel?: AbortSignal,
): Promise<T> {
    cancel?.throwIfAborted();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let stop: (() => void) | undefined;
    // Raced, not left to the signal alone: aborting releases the socket, but only
    // a transport that HONORS the signal then settles, and a substituted `fetch`
    // need not. Clearing the timer stops the losing side rejecting into nothing.
    const expiry = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new InternetDataError('network', `request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (cancel !== undefined) {
            stop = () => {
                controller.abort(cancel.reason);
                reject(cancel.reason);
            };
            cancel.addEventListener('abort', stop, { once: true });
        }
    });
    try {
        return await Promise.race([fn(controller.signal), expiry]);
    } finally {
        clearTimeout(timer!);
        if (stop !== undefined) {
            cancel?.removeEventListener('abort', stop);
        }
    }
}

// p-retry owns the backoff schedule; the extra sleep here is what honors a
// server-supplied Retry-After, which p-retry has no way to know about. A 429
// carrying that header is the only 429 worth retrying, which is why the wait
// and the retry decision both key off the same field. One past what setTimeout
// runs as asked is waited out on the backoff alone, still a throttle.
export async function withRetry<T>(retries: number, fn: () => Promise<T>): Promise<T> {
    try {
        return await pRetry(fn, {
            retries: retries,
            shouldRetry: ({ error }) => !(error instanceof InternetDataError) || error.retryable,
            // p-retry runs this hook before it checks retriesLeft, so the last attempt
            // waited out its Retry-After and only then failed (2.5.0, measured 2026-10-09).
            onFailedAttempt: async ({ error, retriesLeft }) => {
                if (retriesLeft <= 0) {
                    return;
                }
                const seconds = error instanceof InternetDataError ? error.retryAfterSeconds : undefined;
                if (seconds !== undefined && seconds > 0 && seconds * 1000 <= MAX_TIMEOUT_MS) {
                    await new Promise((r) => setTimeout(r, seconds * 1000));
                }
            },
        });
    } catch (err) {
        throw asError(err);
    }
}

export function asError(err: unknown): InternetDataError {
    if (err instanceof InternetDataError) {
        return err;
    }
    const cause = (err as { cause?: unknown })?.cause;
    if (cause instanceof InternetDataError) {
        return cause;
    }
    return new InternetDataError('network', err instanceof Error ? err.message : String(err));
}
