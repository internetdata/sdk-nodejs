// The account calls, `client.delivery`, `usage`, `apiKeys` and `billing`. Only the calls that read are retried:
// a repeated create, test, full send, rotation or resend is a second one, and a rotation ends the asking key.

import type { Client } from './generated/client/index.js';
import {
    accountCreateApikey, accountRevokeSelf, accountRotateSelf, billingPlans, deliveryActivateDestination,
    deliveryCreateDestination, deliveryDeleteDestination, deliveryDeliverNow, deliveryDestinationHistory,
    deliveryGetDestination, deliveryHistory, deliveryListDestinations, deliveryPauseDestination,
    deliveryResendWebhook, deliveryResumeDestination, deliveryRevealSecret, deliveryRotateSecret,
    deliveryTestDestination, deliveryUpdateDestination, deliveryWebhookAttempts, usageCreateAlert, usageDeleteAlert,
    usageListAlerts, usageSeries, usageTop, usageUpdateAlert,
} from './generated/sdk.gen.js';

import {
    BILLING_PLANS, CREATED_API_KEY, decode, DELIVERY_DESTINATION_LIST, DELIVERY_DESTINATION_RESULT, DELIVERY_HISTORY,
    DELIVERY_NOW_RESULT, DELIVERY_ROTATED_SECRET, DELIVERY_SECRET, DELIVERY_TEST_RESULT, DELIVERY_WEBHOOK_ATTEMPTS,
    RC, USAGE, USAGE_ALERT_LIST, USAGE_ALERT_RESULT, USAGE_RANKING, type Shape,
} from './accountShapes.js';
import type {
    AccountOptions, ApiKeyCreateRequest, BillingPlans, CreatedApiKey, DeliverNowOptions, DeliveryCreateRequest,
    DeliveryDestinationList, DeliveryDestinationResult, DeliveryFileChoice, DeliveryHistory, DeliveryHistoryQuery,
    DeliveryNowResult, DeliveryTestResult, DeliveryUpdateRequest, DeliveryWebhookAttempts, Usage, UsageAlert,
    UsageAlertCreateRequest, UsageAlertList, UsageAlertUpdateRequest, UsageQuery, UsageRanking, UsageTopQuery,
    WebhookAttemptsQuery,
} from './accountTypes.js';
import { accountErrorFromResponse, InternetDataError } from './errors.js';
import { checkTimeout, deadline, withRetry, type Res } from './transport.js';

// The API allows a test of a slow server 90 seconds.
const TEST_TIMEOUT_MS = 120_000;

type Send = (signal: AbortSignal) => Promise<Res>;

class AccountCalls {
    constructor(
        protected readonly client: Client,
        private readonly retries: number,
        protected readonly timeoutMs: number,
    ) {}

    // A read, retried as any other.
    protected read<T>(options: AccountOptions, shape: Shape, send: Send): Promise<T> {
        return this.call(this.retries, options.timeoutMs, shape, send);
    }

    // Anything that changes something, sent once whatever fails.
    protected write<T>(options: AccountOptions, shape: Shape, send: Send, timeoutMs?: number): Promise<T> {
        return this.call(0, options.timeoutMs ?? timeoutMs, shape, send);
    }

    private async call<T>(retries: number, timeoutMs: number | undefined, shape: Shape, send: Send): Promise<T> {
        const bound = checkTimeout(timeoutMs) ?? this.timeoutMs;
        return withRetry(retries, async () => answer<T>(await deadline(bound, send), shape));
    }
}

/** Database delivery: webhooks told of each new build, and storage each one is written to. */
export class DeliveryApi extends AccountCalls {
    async list(options: AccountOptions = {}): Promise<DeliveryDestinationList> {
        return this.read(options, DELIVERY_DESTINATION_LIST, (signal) => deliveryListDestinations({
            client: this.client, signal: signal,
        }));
    }

    async get(id: string, options: AccountOptions = {}): Promise<DeliveryDestinationResult> {
        const path = { id: pathId('id', id) };
        return hiding(await this.read<DeliveryDestinationResult>(options, DELIVERY_DESTINATION_RESULT,
            (signal) => deliveryGetDestination({ client: this.client, path: path, signal: signal })), 'signingSecret');
    }

