// What each account answer holds, by its members' names on the wire: which may be absent or null, and each one's type
// at any depth. One walk checks an answer against it and hands it back with camelCase names, leaving the keys of an
// open map (`config`, `setup`) and of a map keyed by data (`limits`) as served. The test holds every table to the
// generated types and each date to the spec's `format`.

import { isKind, type Kind } from './shapes.js';

export interface Field {
    kind: Kind | 'list' | 'values' | 'shape';
    optional?: boolean;
    nullable?: boolean;
    of?: Field;
    shape?: Shape;
}

export type Shape = Readonly<Record<string, Field>>;

const str: Field = { kind: 'string' };
const int: Field = { kind: 'integer' };
const num: Field = { kind: 'number' };
const bool: Field = { kind: 'boolean' };
const date: Field = { kind: 'date' };
const time: Field = { kind: 'date-time' };
// An object handed back as served.
const open: Field = { kind: 'object' };
const maybe = (field: Field): Field => ({ ...field, optional: true });
const orNull = (field: Field): Field => ({ ...field, nullable: true });
const list = (of: Field): Field => ({ kind: 'list', of: of });
const valuesOf = (of: Field): Field => ({ kind: 'values', of: of });
const object = (shape: Shape): Field => ({ kind: 'shape', shape: shape });

export const RC: Shape = { rc: str };

export const DELIVERY_FILE: Shape = {
    dataset_id: str, format: str, build: orNull(str), sha256: orNull(str), path: orNull(str), delivered: orNull(time),
};
export const DELIVERY_SET_UP_BY: Shape = { type: str, id: str, name: orNull(str) };
export const DELIVERY_DESTINATION: Shape = {
    id: str, kind: str, name: str, state: str, next: orNull(str), target: str, config: open, mode: orNull(str),
    retention_days: orNull(int), files: list(object(DELIVERY_FILE)), host_key_fingerprints: list(str),
    paused_reason: orNull(str), failing_since: orNull(time), last_error: orNull(str), last_success: orNull(time),
    verified: orNull(time), set_up_by: orNull(object(DELIVERY_SET_UP_BY)), created: time, updated: time,
};
export const DELIVERY_LIMIT: Shape = { max: int, used: int };
export const DELIVERY_DESTINATION_LIST: Shape = {
    rc: str, destinations: list(object(DELIVERY_DESTINATION)), limits: valuesOf(object(DELIVERY_LIMIT)),
};
export const DELIVERY_DESTINATION_RESULT: Shape = {
    rc: str, destination: object(DELIVERY_DESTINATION), setup: open, signing_secret: maybe(str),
};
export const DELIVERY_TEST_STEP: Shape = {
    step: str, ok: bool, warning: maybe(bool), code: maybe(str), detail: maybe(str),
};
export const DELIVERY_TEST_RESULT: Shape = {
    rc: str, ok: bool, steps: list(object(DELIVERY_TEST_STEP)), fingerprints: maybe(list(str)),
};
export const DELIVERY_NOW_RESULT: Shape = { rc: str, due: maybe(int) };
export const DELIVERY_ATTEMPT: Shape = {
    id: str, destination_id: str, destination_name: str, kind: str, dataset_id: orNull(str), format: orNull(str),
    build: orNull(str), outcome: str, trigger: str, error_code: orNull(str), error: orNull(str), bytes: orNull(int),
    duration_ms: orNull(int), created: time,
};
export const DELIVERY_HISTORY: Shape = { rc: str, total: int, attempts: list(object(DELIVERY_ATTEMPT)) };
export const DELIVERY_WEBHOOK_ATTEMPT: Shape = {
    id: str, msg_id: str, event_type: orNull(str), dataset: orNull(str), status_code: int, status: int, response: str,
    created: time,
};
export const DELIVERY_WEBHOOK_ATTEMPTS: Shape = {
    rc: str, attempts: list(object(DELIVERY_WEBHOOK_ATTEMPT)), next: orNull(str),
};
export const DELIVERY_SECRET: Shape = { rc: str, secret: str };
export const DELIVERY_ROTATED_SECRET: Shape = { rc: str, signing_secret: maybe(str) };

export const USAGE_POINT: Shape = { time: time, count: int };
export const USAGE_SERIES: Shape = { value: str, label: str, total: int, points: list(object(USAGE_POINT)) };
export const USAGE: Shape = {
    rc: str, since: time, until: time, grain: str, exact: bool, total: int, series: list(object(USAGE_SERIES)),
};
export const USAGE_RANKING_ROW: Shape = { value: str, label: str, count: int };
export const USAGE_RANKING: Shape = {
    rc: str, since: time, until: time, by: str, total: orNull(int), through: orNull(date),
    rows: list(object(USAGE_RANKING_ROW)),
};
export const USAGE_ALERT: Shape = { id: str, name: str, label: str, threshold_pct: int, created: time, updated: time };
export const USAGE_ALERT_LIST: Shape = { rc: str, alerts: list(object(USAGE_ALERT)), max: int };
export const USAGE_ALERT_RESULT: Shape = { rc: str, alert: object(USAGE_ALERT) };

export const CREATED_API_KEY: Shape = {
    rc: str, id: str, name: maybe(str), key: str, key_prefix: maybe(str), allowed_cidrs: maybe(list(str)),
    allowed_scopes: maybe(list(str)), expires: maybe(orNull(time)),
};

export const BILLING_ORG_PLAN: Shape = { key: str, name: str, interval: orNull(str) };
export const BILLING_SCHEDULED_PLAN: Shape = {
    key: str, name: str, interval: orNull(str), effective_at: orNull(time),
};
export const BILLING_PRICE: Shape = { interval: str, amount_cents: int, payment_url: orNull(str) };
export const BILLING_PLAN: Shape = {
    key: str, name: str, tier: str, requests_per_month: int, overage_cents_per_1000: orNull(num),
    prices: list(object(BILLING_PRICE)),
};
export const BILLING_PLANS: Shape = {
    rc: str, currency: str, current: object(BILLING_ORG_PLAN), scheduled: orNull(object(BILLING_SCHEDULED_PLAN)),
    blocked_by: orNull(str), plans: list(object(BILLING_PLAN)),
};

/** Thrown by `decode` for a value the table does not allow; it holds none of the answer. */
export const UNREADABLE = Symbol('unreadable');

/** The answer the table describes, its members named in camelCase. A member the table does not name is left out. */
export function decode(value: unknown, shape: Shape): unknown {
    return read(value, object(shape));
}

function read(value: unknown, field: Field): unknown {
    if (value === null && field.nullable === true) {
        return null;
    }
    switch (field.kind) {
        case 'list':
            if (!Array.isArray(value)) {
                throw UNREADABLE;
            }
            return value.map((entry) => read(entry, field.of!));
        case 'values':
            return Object.fromEntries(
                Object.entries(anObject(value)).map(([key, entry]) => [key, read(entry, field.of!)]),
            );
        case 'shape': {
            const served = anObject(value);
            const out: Record<string, unknown> = {};
            for (const [name, member] of Object.entries(field.shape!)) {
                const entry = served[name];
                if (entry !== undefined) {
                    out[camel(name)] = read(entry, member);
                } else if (member.optional !== true) {
                    throw UNREADABLE;
                }
            }
            return out;
        }
        default:
            if (!isKind(value, field.kind)) {
                throw UNREADABLE;
            }
            return value;
    }
}

function anObject(value: unknown): Record<string, unknown> {
    if (!isKind(value, 'object')) {
        throw UNREADABLE;
    }
    return value as Record<string, unknown>;
}

function camel(name: string): string {
    return name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}
