import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AuthProvider } from "../auth/provider";
import type { Sessions } from "../auth/session";
import type { EkoClient } from "../clients/eko";
import type { ZohoClient } from "../clients/zoho";
import type { Config } from "../config";
import type { SignupService, SignupState } from "../signup/service";
import { SignupStepError } from "../signup/service";
import { AppError, errorBody, profileIncomplete } from "./errors";
import type { AppEnv } from "./requestId";
import { mountSignup } from "./signup";

const inProgress: SignupState = {
	mobile: "9990000001",
	status: "in_progress",
	steps: [
		{ role: 13000, label: "PAN Details" },
		{ role: 12600, label: "Set Secret PIN" },
	],
	currentRole: 13000,
};

const foundProfile = {
	name: "Jane",
	email: "jane@example.com",
	mobile: "9990000001",
	code: 1,
	userType: "23",
	ekoUserId: "eko-1",
	roleList: [],
	orgId: 42,
	onboarding: 0,
	zohoId: "zoho-1",
	onboardingSteps: [],
};

const cfgStub = { eko: { defaultOrgId: 1 } } as unknown as Config;

/**
 * Builds an app with a session double that returns `role` for any cookie.
 *
 * The claim carries a `sid` by default, matching what the connect provider mints
 * at OTP verify — the upgrade has to carry it across, so the default has to have
 * one. Pass `sessions.verifyAccess` to model the sid-less direct `eko` provider.
 */
function harness(
	role: string | null,
	signup: Partial<SignupService>,
	overrides: {
		eko?: Partial<EkoClient>;
		zoho?: Partial<ZohoClient>;
		cfg?: Config;
		sessions?: Partial<Sessions>;
		auth?: Partial<AuthProvider>;
		recordSignupConversion?: (leadId: string) => Promise<void>;
	} = {},
) {
	const app = new Hono<AppEnv>();
	// Mirrors app.ts's onError: AppError maps to its own status/code/message
	// (plus any upstream `details`); anything else is an unhandled 500.
	// errorBody takes (code, message, details), not the error itself — the
	// status always travels as c.json's 2nd argument.
	app.onError((err, c) => {
		if (err instanceof AppError) {
			return c.json(
				errorBody(err.code, err.message, err.details, err.source),
				err.status as never,
			);
		}
		return c.json(errorBody("UPSTREAM_ERROR", "Something went wrong"), 500);
	});
	const sessions = {
		verifyAccess: vi
			.fn()
			.mockResolvedValue(
				role ? { sub: "9990000001", role, orgId: 1, sid: "sid-1" } : null,
			),
		mintAccess: vi.fn().mockResolvedValue("access-token"),
		issueRefresh: vi.fn().mockResolvedValue("refresh-token"),
		accessCookie: vi.fn().mockReturnValue("eps_at=access-token; HttpOnly"),
		refreshCookie: vi.fn().mockReturnValue("eps_rt=refresh-token; HttpOnly"),
		...overrides.sessions,
	} as unknown as Sessions;
	const eko = {
		getProfile: vi.fn().mockResolvedValue({
			kind: "found",
			responseTypeId: 1,
			profile: foundProfile,
		}),
		...overrides.eko,
	} as unknown as EkoClient;
	const zoho = {
		findLead: vi.fn().mockResolvedValue(false),
		getLead: vi.fn().mockResolvedValue(null),
		updateLead: vi.fn().mockResolvedValue(undefined),
		...overrides.zoho,
	} as unknown as ZohoClient;
	const cfg = overrides.cfg ?? cfgStub;
	const auth = {
		name: "connect",
		refreshEntitlements: vi.fn().mockResolvedValue(undefined),
		...overrides.auth,
	} as unknown as AuthProvider;
	mountSignup(app, {
		sessions,
		signup: signup as SignupService,
		eko,
		zoho,
		cfg,
		auth,
		recordSignupConversion: overrides.recordSignupConversion,
	});
	return app;
}

const withCookie = { headers: { Cookie: "eps_at=token" } };

