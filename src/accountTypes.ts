// The account calls' requests and answers: database deliveries, usage, usage alerts, API keys and plans.
// Members are the API's in camelCase. `config`, `secret` and `setup` are open maps, their keys as given or served.

/** Per-call options for an account call. */
export interface AccountOptions {
    /**
     * How long one attempt may take before it is abandoned, in milliseconds, for THIS call only. Defaults to
     * the client's `timeoutMs`; `delivery.test` allows at least 120000.
     */
    timeoutMs?: number;
}

/** One database a destination receives. */
export interface DeliveryFileChoice {
    datasetId: string;
    format: string;
}

export interface DeliveryCreateRequest {
    /** `webhook`, `s3`, `s3_compatible`, `gcs`, `azure_blob`, `sftp` or `ftps`. */
    kind: string;
    name: string;
    /** The location, its members depending on `kind`, sent as given. */
    config?: Record<string, unknown>;
    /** The credential, sent as given. No answer contains it. */
    secret?: Record<string, string>;
    /** The container SAS URL for `azure_blob`. */
    sasUrl?: string;
    /** `mirror` or `archive`. */
    mode?: string;
    /** The days `archive` keeps a build; `null` keeps every build. Left out when `undefined`. */
    retentionDays?: number | null;
    /** The databases to deliver, replacing the present selection. */
    files?: DeliveryFileChoice[];
}

/** What to change on a destination: a member left out keeps its value, and `config` replaces the whole one. */
export interface DeliveryUpdateRequest {
    name?: string;
    config?: Record<string, unknown>;
    secret?: Record<string, string>;
    sasUrl?: string;
    mode?: string;
    /** The days `archive` keeps a build; `null` keeps every build. Left out when `undefined`. */
    retentionDays?: number | null;
    files?: DeliveryFileChoice[];
    /** Forgets the pinned host key of an `sftp` server whose key you replaced. */
    resetHostKey?: boolean;
}

export interface DeliverNowOptions extends AccountOptions {
    /** Deliver every file again rather than the changed ones. */
    full?: boolean;
}

export interface DeliveryHistoryQuery extends AccountOptions {
    /** One destination's history; every destination's when left out. */
    destinationId?: string;
    page?: number;
    pageSize?: number;
}

export interface WebhookAttemptsQuery extends AccountOptions {
    limit?: number;
    /** `next` of the answer before, for older events. */
    iterator?: string;
}

/** A delivery destination: a webhook, or storage of yours. */
export interface DeliveryDestination {
    id: string;
    kind: string;
    name: string;
    /** `draft`, `active` or `paused`. */
    state: string;
    /** A draft's next step, `null` in any other state. */
    next: string | null;
    /** The location as one string, empty until it is configured. */
    target: string;
    /** The location's members, never a credential. */
    config: Record<string, unknown>;
    /** `mirror` or `archive`, `null` for a webhook. */
    mode: string | null;
    retentionDays: number | null;
    files: DeliveryFile[];
    hostKeyFingerprints: string[];
    pausedReason: string | null;
    failingSince: string | null;
    lastError: string | null;
    lastSuccess: string | null;
    verified: string | null;
    /** The API key or connected app that set the present location, `null` for a member in the console. */
    setUpBy: DeliverySetUpBy | null;
    created: string;
    updated: string;
}

/** A selected database, and the build of it last delivered. */
export interface DeliveryFile {
    datasetId: string;
    format: string;
    build: string | null;
    sha256: string | null;
    path: string | null;
    delivered: string | null;
}

export interface DeliverySetUpBy {
    type: string;
    id: string;
    name: string | null;
}

/** How many destinations of one kind the organization may have, and has. */
export interface DeliveryLimit {
    max: number;
    used: number;
}

export interface DeliveryDestinationList {
    rc: string;
    destinations: DeliveryDestination[];
    /** By kind, as the API names it. */
    limits: Record<string, DeliveryLimit>;
}

export interface DeliveryDestinationResult {
    rc: string;
    destination: DeliveryDestination;
    /** What to configure on your side, its members depending on the kind, as served. */
    setup: Record<string, unknown>;
    /** A webhook's signing secret, when this call made one. Printing this answer hides it; a copy of it does not. */
    signingSecret?: string;
}

export interface DeliveryTestStep {
    step: string;
    ok: boolean;
    warning?: boolean;
    code?: string;
    detail?: string;
}

export interface DeliveryTestResult {
    rc: string;
    /** Whether every required step passed: a test that fails is this answer with `false`, not an error. */
    ok: boolean;
    steps: DeliveryTestStep[];
    fingerprints?: string[];
}

