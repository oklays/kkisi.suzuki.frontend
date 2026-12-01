/**
 * Server-side switches for the unfinished public savings feature. Both default OFF: with them off every public savings
 * page answers 404, the console entry is hidden and every API answers 503 before any configuration or database access.
 */
type Env = Record<string, string | undefined>;

/** Loopback synthetic staging only; the service additionally refuses any non-loopback, non-sentinel database. */
export function publicSavingsStagingEnabled(env: Env = process.env): boolean {
  return env.PSS_LOCAL_STAGING === '1';
}

/** Production secure link (spec 22): the real feature database, WhatsApp/SMTP delivery and the live KOSIPA intake. */
export function publicSavingsProductionEnabled(env: Env = process.env): boolean {
  return env.PSS_PRODUCTION === '1';
}

/** The member-facing page: local staging or production. */
export function publicSavingsPageEnabled(env: Env = process.env): boolean {
  return publicSavingsStagingEnabled(env) || publicSavingsProductionEnabled(env);
}

/** Console management needs real console auth AND a service it manages (staging or production). */
export function publicSavingsConsoleEnabled(env: Env = process.env): boolean {
  return publicSavingsPageEnabled(env) && env.PSS_OPERATOR_AUTH === 'CONSOLE';
}

/** Existing-member UAT remains capture-only and requires its own local opt-in. */
export function publicSavingsReplicaUatEnabled(env: Env = process.env): boolean {
  return env.PSS_LOCAL_REPLICA_UAT === '1' && env.APP_ENV !== 'production';
}