describe("signup route gate", () => {
	it("rejects a request with no session", async () => {
		const app = harness(null, {});
		const res = await app.request("/signup/state");
		expect(res.status).toBe(401);
	});

	it("rejects a developer session", async () => {
		const app = harness("developer", {});
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(403);
		const errBody = (await res.json()) as { error: { code: string } };
		expect(errBody.error.code).toBe("NOT_SIGNUP_SESSION");
	});

	it("rejects an admin session", async () => {
		const app = harness("admin", {});
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(403);
	});

	it("admits a signup session", async () => {
		const app = harness("signup", {
			getState: vi.fn().mockResolvedValue(inProgress),
		});
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(inProgress);
	});
});

describe("signup endpoints", () => {
	it("POST /signup/profile creates the account for the session's own mobile", async () => {
		const createProfile = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { createProfile });
		const res = await app.request("/signup/profile", {
			method: "POST",
			...withCookie,
		});
		expect(res.status).toBe(200);
		// The mobile comes from the session, never from the request body.
		expect(createProfile).toHaveBeenCalledWith("9990000001", {}, undefined);
	});

	it("POST /signup/profile forwards only allowlisted, well-formed attribution", async () => {
		const createProfile = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { createProfile });
		const res = await app.request("/signup/profile", {
			method: "POST",
			...withCookie,
			headers: { ...withCookie.headers, "content-type": "application/json" },
			body: JSON.stringify({
				gclid: "  Cj0KCQ  ",
				utm_source: "google",
				utm_medium: "",
				utm_campaign: "x".repeat(201),
				fbclid: { toString: null },
				mobile: "1234567890", // not allowlisted
				gbraid: "dropped",
			}),
		});
		expect(res.status).toBe(200);
		expect(createProfile).toHaveBeenCalledWith(
			"9990000001",
			{ gclid: "Cj0KCQ", utm_source: "google" },
			undefined,
		);
	});

	it("POST /signup/profile tolerates a malformed body", async () => {
		const createProfile = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { createProfile });
		const res = await app.request("/signup/profile", {
			method: "POST",
			...withCookie,
			headers: { ...withCookie.headers, "content-type": "application/json" },
			body: "not json",
		});
		expect(res.status).toBe(200);
		expect(createProfile).toHaveBeenCalledWith("9990000001", {}, undefined);
	});

	it("POST /signup/pan submits the PAN", async () => {
		const submitPan = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { submitPan });
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "ABCCE1234F" }),
		});
		expect(res.status).toBe(200);
		expect(submitPan).toHaveBeenCalledWith(
			"9990000001",
			"ABCCE1234F",
			undefined,
		);
	});

	it("POST /signup/pan rejects a malformed PAN before calling the service", async () => {
		const submitPan = vi.fn();
		const app = harness("signup", { submitPan });
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "notapan" }),
		});
		expect(res.status).toBe(400);
		const errBody = (await res.json()) as { error: { code: string } };
		expect(errBody.error.code).toBe("INVALID_INPUT");
		expect(submitPan).not.toHaveBeenCalled();
	});

	it("POST /signup/pan rejects an unallocated 4th (category) letter", async () => {
		// Upstream no longer verifies the PAN, so the format check is the gate.
		const submitPan = vi.fn();
		const app = harness("signup", { submitPan });
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "ABCDE1234F" }),
		});
		expect(res.status).toBe(400);
		expect(submitPan).not.toHaveBeenCalled();
	});

	it("POST /signup/pan uppercases the PAN before submitting", async () => {
		const submitPan = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { submitPan });
		await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "abcce1234f" }),
		});
		expect(submitPan).toHaveBeenCalledWith(
			"9990000001",
			"ABCCE1234F",
			undefined,
		);
	});

	it("POST /signup/pin submits both pins", async () => {
		const submitPin = vi
			.fn()
			.mockResolvedValue({ ...inProgress, status: "done" });
		const app = harness("signup", { submitPin });
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		expect(res.status).toBe(200);
		expect(submitPin).toHaveBeenCalledWith(
			"9990000001",
			"1234",
			"1234",
			// The sid authenticates the connect-api call for the substitution keys.
			"sid-1",
			undefined,
		);
	});

	it("surfaces a SignupStepError as a 400 with the upstream message", async () => {
		const app = harness("signup", {
			submitPan: vi
				.fn()
				.mockRejectedValue(new SignupStepError("PAN already in use", 1500)),
		});
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "ABCCE1234F" }),
		});
		expect(res.status).toBe(400);
		const errBody = (await res.json()) as {
			error: { code: string; message: string };
		};
		expect(errBody.error.code).toBe("STEP_FAILED");
		expect(errBody.error.message).toBe("PAN already in use");
	});

	it("forwards a step error's upstream details to the client", async () => {
		const details = { invalid_params: { agreement_status: "Required" } };
		const app = harness("signup", {
			submitPan: vi
				.fn()
				.mockRejectedValue(new SignupStepError("Nope", 97, details)),
		});
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "ABCCE1234F" }),
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: unknown };
		// `source: "api"` is the routing signal: a step failure is upstream's
		// rejection, so ops forwards it to Eko rather than reading our logs.
		expect(body.error).toEqual({
			code: "STEP_FAILED",
			message: "Nope",
			details,
			source: "api",
		});
		// Diagnostics (rid/ts/version) are attached by createApp's onError, not by
		// this harness — see trace.test.ts for the wired-up envelope.
	});

	// REGRESSION (2026-11-06): our own refusal went out as `source: "api"`, so
	// the agreement-id case was escalated to SimpliBank, who had no record of it.
	it("tags a locally raised step error (-1) as proxy, not api", async () => {
		const app = harness("signup", {
			submitPan: vi
				.fn()
				.mockRejectedValue(new SignupStepError("Couldn't right now", -1)),
		});
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "ABCCE1234F" }),
		});
		expect(((await res.json()) as { error: unknown }).error).toEqual({
			code: "STEP_FAILED",
			message: "Couldn't right now",
			source: "proxy",
		});
	});

	it("passes a profile-data AppError through with its own status and code", async () => {
		const app = harness("signup", {
			getAgreementUrl: vi.fn().mockRejectedValue(
				profileIncomplete("agreement_id", "Agreement ID missing", {
					reason: "none_pending",
				}),
			),
		});
		const res = await app.request("/signup/agreement/url", withCookie);
		expect(res.status).toBe(422);
		expect(((await res.json()) as { error: unknown }).error).toEqual({
			code: "PROFILE_INCOMPLETE",
			message: "Agreement ID missing",
			details: { missing: ["agreement_id"], reason: "none_pending" },
			source: "proxy",
		});
	});

	it("omits details entirely when the step error carries none", async () => {
		const app = harness("signup", {
			submitPan: vi.fn().mockRejectedValue(new SignupStepError("Nope", 97)),
		});
		const res = await app.request("/signup/pan", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pan: "ABCCE1234F" }),
		});
		// `details` stays omitted rather than null, so a client can still branch
		// on its presence alone.
		expect(((await res.json()) as { error: unknown }).error).toEqual({
			code: "STEP_FAILED",
			message: "Nope",
			source: "api",
		});
	});
});