export interface DeliveryNowResult {
    rc: string;
    /** The files to be delivered, 0 when up to date, `undefined` when it could not be told. */
    due?: number;
}

export interface DeliveryAttempt {
    id: string;
    destinationId: string;
    destinationName: string;
    kind: string;
    datasetId: string | null;
    format: string | null;
    build: string | null;
    outcome: string;
    trigger: string;
    errorCode: string | null;
    error: string | null;
    bytes: number | null;
    durationMs: number | null;
    created: string;
}

export interface DeliveryHistory {
    rc: string;
    total: number;
    attempts: DeliveryAttempt[];
}

export interface DeliveryWebhookAttempt {
    id: string;
    msgId: string;
    eventType: string | null;
    dataset: string | null;
    statusCode: number;
    status: number;
    response: string;
    created: string;
}

export interface DeliveryWebhookAttempts {
    rc: string;
    attempts: DeliveryWebhookAttempt[];
    /** The `iterator` for older events, `null` when there are none. */
    next: string | null;
}

export interface UsageQuery extends AccountOptions {
    /** A `Date` or an RFC 3339 string. */
    since?: Date | string;
    until?: Date | string;
    /** `status` or `key`, to split the counts. */
    by?: string;
}

export interface UsageTopQuery extends AccountOptions {
    /** The property to count, such as `status`, `key`, `client_ip` or `country`. */
    by: string;
    since?: Date | string;
    until?: Date | string;
}

export interface UsagePoint {
    time: string;
    count: number;
}

export interface UsageSeries {
    value: string;
    label: string;
    total: number;
    points: UsagePoint[];
}

export interface Usage {
    rc: string;
    since: string;
    until: string;
    /** `hour` or `day`. */
    grain: string;
    /** Whether these are the counts the quota and invoices use. */
    exact: boolean;
    total: number;
    series: UsageSeries[];
}

export interface UsageRankingRow {
    value: string;
    label: string;
    count: number;
}

export interface UsageRanking {
    rc: string;
    since: string;
    until: string;
    by: string;
    /** `null` when only the most frequent values are recorded. */
    total: number | null;
    /** The last UTC day with classified lookups. */
    through: string | null;
    rows: UsageRankingRow[];
}

export interface UsageAlert {
    id: string;
    /** Empty when it has none. */
    name: string;
    label: string;
    thresholdPct: number;
    created: string;
    updated: string;
}

export interface UsageAlertList {
    rc: string;
    alerts: UsageAlert[];
    max: number;
}

export interface UsageAlertCreateRequest {
    name?: string;
    /** The share of the quota that sends the alert, in percent. */
    thresholdPct: number;
}

/** A member left out keeps its value. An empty `name` removes the name. */
export interface UsageAlertUpdateRequest {
    name?: string;
    thresholdPct?: number;
}

export interface ApiKeyCreateRequest {
    name: string;
    /** What the new key may do, such as `ip.lookup` or `db.download`. Required when an API key asks. */
    allowedScopes?: string[];
    /** The addresses and CIDR ranges it accepts requests from. */
    allowedCidrs?: string[];
    /** When it expires, a `Date` or an RFC 3339 string; `null` never ends. Left out when `undefined`. */
    expires?: Date | string | null;
}

/** A new or rotated key. `key` is the secret, served here once. Printing this answer hides it; a copy does not. */
export interface CreatedApiKey {
    rc: string;
    id: string;
    name?: string;
    key: string;
    keyPrefix?: string;
    allowedCidrs?: string[];
    allowedScopes?: string[];
    /** `null` when it does not expire; absent after a rotation. */
    expires?: string | null;
}

export interface BillingOrgPlan {
    key: string;
    name: string;
    interval: string | null;
}

export interface BillingScheduledPlan {
    key: string;
    name: string;
    interval: string | null;
    effectiveAt: string | null;
}

export interface BillingPrice {
    interval: string;
    amountCents: number;
    /** Opens the console to review and pay. `null` where `blockedBy` says why. */
    paymentUrl: string | null;
}

export interface BillingPlan {
    key: string;
    name: string;
    tier: string;
    requestsPerMonth: number;
    overageCentsPer1000: number | null;
    prices: BillingPrice[];
}

export interface BillingPlans {
    rc: string;
    /** The ISO 4217 code of every amount. */
    currency: string;
    current: BillingOrgPlan;
    /** A change that takes effect at the end of the paid period, or `null`. */
    scheduled: BillingScheduledPlan | null;
    /** Why no price has a payment link, such as `BILLING` or `MANAGED`; `null` when they have. */
    blockedBy: string | null;
    plans: BillingPlan[];
}
