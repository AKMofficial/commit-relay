export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export type LogFn = (
  level: LogLevel,
  event: string,
  fields?: Record<string, unknown>,
) => void;
import { redactText } from '../security/redact.ts';
// The `ver` field is the package version; read it from the manifest so
// the two cannot drift on a version bump.
import pkg from '../../package.json' with { type: 'json' };

export type Target = 'workers' | 'node';

const ORDER: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};

const SERVICE = 'commit-relay';
const VERSION: string = pkg.version;

export interface LoggerOptions {
  level: LogLevel;
  target: Target;
  /** Full payloads are trace-level AND gated on LOG_PAYLOADS. */
  payloads?: boolean;
  version?: string;
  now?: () => number;
}

/** The log schema names the GitHub delivery GUID `delivery` while call sites carry
 *  `deliveryId`, so log.ts, which owns the field names, normalises it. */
const RENAMED: Record<string, string> = { deliveryId: 'delivery' };

const FULL_SHA = /^[0-9a-f]{40}$/;

/** Logs carry the short id. Normalising here, where the field names are already
 *  owned, keeps every `sha:` call site from having to remember `.slice(0, 7)`. */
function normalize(name: string, value: unknown): unknown {
  if (name !== 'sha' || typeof value !== 'string') return value;
  return FULL_SHA.test(value) ? value.slice(0, 7) : value;
}

/** Runs on every string value at any depth, so an unusual field name cannot bypass
 *  it, and before JSON escaping, so a mask can never swallow an escape and leave a
 *  line that no longer parses. */
function redactValue(_key: string, value: unknown): unknown {
  return typeof value === 'string' ? redactText(value) : value;
}

export function parseLevel(value: string | undefined, fallback: LogLevel = 'info'): LogLevel {
  const v = (value ?? '').toLowerCase();
  return v in ORDER ? (v as LogLevel) : fallback;
}

/**
 * `t lvl evt svc ver tgt` are written first, so a truncated line still
 * identifies itself.
 */
export function createLogger(options: LoggerOptions): LogFn {
  const threshold = ORDER[options.level];
  const version = options.version ?? VERSION;
  const now = options.now ?? Date.now;

  const payloads = options.payloads ?? false;

  return (level, event, fields) => {
    if (ORDER[level] < threshold) return;
    if (level === 'trace' && !payloads) return;

    const line: Record<string, unknown> = {
      t: new Date(now()).toISOString(),
      lvl: level,
      evt: event,
      svc: SERVICE,
      ver: version,
      tgt: options.target,
    };

    if (fields) {
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) continue;
        const name = RENAMED[key] ?? key;
        if (name in line) continue; // the six required fields are not overridable
        line[name] = normalize(name, value);
      }
    }

    let serialized: string;
    try {
      serialized = JSON.stringify(line, redactValue);
    } catch {
      // A field carrying a cycle or a BigInt must not take the process down, so only
      // the fields that are certain to serialize are kept.
      const safe = Object.entries(line).filter(
        ([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value),
      );
      serialized = JSON.stringify({ ...Object.fromEntries(safe), unserializable: true }, redactValue);
    }
    console.log(serialized);
  };
}

/** Keys are per repo, so the map is capped like the webhook's auth-collapse map. */
export const THROTTLE_MAX_KEYS = 10_000;

/** Pre-auth and overload lines, which a caller can trigger at request rate. */
export const NOISE_LOG_WINDOW_MS = 60_000;
/** Credential failures, once per repo per hour. */
export const AUTH_LOG_WINDOW_MS = 3_600_000;

const lastEmitted = new Map<string, number>();

/**
 * True at most once per key per window, so repeated authentication failures
 * collapse to once per repo per hour rather than once per commit.
 */
export function throttled(key: string, windowMs: number, now: number): boolean {
  const previous = lastEmitted.get(key);
  if (previous !== undefined && now - previous < windowMs) return false;
  // Re-inserting moves the key to the end, so the first key is the oldest.
  lastEmitted.delete(key);
  if (lastEmitted.size >= THROTTLE_MAX_KEYS) {
    const oldest = lastEmitted.keys().next().value;
    if (oldest !== undefined) lastEmitted.delete(oldest);
  }
  lastEmitted.set(key, now);
  return true;
}

export function resetThrottle(): void {
  lastEmitted.clear();
}

export interface PayloadLoggingConfig {
  LOG_LEVEL: string;
  LOG_PAYLOADS: boolean;
}

/** The single wording of the boot warning, so the config loader's warning list
 *  and warnPayloadLogging cannot drift apart. */
export function payloadLoggingFields(cfg: PayloadLoggingConfig): Record<string, unknown> {
  return {
    level: cfg.LOG_LEVEL,
    effective: cfg.LOG_LEVEL === 'trace',
    warning:
      'raw webhook bodies are written to your log sink, including private-repo commit messages and file paths',
  };
}

export function warnPayloadLogging(cfg: PayloadLoggingConfig, log: LogFn): void {
  if (!cfg.LOG_PAYLOADS) return;
  log('warn', 'log_payloads_enabled', payloadLoggingFields(cfg));
}

/** True only for trace + LOG_PAYLOADS, so a call site can skip building an
 *  expensive trace field rather than hand it to a gate that discards it. */
export function payloadsEnabled(cfg: PayloadLoggingConfig): boolean {
  return cfg.LOG_PAYLOADS && parseLevel(cfg.LOG_LEVEL) === 'trace';
}

/** The only logger constructor the running targets use, so the LOG_PAYLOADS
 *  gate cannot be reachable in the unit tests and unreachable in production. */
export function loggerFor(cfg: PayloadLoggingConfig, target: Target): LogFn {
  return createLogger({
    level: parseLevel(cfg.LOG_LEVEL),
    target,
    payloads: cfg.LOG_PAYLOADS,
  });
}