describe("GET /signup/pincode", () => {
	it("returns the city and state for a valid code", async () => {
		const lookupPincode = vi
			.fn()
			.mockResolvedValue({ ok: true, city: "Bangalore", state: "Karnataka" });
		const app = harness("signup", { lookupPincode });
		const res = await app.request("/signup/pincode?pincode=560001", withCookie);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			city: "Bangalore",
			state: "Karnataka",
		});
		expect(lookupPincode).toHaveBeenCalledWith(
			"9990000001",
			"560001",
			undefined,
		);
	});

	it.each(["56", "5600011", "abcdef", ""])(
		"rejects %o without calling upstream",
		async (pincode) => {
			const lookupPincode = vi.fn();
			const app = harness("signup", { lookupPincode });
			const res = await app.request(
				`/signup/pincode?pincode=${pincode}`,
				withCookie,
			);
			expect(res.status).toBe(400);
			expect(lookupPincode).not.toHaveBeenCalled();
		},
	);

	it("requires a signup session", async () => {
		const lookupPincode = vi.fn();
		const app = harness("developer", { lookupPincode });
		const res = await app.request("/signup/pincode?pincode=560001", withCookie);
		expect(res.status).toBe(403);
		expect(lookupPincode).not.toHaveBeenCalled();
	});

	it("answers 502 when the lookup itself is broken", async () => {
		// A malformed upstream reply is our integration failing, not bad input —
		// it has to be visible as a 5xx rather than blend into the 400s.
		const app = harness("signup", {
			lookupPincode: vi.fn().mockResolvedValue({
				ok: false,
				reason: "malformed",
				message: "no dependent_params",
			}),
		});
		const res = await app.request("/signup/pincode?pincode=560001", withCookie);
		expect(res.status).toBe(502);
		const body = (await res.json()) as { error: { code: string } };
		expect(body.error.code).toBe("PINCODE_LOOKUP_FAILED");
	});
});

