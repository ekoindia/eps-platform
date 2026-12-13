import type { Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { AuthProvider } from "../auth/provider";
import type { SessionClaim, Sessions } from "../auth/session";
import { ACCESS_COOKIE } from "../auth/session";
import type { EkoClient } from "../clients/eko";
import type { ZohoClient } from "../clients/zoho";
import type { Config } from "../config";
import { buildMeView } from "../identity/me";
import type {
	Attribution,
	BusinessDetails,
	SignupService,
	SignupState,
} from "../signup/service";
import { ATTRIBUTION_KEYS, SignupStepError } from "../signup/service";
import { AppError } from "./errors";
import type { AppEnv } from "./requestId";

/**
 * Indian PAN: three letters, one of the ten allocated holder-category letters,
 * a letter, four digits, a letter. Mirrors the client's `panCategory.ts`.
 */
const PAN_PATTERN = /^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$/;

/** Indian postal code: exactly six digits. Mirrors `BUSINESS_RULES` below. */
const PINCODE_PATTERN = /^\d{6}$/;

/**
 * Trust-boundary rules for the Business Details step, mirroring the client's
 * `businessFields.ts`. The duplication is deliberate — the client's copy is for
 * feedback, this one is enforcement, exactly as `PAN_PATTERN` is duplicated
 * between `PanStep.tsx` and this file.
 *
 * `current_address_state` is checked for shape only, NOT against the 36-value
 * enum: this package cannot import the client's list, and a second verbatim copy
 * would start silently rejecting users the day the two drift apart. Interaction
 * 522 is the authority on which state names it accepts.
 */
const BUSINESS_RULES: Record<
	string,
	{ pattern: RegExp; min: number; max: number; required: boolean }
> = {
	// Must contain a letter — a digits-only value (e.g. the mobile number
	// upstream now echoes as `name`) is never a business name.
	name: {
		pattern: /^(?=.*[a-zA-Z])[-a-zA-Z0-9 ,./:]+$/,
		min: 2,
		max: 100,
		required: true,
	},
	// 1-5 plus Individual's 7 — the exact value set of the client's COMPANY_TYPES.
	company_type: { pattern: /^(?:[1-5]|7)$/, min: 1, max: 1, required: true },
	authorized_signatory_name: {
		pattern: /^[a-zA-Z][a-zA-Z .]{1,49}$/,
		min: 2,
		max: 50,
		required: true,
	},
	email: {
		pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
		min: 5,
		max: 100,
		required: true,
	},
	current_address_line1: { pattern: /^.+$/, min: 10, max: 200, required: true },
	current_address_line2: { pattern: /^.*$/, min: 0, max: 200, required: false },
	current_address_district: {
		pattern: /^[a-zA-Z ]+$/,
		min: 2,
		max: 50,
		required: true,
	},
	current_address_state: { pattern: /^.+$/, min: 2, max: 60, required: true },
	current_address_pincode: {
		pattern: /^\d{6}$/,
		min: 6,
		max: 6,
		required: true,
	},
};

/**
 * Longest attribution value forwarded upstream. Click ids are opaque, so an
 * over-long one is dropped rather than truncated into a useless prefix.
 */
const ATTRIBUTION_MAX_LEN = 200;

/**
 * Narrows a request body to the allowlisted attribution keys.
 *
 * Best-effort by design: attribution must never block account creation, so
 * this never throws — a missing, malformed or non-string value is simply
 * left out, and unknown keys are ignored.
 *
 * @param body - Untrusted JSON body.
 */
export function parseAttribution(body: unknown): Attribution {
	const src =
		body && typeof body === "object" ? (body as Record<string, unknown>) : {};
	const out: Attribution = {};
	for (const key of ATTRIBUTION_KEYS) {
		const raw = src[key];
		if (typeof raw !== "string") continue;
		const value = raw.trim();
		if (value && value.length <= ATTRIBUTION_MAX_LEN) out[key] = value;
	}
	return out;
}

/**
 * Validates and narrows a request body to exactly the nine business fields.
 *
 * Only known keys are copied out, so an attacker cannot smuggle extra form
 * fields (`mobile`, `org_id`, …) through to the upstream interaction.
 *
 * @param body - Untrusted JSON body.
 * @returns The nine fields as strings.
 * @throws {AppError} 400 INVALID_INPUT on the first field that fails.
 */
function parseBusiness(body: unknown): BusinessDetails {
	const src = (body ?? {}) as Record<string, unknown>;
	const out: Record<string, string> = {};
	for (const [field, rule] of Object.entries(BUSINESS_RULES)) {
		const rawValue = src[field];
		const value = typeof rawValue === "string" ? rawValue.trim() : "";
		if (!value) {
			if (rule.required) {
				throw new AppError(400, "INVALID_INPUT", `${field} is required.`);
			}
			out[field] = "";
			continue;
		}
		if (
			value.length < rule.min ||
			value.length > rule.max ||
			!rule.pattern.test(value)
		) {
			throw new AppError(400, "INVALID_INPUT", `${field} is not valid.`);
		}
		out[field] = value;
	}
	return out as unknown as BusinessDetails;
}

/**
 * Mounts the self-serve signup routes.
 *
 * Every route requires a signup session and reads the mobile from the session
 * claim — never from the request body, so one signed-up user cannot drive
 * another's onboarding.
 */
export function mountSignup(
	app: Hono<AppEnv>,
	deps: {
		sessions: Sessions;
		signup: SignupService;
		eko: EkoClient;
		zoho: ZohoClient;
		cfg: Config;
		auth: AuthProvider;
		/**
		 * Sends the "signup complete" Google Ads conversion for a Lead. Absent
		 * when Google Ads is not configured. See `signup/ads-conversion.ts`.
		 */
		recordSignupConversion?: (leadId: string) => Promise<void>;
	},
): void {
	// `cfg` is accepted for interface parity with the rest of the BFF's mount
	// functions but no longer read here: the session upgrade below only mints
	// on a `found` profile, which always carries its own `orgId` (no
	// `cfg.eko.defaultOrgId` fallback needed).
	const { sessions, signup, eko, zoho, auth, recordSignupConversion } = deps;

	/**
	 * Resolves the caller's claim, or throws unless this is a signup session.
	 *
	 * Returns the whole claim rather than just the mobile because the upgrade in
	 * `respond` has to carry the `sid` across — see the comment there.
	 */
	async function requireSignupSession(
		c: Context<AppEnv>,
	): Promise<SessionClaim> {
		const token = getCookie(c, ACCESS_COOKIE);
		const claim = token ? await sessions.verifyAccess(token) : null;
		if (!claim) throw new AppError(401, "NO_SESSION", "Not authenticated");
		if (claim.role !== "signup") {
			throw new AppError(
				403,
				"NOT_SIGNUP_SESSION",
				"This account has already completed signup.",
			);
		}
		return claim;
	}

	/** Maps a step failure to a 400 carrying the upstream's own message. */
	function toAppError(e: unknown): never {
		if (e instanceof SignupStepError) {
			// `-1` marks a refusal raised here, not by upstream: tagging it `api`
			// sends ops to Eko for a failure that never reached them (the
			// 2026-11-06 agreement-id case did exactly that).
			if (e.responseTypeId === -1) {
				throw new AppError(400, "STEP_FAILED", e.message, e.details);
			}
			throw AppError.fromUpstream(400, "STEP_FAILED", e.message, e.details);
		}
		throw e;
	}

	/**
	 * Sends `state` as the response, first upgrading a completed user off their
	 * signup session.
	 *
	 * The design spec requires: once onboarding is done (`profile.onboarding
	 * === 0`), the BFF mints a real developer session in place of the signup
	 * session — otherwise the wizard's next `/me` call still sees
	 * `role === "signup"` and re-renders itself forever. This is the one place
	 * that happens: every signup route funnels its successful response through
	 * here, including `/signup/state`, so a user who finished onboarding but
	 * still holds a stale signup cookie (e.g. reloaded mid-navigation) gets
	 * upgraded on their next visit too, not only at the instant of PIN submit.
	 *
	 * The minted claim mirrors `POST /auth/otp/verify`'s `found`-profile branch
	 * exactly (same shape, same cookie helpers) so the two paths converge on one
	 * kind of developer session.
	 *
	 * If the upgrade's profile re-fetch fails, the request still succeeds with
	 * the (unupgraded) `done` state — onboarding itself already succeeded
	 * upstream, and the user can retry the upgrade on their next
	 * `/signup/state` call rather than seeing this request fail.
	 * @param sid - The signup claim's session id, when it has one. Carried into
	 *   the developer claim; see the comment at the claim itself.
	 */
	async function respond(
		c: Context<AppEnv>,
		mobile: string,
		state: SignupState,
		sid?: string,
	): Promise<Response> {
		if (state.status === "done") {
			// Before, and independent of, the session upgrade below: onboarding is
			// already complete upstream, so an upgrade that bails or fails must not
			// cost the conversion. The recorder dedupes repeat visits itself.
			if (recordSignupConversion && state.crmLeadId) {
				const leadId = state.crmLeadId;
				// ponytail: fire-and-forget keeps Zoho + Google off the response
				// path. Safe on the long-lived VM process; a serverless deploy
				// (api/index.ts) could freeze it mid-flight — await it there.
				void recordSignupConversion(leadId).catch((err) => {
					console.error("[ads] signup conversion failed (stays pending)", {
						leadId,
						err,
					});
				});
			}
			try {
				const profile = await eko.getProfile({
					mobile,
					xRealIp: c.req.header("x-real-ip"),
				});
				// Only a genuinely `found` profile may mint a developer session.
				// `buildMeView` never throws — `inactive` resolves to
				// `{state:"inactive"}` and `not_allowed`/`error` both resolve to
				// `{state:"unknown", profile:null}` — so gating on its output would
				// silently mint a session for exactly the profiles
				// `POST /auth/otp/verify` refuses outright (403 ACCOUNT_INACTIVE /
				// 403 NOT_ALLOWED / 502). The realistic trigger is a transient
				// upstream flake (`error`): without this guard it would upgrade an
				// unverified profile. No upgrade here just means the next
				// /signup/state call retries it.
				console.log("[signup] upgrade", {
					mobile,
					sid: sid?.slice(0, 8) ?? "<none>",
					profileKind: profile.kind,
				});
				if (profile.kind !== "found") return c.json(state);
				const view = await buildMeView(mobile, profile, (m) =>
					zoho.findLead(m),
				);
				const claim = {
					sub: mobile,
					role: "developer" as const,
					// A `found` profile always carries a real orgId — no default-org
					// fallback needed (unlike the `unknown`/`inactive` kinds above).
					orgId: profile.profile.orgId,
					zohoId: view.zohoId ?? undefined,
					// The upstream session material sealed at `ca:<sid>` when this user
					// verified their OTP belongs to the person, not to the claim that
					// happened to be minted first. Dropping the sid here orphaned it: the
					// replacement cookie could no longer reach `/connect/*`, `/dashboard`
					// or `/notifications` (all of which fail closed on a missing sid), so
					// a user who had just finished onboarding lost the entitlement-gated
					// half of the console — Upload Documents among it — until they logged
					// out and back in.
					sid,
				};
				const access = await sessions.mintAccess(claim);
				const refresh = await sessions.issueRefresh(claim);
				c.header("Set-Cookie", sessions.accessCookie(access), { append: true });
				c.header("Set-Cookie", sessions.refreshCookie(refresh), {
					append: true,
				});
				// The upstream access token was minted at OTP verify, while this user
				// was still mid-onboarding, so the roles baked into it predate the
				// account they now have. Rotate it here or `/transactions/wlc` keeps
				// answering with the old entitlements for the life of the token.
				//
				// Deliberately after the cookies and in its own catch: a rotation that
				// fails leaves credentials that are stale but working, whereas failing
				// the upgrade would strand the wizard on its final card forever — the
				// client only re-checks `/me` when the signup status changes, and it
				// cannot change again.
				if (sid && auth.refreshEntitlements) {
					try {
						await auth.refreshEntitlements(sid);
						// "requested", not "done": the provider logs its own outcome
						// (`[connect-auth] rotated` / `collapsed` / `no stored session`).
						console.log("[signup] entitlement refresh requested", {
							mobile,
							sid: sid.slice(0, 8),
						});
					} catch (err) {
						console.error("[signup] upstream entitlement refresh failed", {
							mobile,
							sid: sid.slice(0, 8),
							err,
						});
					}
				} else {
					// A completed signup that CANNOT refresh entitlements ships a stale
					// upstream token for the life of the session — the exact symptom
					// being hunted in prod, so the skip must be visible.
					console.warn("[signup] entitlement refresh unavailable", {
						mobile,
						hasSid: Boolean(sid),
						provider: auth.name,
					});
				}
			} catch (err) {
				// ponytail: onboarding already succeeded upstream — never fail this
				// request over the upgrade. The signup cookie stays valid and the
				// next /signup/state call retries the upgrade. The likely trigger is
				// a `mintAccess` / `issueRefresh` / `zoho.findLead` failure — an
				// `eko.getProfile` failure is already captured by `ekoLog` above, so
				// this is just a backstop log for troubleshooting the rest.
				console.error("[signup] session upgrade failed", err);
			}
		}
		return c.json(state);
	}

	app.get("/signup/state", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		try {
			return await respond(
				c,
				mobile,
				await signup.getState(mobile, c.req.header("x-real-ip")),
				sid,
			);
		} catch (e) {
			toAppError(e);
		}
	});

	app.post("/signup/profile", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		const attribution = parseAttribution(await c.req.json().catch(() => ({})));
		try {
			return await respond(
				c,
				mobile,
				await signup.createProfile(
					mobile,
					attribution,
					c.req.header("x-real-ip"),
				),
				sid,
			);
		} catch (e) {
			toAppError(e);
		}
	});

	app.post("/signup/pan", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		const { pan } = await c.req.json().catch(() => ({}));
		// Validate at the trust boundary; the client's check is only for feedback.
		const normalized = String(pan ?? "").toUpperCase();
		if (!PAN_PATTERN.test(normalized)) {
			throw new AppError(
				400,
				"INVALID_INPUT",
				"Enter a valid 10-character PAN.",
			);
		}
		try {
			return await respond(
				c,
				mobile,
				await signup.submitPan(mobile, normalized, c.req.header("x-real-ip")),
				sid,
			);
		} catch (e) {
			toAppError(e);
		}
	});

	app.post("/signup/business", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		const details = parseBusiness(await c.req.json().catch(() => ({})));
		try {
			return await respond(
				c,
				mobile,
				await signup.submitBusiness(mobile, details, c.req.header("x-real-ip")),
				sid,
			);
		} catch (e) {
			toAppError(e);
		}
	});

	/**
	 * Looks up the city and state for a PIN code, so the Business step can fill
	 * two fields the user would otherwise type.
	 *
	 * Runs interaction 353 against the SimpliBank upstream, the same transport as
	 * every other signup step. NOT 10027 — that id lives on connect-api, which a
	 * signup-role session has no route to.
	 *
	 * Deliberately does NOT go through `respond`: it returns no onboarding state,
	 * so there is nothing to upgrade a completed session on. A PIN code upstream
	 * does not recognise is an ordinary `{ city: null, state: null }` answer, not
	 * an error — the client silently leaves both fields editable.
	 */
	app.get("/signup/pincode", async (c) => {
		const { sub: mobile } = await requireSignupSession(c);
		const pincode = c.req.query("pincode") ?? "";
		if (!PINCODE_PATTERN.test(pincode)) {
			throw new AppError(
				400,
				"INVALID_INPUT",
				"Enter a valid 6-digit PIN code.",
			);
		}
		const outcome = await signup.lookupPincode(
			mobile,
			pincode,
			c.req.header("x-real-ip"),
		);
		if (outcome.ok) return c.json({ city: outcome.city, state: outcome.state });
		// 502, not a 4xx: this fires only when upstream answered OK and then
		// omitted the payload, which is our integration being broken rather than
		// the caller's input. Answering 200 with nulls instead is exactly how a
		// dead lookup would hide as a run of unrecognised PIN codes.
		throw new AppError(502, "PINCODE_LOOKUP_FAILED", outcome.message);
	});

	app.post("/signup/pin", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		const { pin1, pin2 } = await c.req.json().catch(() => ({}));
		if (!pin1 || !pin2) {
			throw new AppError(400, "INVALID_INPUT", "Both PIN fields are required.");
		}
		try {
			return await respond(
				c,
				mobile,
				await signup.submitPin(
					mobile,
					String(pin1),
					String(pin2),
					// Authenticates the connect-api call for the substitution keys.
					sid,
					c.req.header("x-real-ip"),
				),
				sid,
			);
		} catch (e) {
			toAppError(e);
		}
	});

	// Fetch the provider signing URL for the Sign Agreement step. Read-only —
	// it doesn't change signup status, so it returns the URL directly rather
	// than routing through `respond()`.
	app.get("/signup/agreement/url", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		// The browser mints one of these per attempt — 10 opaque characters — and
		// shows it to the user when preparing the document fails. Logging it against this
		// request's id is what makes a quoted reference resolvable — without it the
		// string is visible to support but greppable nowhere. Client-supplied, so
		// it is stripped to the character set of the format that produced it and
		// capped: anything else is not a reference, and an unbounded raw string
		// with newlines in it would be a log-injection vector.
		const clientRef = (c.req.query("client_ref_id") ?? "")
			.replace(/[^A-Za-z0-9-]/g, "")
			.slice(0, 32);
		try {
			return c.json(
				await signup.getAgreementUrl(mobile, sid, c.req.header("x-real-ip")),
			);
		} catch (e) {
			if (clientRef) {
				console.error("[signup] agreement url failed", {
					rid: c.get("rid"),
					clientRef,
				});
			}
			toAppError(e);
		}
	});

	app.post("/signup/agreement", async (c) => {
		const { sub: mobile, sid } = await requireSignupSession(c);
		const { document_id } = await c.req.json().catch(() => ({}));
		// `document_id` comes from this user's own /signup/agreement/url response
		// and is forwarded verbatim to upstream 293 (the authority on it). It is
		// empty only in the already-signed branch, so it is not rejected here.
		try {
			return await respond(
				c,
				mobile,
				await signup.submitSignAgreement(
					mobile,
					String(document_id ?? ""),
					sid,
					c.req.header("x-real-ip"),
				),
				sid,
			);
		} catch (e) {
			toAppError(e);
		}
	});
}