    /** Create a destination, a draft until a `test` passes and `activate` turns it on. */
    async create(request: DeliveryCreateRequest, options: AccountOptions = {}): Promise<DeliveryDestinationResult> {
        const body = createBody(request);
        return hiding(await this.write<DeliveryDestinationResult>(options, DELIVERY_DESTINATION_RESULT,
            (signal) => deliveryCreateDestination({ client: this.client, body: body as never, signal: signal })),
        'signingSecret');
    }

    async update(
        id: string, request: DeliveryUpdateRequest, options: AccountOptions = {},
    ): Promise<DeliveryDestinationResult> {
        const path = { id: pathId('id', id) };
        // The API takes `true` alone, so `false` is left out.
        const body = { ...createBody(request), kind: undefined, reset_host_key: request.resetHostKey || undefined };
        return hiding(await this.write<DeliveryDestinationResult>(options, DELIVERY_DESTINATION_RESULT,
            (signal) => deliveryUpdateDestination({
                client: this.client, path: path, body: body as never, signal: signal,
            })), 'signingSecret');
    }

    async delete(id: string, options: AccountOptions = {}): Promise<void> {
        const path = { id: pathId('id', id) };
        await this.write(options, RC, (signal) => deliveryDeleteDestination({
            client: this.client, path: path, signal: signal,
        }));
    }

    /**
     * Check a destination end to end. One that does not pass is an answer with `ok` false, not an error. It may
     * take 90 seconds, so its bound is the client's `timeoutMs` or 120 seconds, whichever is longer.
     */
    async test(id: string, options: AccountOptions = {}): Promise<DeliveryTestResult> {
        const path = { id: pathId('id', id) };
        return this.write(options, DELIVERY_TEST_RESULT, (signal) => deliveryTestDestination({
            client: this.client, path: path, signal: signal,
        }), Math.max(this.timeoutMs, TEST_TIMEOUT_MS));
    }

    async activate(id: string, options: AccountOptions = {}): Promise<DeliveryDestinationResult> {
        const path = { id: pathId('id', id) };
        return hiding(await this.write<DeliveryDestinationResult>(options, DELIVERY_DESTINATION_RESULT,
            (signal) => deliveryActivateDestination({ client: this.client, path: path, signal: signal })),
        'signingSecret');
    }

    async pause(id: string, options: AccountOptions = {}): Promise<DeliveryDestinationResult> {
        const path = { id: pathId('id', id) };
        return hiding(await this.write<DeliveryDestinationResult>(options, DELIVERY_DESTINATION_RESULT,
            (signal) => deliveryPauseDestination({ client: this.client, path: path, signal: signal })),
        'signingSecret');
    }

    async resume(id: string, options: AccountOptions = {}): Promise<DeliveryDestinationResult> {
        const path = { id: pathId('id', id) };
        return hiding(await this.write<DeliveryDestinationResult>(options, DELIVERY_DESTINATION_RESULT,
            (signal) => deliveryResumeDestination({ client: this.client, path: path, signal: signal })),
        'signingSecret');
    }

    /** Deliver what changed now, or with `full` every file again. */
    async deliverNow(id: string, options: DeliverNowOptions = {}): Promise<DeliveryNowResult> {
        const path = { id: pathId('id', id) };
        const body = options.full === undefined ? {} : { body: { full: options.full } };
        return this.write(options, DELIVERY_NOW_RESULT, (signal) => deliveryDeliverNow({
            client: this.client, path: path, ...body, signal: signal,
        }));
    }

    /** Deliveries and failures of the last 90 days, newest first. */
    async history(query: DeliveryHistoryQuery = {}): Promise<DeliveryHistory> {
        const paging = { page: query.page, page_size: query.pageSize };
        if (query.destinationId === undefined) {
            return this.read(query, DELIVERY_HISTORY, (signal) => deliveryHistory({
                client: this.client, query: paging, signal: signal,
            }));
        }
        const path = { id: pathId('destinationId', query.destinationId) };
        return this.read(query, DELIVERY_HISTORY, (signal) => deliveryDestinationHistory({
            client: this.client, path: path, query: paging, signal: signal,
        }));
    }

    async webhookAttempts(id: string, query: WebhookAttemptsQuery = {}): Promise<DeliveryWebhookAttempts> {
        const path = { id: pathId('id', id) };
        const paging = { limit: query.limit, iterator: queryText('iterator', query.iterator) };
        return this.read(query, DELIVERY_WEBHOOK_ATTEMPTS, (signal) => deliveryWebhookAttempts({
            client: this.client, path: path, query: paging, signal: signal,
        }));
    }