describe("POST /signup/business", () => {
	const valid = {
		name: "Acme Retail",
		company_type: "4",
		authorized_signatory_name: "Asha Rao",
		email: "asha@acme.in",
		current_address_line1: "12 MG Road, Indiranagar",
		current_address_line2: "",
		current_address_district: "Bengaluru",
		current_address_state: "Karnataka",
		current_address_pincode: "560038",
	};

	function post(app: Hono<AppEnv>, body: Record<string, unknown>) {
		return app.request("/signup/business", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	}

	it("rejects a bad pincode without calling upstream", async () => {
		const submitBusiness = vi.fn();
		const app = harness("signup", { submitBusiness });
		const res = await post(app, { ...valid, current_address_pincode: "56" });
		expect(res.status).toBe(400);
		expect(submitBusiness).not.toHaveBeenCalled();
	});

	it("rejects a digits-only business name (the echoed mobile number)", async () => {
		const submitBusiness = vi.fn();
		const app = harness("signup", { submitBusiness });
		const res = await post(app, { ...valid, name: "9990000001" });
		expect(res.status).toBe(400);
		expect(submitBusiness).not.toHaveBeenCalled();
	});

	it("rejects a missing required field without calling upstream", async () => {
		const submitBusiness = vi.fn();
		const app = harness("signup", { submitBusiness });
		const res = await post(app, { ...valid, name: "" });
		expect(res.status).toBe(400);
		expect(submitBusiness).not.toHaveBeenCalled();
	});

	it("rejects a non-string field value without calling upstream", async () => {
		const submitBusiness = vi.fn();
		const app = harness("signup", { submitBusiness });
		const res = await post(app, {
			...valid,
			current_address_line1: {},
		});
		expect(res.status).toBe(400);
		expect(submitBusiness).not.toHaveBeenCalled();
	});

	it("rejects a malformed email without calling upstream", async () => {
		const submitBusiness = vi.fn();
		const app = harness("signup", { submitBusiness });
		const res = await post(app, { ...valid, email: "not-an-email" });
		expect(res.status).toBe(400);
		expect(submitBusiness).not.toHaveBeenCalled();
	});

	it("forwards exactly the nine fields, taking mobile from the session, not the body", async () => {
		const submitBusiness = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { submitBusiness });
		await post(app, { ...valid, mobile: "9999999999" });
		expect(submitBusiness).toHaveBeenCalledWith("9990000001", valid, undefined);
	});

	it("accepts Individual's company_type 7, which the client can now select", async () => {
		// Regression: this rule was left at /^[1-5]$/ when Individual was split
		// onto code 7, so the option was unsubmittable at the trust boundary too.
		const submitBusiness = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { submitBusiness });
		const res = await post(app, { ...valid, company_type: "7" });
		expect(res.status).toBe(200);
		expect(submitBusiness).toHaveBeenCalledWith(
			"9990000001",
			{ ...valid, company_type: "7" },
			undefined,
		);
	});

	it("still rejects a company_type outside the known set", async () => {
		const submitBusiness = vi.fn();
		const app = harness("signup", { submitBusiness });
		for (const company_type of ["6", "8", "0", "17"]) {
			const res = await post(app, { ...valid, company_type });
			expect(res.status).toBe(400);
		}
		expect(submitBusiness).not.toHaveBeenCalled();
	});

	it("requires a signup session", async () => {
		const app = harness(null, {});
		const res = await post(app, valid);
		expect(res.status).toBe(401);
	});
});

