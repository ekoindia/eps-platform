import { loadConfig } from "./config";
import { createInMemoryKV } from "./store/kv";
import { createRedisKV } from "./store/redis";
import { createSecretBox, passThroughSecretBox } from "./store/secretbox";
import { createEkoClient } from "./clients/eko";
import { createConnectClient } from "./clients/connect";
import { createGoogleAdsClient } from "./clients/google-ads";
import { createZohoClient } from "./clients/zoho";
import { createGitHubClient } from "./clients/github";
import { createSessions } from "./auth/session";
import { createEkoAuthProvider } from "./auth/ekoProvider";
import { createConnectAuthProvider } from "./auth/connectProvider";
import { createApp } from "./http/app";
import { openPaletteStore, scheduleRetention } from "./analytics/paletteStore";
import { createSecurityLogger } from "./audit/securityLog";
import { createAccessLogger } from "./audit/accessLog";
import { createEkoLogger } from "./audit/ekoLog";
import { withStoreErrors } from "./store/storeError";
import type { KV } from "./store/kv";

/** A fully-wired app plus the config and store lifecycle handles around it. */
export interface BuiltApp {
	app: ReturnType<typeof createApp>;
	/** Configured listen port (Node/VM path only; unused on serverless). */
	port: number;
	/** Closes the KV connection (when Redis) and the search-log database. */
	closeStore?: () => Promise<void>;
}

/**
 * Wires config → KV (Redis or in-memory) → clients → sessions → Hono app.
 *
 * Side-effect-free (no `serve`, no signal handlers) so it is shared by both the
 * Node/VM entry (`index.ts`) and the Vercel serverless entry (`api/index.ts`).
 * When `redisUrl` is set the initial connect is awaited and throws on failure,
 * so callers never serve traffic against a dead store.
 *
 * @param env - Process environment to load config from.
 */
export async function buildApp(env: NodeJS.ProcessEnv): Promise<BuiltApp> {
	const cfg = loadConfig(env);

	let kv: KV;
	let readiness: (() => Promise<boolean>) | undefined;
	let closeStore: (() => Promise<void>) | undefined;
	const secretbox = cfg.redisUrl
		? createSecretBox(cfg.kvEncryptionKey!)
		: passThroughSecretBox;

	if (cfg.redisUrl) {
		// Startup-fatal: never serve traffic against a dead store.
		const redis = await createRedisKV(cfg.redisUrl, {
			rejectUnauthorized: cfg.redisTlsRejectUnauthorized,
		});
		kv = redis.kv;
		readiness = redis.ping;
		closeStore = redis.close;
		console.log("[eps-backend] KV backend: redis");
	} else {
		kv = createInMemoryKV();
		console.log("[eps-backend] KV backend: in-memory (single instance)");
	}

	// Wrap the store seam so any outage surfaces as a typed StoreUnavailableError
	// → 503 STORE_UNAVAILABLE (fail-closed by default), uniform across both
	// createApp and createSessions which share this instance.
	kv = withStoreErrors(kv);

	const eko = createEkoClient(
		cfg.eko,
		fetch,
		createEkoLogger({ level: cfg.eko.logLevel }),
	);

	// EKO_LOG_LEVEL governs BOTH upstream clients. connect-api lines are tagged
	// `connect_upstream` so the two transports stay separately greppable — the
	// absence of any connect-api logging is what made a one-line upstream
	// validation error read as an unexplained 502 in production.
	const connectLogger = createEkoLogger({
		level: cfg.eko.logLevel,
		type: "connect_upstream",
	});

	// Configuration-time choice, not a runtime failover: a connect-api outage
	// does NOT fall back to the direct path. Switching providers is a redeploy.
	// One client instance, shared by the auth provider and the Connect-widget
	// routes, so both spend the same timeout and base URL.
	const connect = cfg.connectApi
		? createConnectClient(cfg.connectApi, fetch, connectLogger)
		: undefined;
	const auth = connect
		? createConnectAuthProvider(connect, { kv, secretbox, cfg, eko })
		: createEkoAuthProvider(eko);
	console.log(`[eps-backend] auth provider: ${auth.name}`);
	if (cfg.devAdminLogin) {
		console.warn(
			"[eps-backend] DEV_ADMIN_LOGIN is ON — POST /auth/admin/dev-login grants admin without OAuth (local dev only)",
		);
	}

	// Opened before the app so a bad path or unwritable volume fails startup
	// loudly instead of silently dropping every search log.
	const paletteStore = openPaletteStore(cfg.analyticsDbPath ?? ":memory:");
	const stopRetention = scheduleRetention(paletteStore);
	console.log(
		`[eps-backend] search-log store: ${cfg.analyticsDbPath ?? "in-memory (lost on restart)"}`,
	);

	const app = createApp({
		cfg,
		kv,
		secretbox,
		readiness,
		securityLog: createSecurityLogger(),
		accessLog: createAccessLogger(),
		eko,
		auth,
		connect,
		zoho: createZohoClient(cfg.zoho),
		googleAds: cfg.googleAds && createGoogleAdsClient(cfg.googleAds),
		github: createGitHubClient(cfg.github),
		sessions: createSessions(cfg, kv, { secretbox }),
		paletteStore,
	});

	return {
		app,
		port: cfg.port,
		closeStore: async () => {
			stopRetention();
			paletteStore.close();
			if (closeStore) await closeStore();
		},
	};
}