    async resendWebhook(id: string, msgId: string, options: AccountOptions = {}): Promise<void> {
        const path = { id: pathId('id', id), msg_id: pathId('msgId', msgId) };
        await this.write(options, RC, (signal) => deliveryResendWebhook({
            client: this.client, path: path, signal: signal,
        }));
    }

    /** A webhook's signing secret. */
    async secret(id: string, options: AccountOptions = {}): Promise<string> {
        const path = { id: pathId('id', id) };
        const served = await this.read<{ secret: string }>(options, DELIVERY_SECRET, (signal) => deliveryRevealSecret({
            client: this.client, path: path, signal: signal,
        }));
        return served.secret;
    }

    /**
     * Replace a webhook's signing secret, and hand back the new one. `undefined` means the API rotated it and
     * could not read it back: call `secret` to read it, rather than rotating again.
     */
    async rotateSecret(id: string, options: AccountOptions = {}): Promise<string | undefined> {
        const path = { id: pathId('id', id) };
        const served = await this.write<{ signingSecret?: string }>(options, DELIVERY_ROTATED_SECRET,
            (signal) => deliveryRotateSecret({ client: this.client, path: path, signal: signal }));
        return served.signingSecret;
    }
}

/** The organization's requests, and the alerts on its quota. */
export class UsageApi extends AccountCalls {
    /** Requests in each hour or day of a period, the last 30 days unless said otherwise. */
    async series(query: UsageQuery = {}): Promise<Usage> {
        const sent = {
            since: instant('since', query.since), until: instant('until', query.until), by: queryText('by', query.by),
        };
        return this.read(query, USAGE, (signal) => usageSeries({
            client: this.client, query: sent as never, signal: signal,
        }));
    }

    /** The most frequent values of one property of the requests. */
    async top(query: UsageTopQuery): Promise<UsageRanking> {
        const sent = {
            by: queryText('by', asked(query).by), since: instant('since', query.since),
            until: instant('until', query.until),
        };
        return this.read(query, USAGE_RANKING, (signal) => usageTop({
            client: this.client, query: sent as never, signal: signal,
        }));
    }

    async listAlerts(options: AccountOptions = {}): Promise<UsageAlertList> {
        return this.read(options, USAGE_ALERT_LIST, (signal) => usageListAlerts({
            client: this.client, signal: signal,
        }));
    }

    async createAlert(request: UsageAlertCreateRequest, options: AccountOptions = {}): Promise<UsageAlert> {
        const body = { name: asked(request).name, threshold_pct: request.thresholdPct };
        const served = await this.write<{ alert: UsageAlert }>(options, USAGE_ALERT_RESULT,
            (signal) => usageCreateAlert({ client: this.client, body: body, signal: signal }));
        return served.alert;
    }

    async updateAlert(
        id: string, request: UsageAlertUpdateRequest, options: AccountOptions = {},
    ): Promise<UsageAlert> {
        const path = { id: pathId('id', id) };
        const body = { name: asked(request).name, threshold_pct: request.thresholdPct };
        const served = await this.write<{ alert: UsageAlert }>(options, USAGE_ALERT_RESULT,
            (signal) => usageUpdateAlert({ client: this.client, path: path, body: body, signal: signal }));
        return served.alert;
    }

    async deleteAlert(id: string, options: AccountOptions = {}): Promise<void> {
        const path = { id: pathId('id', id) };
        await this.write(options, RC, (signal) => usageDeleteAlert({
            client: this.client, path: path, signal: signal,
        }));
    }
}

/** API keys made by a key, and the asking key's own rotation and end. */
export class ApiKeysApi extends AccountCalls {
    /** Create a key no wider than the one asking. Its secret is in this answer alone. */
    async create(request: ApiKeyCreateRequest, options: AccountOptions = {}): Promise<CreatedApiKey> {
        const body = {
            name: asked(request).name,
            allowed_scopes: request.allowedScopes,
            allowed_cidrs: request.allowedCidrs,
            expires: request.expires === null ? null : instant('expires', request.expires),
        };
        return hiding(await this.write<CreatedApiKey>(options, CREATED_API_KEY,
            (signal) => accountCreateApikey({ client: this.client, body: body as never, signal: signal })), 'key');
    }