describe("sign agreement endpoints", () => {
	it("GET /signup/agreement/url requires a signup session", async () => {
		const app = harness(null, {});
		const res = await app.request("/signup/agreement/url", withCookie);
		expect(res.status).toBe(401);
	});

	it("GET /signup/agreement/url returns the provider URL for the session's mobile", async () => {
		const url = {
			shortUrl: "https://sign/x",
			documentId: "DOC9",
			pipe: 3,
			alreadySigned: false,
		};
		const getAgreementUrl = vi.fn().mockResolvedValue(url);
		const app = harness("signup", { getAgreementUrl });
		const res = await app.request("/signup/agreement/url", withCookie);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(url);
		// The sid rides along: a profile without an agreement id falls back to
		// interaction 300, which needs this session's upstream token.
		expect(getAgreementUrl).toHaveBeenCalledWith(
			"9990000001",
			"sid-1",
			undefined,
		);
	});

	it("GET /signup/agreement/url logs the client reference when preparing fails", async () => {
		const getAgreementUrl = vi.fn().mockRejectedValue(new Error("upstream"));
		const app = harness("signup", { getAgreementUrl });
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await app.request(
				// Newlines and quotes are what a log-injection attempt looks like;
				// only the reference's own character set may reach the log line.
				"/signup/agreement/url?client_ref_id=K7P2XQ9MTB%0Afake%20log%20line",
				withCookie,
			);
			expect(error).toHaveBeenCalledWith(
				"[signup] agreement url failed",
				expect.objectContaining({ clientRef: "K7P2XQ9MTBfakelogline" }),
			);
		} finally {
			error.mockRestore();
		}
	});

	it("GET /signup/agreement/url logs nothing extra when no reference is sent", async () => {
		const getAgreementUrl = vi.fn().mockRejectedValue(new Error("upstream"));
		const app = harness("signup", { getAgreementUrl });
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await app.request("/signup/agreement/url", withCookie);
			expect(error).not.toHaveBeenCalledWith(
				"[signup] agreement url failed",
				expect.anything(),
			);
		} finally {
			error.mockRestore();
		}
	});

	it("POST /signup/agreement forwards the document id from the body", async () => {
		const submitSignAgreement = vi.fn().mockResolvedValue(inProgress);
		const app = harness("signup", { submitSignAgreement });
		const res = await app.request("/signup/agreement", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ document_id: "DOC9" }),
		});
		expect(res.status).toBe(200);
		expect(submitSignAgreement).toHaveBeenCalledWith(
			"9990000001",
			"DOC9",
			"sid-1",
			undefined,
		);
	});

	it("POST /signup/agreement returning done upgrades to a developer session", async () => {
		const done: SignupState = {
			...inProgress,
			status: "done",
			steps: [],
			currentRole: null,
		};
		const submitSignAgreement = vi.fn().mockResolvedValue(done);
		const mintAccess = vi.fn().mockResolvedValue("dev-access");
		const app = harness(
			"signup",
			{ submitSignAgreement },
			{ sessions: { mintAccess } },
		);
		const res = await app.request("/signup/agreement", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ document_id: "DOC9" }),
		});
		expect(res.status).toBe(200);
		expect(mintAccess).toHaveBeenCalledWith(
			expect.objectContaining({ role: "developer" }),
		);
	});
});