    /**
     * Replace the secret of the key this client holds. The old one stops working at once, so build a new client
     * with the `key` answered.
     */
    async rotateSelf(options: AccountOptions = {}): Promise<CreatedApiKey> {
        return hiding(await this.write<CreatedApiKey>(options, CREATED_API_KEY,
            (signal) => accountRotateSelf({ client: this.client, signal: signal })), 'key');
    }

    /** Revoke the key this client holds. Keys it created are not revoked. */
    async revokeSelf(options: AccountOptions = {}): Promise<void> {
        await this.write(options, RC, (signal) => accountRevokeSelf({ client: this.client, signal: signal }));
    }
}

/** The plans on sale, and the one the organization is on. */
export class BillingApi extends AccountCalls {
    async plans(options: AccountOptions = {}): Promise<BillingPlans> {
        return this.read(options, BILLING_PLANS, (signal) => billingPlans({ client: this.client, signal: signal }));
    }
}

// As `readable` does for the database calls, with the refusal's details on the error.
function answer<T>(res: Res, shape: Shape): T {
    if (res.response === undefined) {
        throw new InternetDataError('network', 'no response from the API');
    }
    const status = res.response.status;
    if (!res.response.ok) {
        throw accountErrorFromResponse(status, res.response.headers, res.error ?? res.data);
    }
    try {
        return decode(res.data, shape) as T;
    } catch {
        // Nothing of the body goes into the message: it can hold a secret.
        throw new InternetDataError('server_error', `unreadable answer from the API, status ${status}`, status);
    }
}

// Keeps a secret out of what is printed. `console.log` and `util.inspect` take the hook's `[redacted]`, and
// `console.dir`, which skips it, shows an accessor as `[Getter/Setter]` without reading it. The member, a copy
// of the answer and `JSON.stringify` keep the value, which a caller has to be able to store.
function hiding<T extends object>(served: T, member: keyof T & string): T {
    let value = served[member];
    if (value === undefined) {
        return served;
    }
    Object.defineProperty(served, member, {
        get: () => value,
        set: (next: T[typeof member]) => {
            value = next;
        },
        enumerable: true,
    });
    return Object.defineProperty(served, Symbol.for('nodejs.util.inspect.custom'), {
        value: function (this: T) {
            return { ...this, [member]: '[redacted]' };
        },
    });
}

function createBody(request: DeliveryCreateRequest | DeliveryUpdateRequest) {
    const { files, retentionDays } = asked(request);
    // JSON writes NaN and Infinity as `null`, which here means keep every build.
    if (typeof retentionDays === 'number' && !Number.isFinite(retentionDays)) {
        throw new InternetDataError('bad_request', 'retentionDays must be a number of days, or null');
    }
    return {
        kind: (request as DeliveryCreateRequest).kind,
        name: request.name,
        config: request.config,
        secret: request.secret,
        sas_url: request.sasUrl,
        mode: request.mode,
        retention_days: retentionDays,
        files: Array.isArray(files)
            ? files.map((file: DeliveryFileChoice) => ({ dataset_id: file?.datasetId, format: file?.format }))
            : files,
    };
}

function asked<T>(request: T): T {
    if (typeof request !== 'object' || request === null) {
        throw new InternetDataError('bad_request', 'the request must be an object');
    }
    return request;
}

// An ID that would ask another path than its own is refused: empty, `.`, `..`, or holding a `/`.
function pathId(name: string, id: unknown): string {
    if (typeof id !== 'string' || id === '' || id === '.' || id === '..' || id.includes('/') || !id.isWellFormed()) {
        throw new InternetDataError('bad_request', `${name} is not an ID`);
    }
    return id;
}

// A lone surrogate has no percent-encoding.
function queryText(name: string, value: string | undefined): string | undefined {
    if (typeof value === 'string' && !value.isWellFormed()) {
        throw new InternetDataError('bad_request', `${name} must be well-formed Unicode, with no lone surrogate`);
    }
    return value;
}

function instant(name: string, value: Date | string | undefined): string | undefined {
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) {
            throw new InternetDataError('bad_request', `${name} is not a valid Date`);
        }
        return value.toISOString();
    }
    return queryText(name, value);
}