describe("session upgrade on completion", () => {
	const done: SignupState = {
		...inProgress,
		status: "done",
		steps: [],
		currentRole: null,
	};

	it("POST /signup/pin returning done sets a developer session cookie", async () => {
		const submitPin = vi.fn().mockResolvedValue(done);
		const mintAccess = vi.fn().mockResolvedValue("dev-access");
		const app = harness("signup", { submitPin }, { sessions: { mintAccess } });
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("set-cookie")).toBeTruthy();
		expect(mintAccess).toHaveBeenCalledWith(
			expect.objectContaining({
				sub: "9990000001",
				role: "developer",
				orgId: 42,
				zohoId: "zoho-1",
			}),
		);
	});

	it("GET /signup/state returning done also upgrades a resumed, already-completed user", async () => {
		const getState = vi.fn().mockResolvedValue(done);
		const mintAccess = vi.fn().mockResolvedValue("dev-access");
		const app = harness("signup", { getState }, { sessions: { mintAccess } });
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(200);
		expect(res.headers.get("set-cookie")).toBeTruthy();
		expect(mintAccess).toHaveBeenCalledWith(
			expect.objectContaining({ role: "developer" }),
		);
	});

	// The regression this whole block exists for: the upgraded claim used to drop
	// the sid, orphaning the upstream session sealed at `ca:<sid>` and leaving the
	// new developer cookie unable to reach /connect/*, /dashboard or
	// /notifications — the console rendered without its entitlement-gated nav
	// (Upload Documents among it) until the user logged out and back in.
	it("carries the signup session's sid into the developer session", async () => {
		const submitPin = vi.fn().mockResolvedValue(done);
		const mintAccess = vi.fn().mockResolvedValue("dev-access");
		const issueRefresh = vi.fn().mockResolvedValue("dev-refresh");
		const app = harness(
			"signup",
			{ submitPin },
			{ sessions: { mintAccess, issueRefresh } },
		);
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		expect(res.status).toBe(200);
		expect(mintAccess).toHaveBeenCalledWith(
			expect.objectContaining({ role: "developer", sid: "sid-1" }),
		);
		// Both cookies, or the next /auth/refresh replays a sid-less claim and
		// undoes the fix on the first rotation.
		expect(issueRefresh).toHaveBeenCalledWith(
			expect.objectContaining({ role: "developer", sid: "sid-1" }),
		);
	});

	it("rotates the upstream session so the new roles are visible", async () => {
		const submitPin = vi.fn().mockResolvedValue(done);
		const refreshEntitlements = vi.fn().mockResolvedValue(undefined);
		const app = harness(
			"signup",
			{ submitPin },
			{ auth: { refreshEntitlements } },
		);
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		expect(res.status).toBe(200);
		expect(refreshEntitlements).toHaveBeenCalledWith("sid-1");
	});

	it("still upgrades when the upstream rotation fails", async () => {
		const consoleError = vi
			.spyOn(console, "error")
			.mockImplementation(() => {});
		const rotateError = new Error("connect-api down");
		const submitPin = vi.fn().mockResolvedValue(done);
		const mintAccess = vi.fn().mockResolvedValue("dev-access");
		const app = harness(
			"signup",
			{ submitPin },
			{
				sessions: { mintAccess },
				auth: { refreshEntitlements: vi.fn().mockRejectedValue(rotateError) },
			},
		);
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		// Stale entitlements are recoverable; a wizard that never upgrades is not.
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(done);
		expect(mintAccess).toHaveBeenCalledWith(
			expect.objectContaining({ role: "developer" }),
		);
		expect(consoleError).toHaveBeenCalledWith(
			"[signup] upstream entitlement refresh failed",
			expect.objectContaining({ err: rotateError }),
		);
		consoleError.mockRestore();
	});

	// The direct `eko` provider holds no upstream session, so its claims have no
	// sid and there is nothing to rotate.
	it("upgrades without rotating when the session has no sid", async () => {
		const submitPin = vi.fn().mockResolvedValue(done);
		const mintAccess = vi.fn().mockResolvedValue("dev-access");
		const refreshEntitlements = vi.fn();
		const app = harness(
			"signup",
			{ submitPin },
			{
				sessions: {
					mintAccess,
					verifyAccess: vi
						.fn()
						.mockResolvedValue({ sub: "9990000001", role: "signup", orgId: 1 }),
				},
				auth: { refreshEntitlements },
			},
		);
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		expect(res.status).toBe(200);
		expect(mintAccess).toHaveBeenCalledWith(
			expect.objectContaining({ role: "developer", sid: undefined }),
		);
		expect(refreshEntitlements).not.toHaveBeenCalled();
	});

	it("does not upgrade an in_progress state", async () => {
		const getState = vi.fn().mockResolvedValue(inProgress);
		const mintAccess = vi.fn();
		const app = harness("signup", { getState }, { sessions: { mintAccess } });
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(200);
		expect(mintAccess).not.toHaveBeenCalled();
		expect(res.headers.get("set-cookie")).toBeNull();
	});

	it("still returns the done state when the upgrade's profile fetch fails, logging the error", async () => {
		const consoleError = vi
			.spyOn(console, "error")
			.mockImplementation(() => {});
		const upgradeError = new Error("upstream down");
		const submitPin = vi.fn().mockResolvedValue(done);
		const getProfile = vi.fn().mockRejectedValue(upgradeError);
		const mintAccess = vi.fn();
		const app = harness(
			"signup",
			{ submitPin },
			{ eko: { getProfile }, sessions: { mintAccess } },
		);
		const res = await app.request("/signup/pin", {
			method: "POST",
			headers: { ...withCookie.headers, "Content-Type": "application/json" },
			body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(done);
		expect(mintAccess).not.toHaveBeenCalled();
		expect(consoleError).toHaveBeenCalledWith(
			"[signup] session upgrade failed",
			upgradeError,
		);
		consoleError.mockRestore();
	});

	// buildMeView never throws for these three ProfileResult kinds — it resolves
	// them to a neutral/inactive MeView instead. Each one must still be refused
	// here exactly as POST /auth/otp/verify refuses it outright (403/403/502):
	// the done state comes back, but no developer session is minted.
	it.each([
		["inactive", { kind: "inactive", responseTypeId: 2123 }],
		["not_allowed", { kind: "not_allowed", responseTypeId: 369 }],
		["error", { kind: "error", responseTypeId: -1 }],
	])(
		"does not upgrade when the re-fetched profile is %s",
		async (_label, profileResult) => {
			const submitPin = vi.fn().mockResolvedValue(done);
			const getProfile = vi.fn().mockResolvedValue(profileResult);
			const mintAccess = vi.fn();
			const app = harness(
				"signup",
				{ submitPin },
				{ eko: { getProfile }, sessions: { mintAccess } },
			);
			const res = await app.request("/signup/pin", {
				method: "POST",
				headers: { ...withCookie.headers, "Content-Type": "application/json" },
				body: JSON.stringify({ pin1: "1234", pin2: "1234" }),
			});
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual(done);
			expect(mintAccess).not.toHaveBeenCalled();
			expect(res.headers.get("set-cookie")).toBeNull();
		},
	);
});

describe("google ads signup conversion", () => {
	const done: SignupState = {
		...inProgress,
		status: "done",
		steps: [],
		currentRole: null,
		crmLeadId: "L1",
	};

	it("records the conversion for the Lead even when the session upgrade bails", async () => {
		const recordSignupConversion = vi.fn().mockResolvedValue(undefined);
		const app = harness(
			"signup",
			{ getState: vi.fn().mockResolvedValue(done) },
			{
				recordSignupConversion,
				eko: { getProfile: vi.fn().mockResolvedValue({ kind: "error" }) },
			},
		);
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(200);
		expect(recordSignupConversion).toHaveBeenCalledWith("L1");
	});

	it("never fails or delays the response when recording fails", async () => {
		const recordSignupConversion = vi
			.fn()
			.mockRejectedValue(new Error("google down"));
		const app = harness(
			"signup",
			{ getState: vi.fn().mockResolvedValue(done) },
			{ recordSignupConversion },
		);
		const res = await app.request("/signup/state", withCookie);
		expect(res.status).toBe(200);
		expect(res.headers.get("set-cookie")).toBeTruthy();
	});

	it("does nothing before completion or without a Lead id", async () => {
		const recordSignupConversion = vi.fn();
		for (const state of [inProgress, { ...done, crmLeadId: undefined }]) {
			const app = harness(
				"signup",
				{ getState: vi.fn().mockResolvedValue(state) },
				{ recordSignupConversion },
			);
			await app.request("/signup/state", withCookie);
		}
		expect(recordSignupConversion).not.toHaveBeenCalled();
	});
});
