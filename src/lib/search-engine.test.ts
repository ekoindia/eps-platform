import { describe, expect, it } from "vitest";

import { buildEngine, parseQuery, search } from "@/lib/search-engine";
import { SEARCH_INDEX, searchItemId } from "@/lib/search-index";

/**
 * Ranking behaviour for the ⌘K palette. Complements search-index.test.ts, which
 * guards the *contents* of the index; this file guards how they are scored.
 *
 * Several cases here are regressions for bugs that were real and silent — see
 * the comments on each. Expected ids come from actual engine output, not from
 * guesses about what the corpus contains.
 */

const engine = buildEngine();

const ids = (query: string, scope = "all" as const, n = 5): string[] =>
	search(engine, query, scope)
		.slice(0, n)
		.map((r) => r.item.id);

const top = (query: string): string | undefined => ids(query, "all", 1)[0];

describe("multi-word queries", () => {
	// The headline defect of the old scorer: it required the whole query to
	// appear as one contiguous substring, so every multi-word query returned 0.
	it("finds the PAN product for a three-word query", () => {
		expect(top("pan verification api")).toBe("api:pan-verification-api");
	});

	it("answers a natural-language question by dropping stopwords", () => {
		// "how", "do", "i", "a" match no document. Without stopword removal,
		// combineWith:"AND" makes this query unanswerable.
		expect(top("how do i verify a bank account")).toBe(
			"endpoint:bank-account-verification",
		);
	});

	it("requires all meaningful terms (AND, not OR)", () => {
		// "aeps" alone matches 27 docs; adding a term that co-occurs with none
		// of them must narrow, never widen.
		expect(search(engine, "aeps", "all").length).toBeGreaterThan(
			search(engine, "aeps grievance", "all").length,
		);
	});
});

describe("synonyms and misspellings", () => {
	it("treats aadhar and aadhaar as the same term", () => {
		expect(ids("aadhar", "all", 5)).toEqual(ids("aadhaar", "all", 5));
	});

	it("maps multi-word phrases the tokenizer would otherwise split", () => {
		// PHRASE_ALIASES runs before tokenization; TOKEN_ALIASES cannot see these.
		expect(top("money transfer")).toBe("api:dmt-api");
		expect(top("bill payment")).toBe("api:bbps-api");
		expect(top("micro atm")).toBe("api:aeps-api");
		expect(top("upi atm")).toBe("api:upi-cash-withdrawal-api");
		expect(top("upi cashout")).toBe("api:upi-cash-withdrawal-api");
		expect(top("qr cash withdrawal")).toBe("api:upi-cash-withdrawal-api");
	});

	// Regression: aliasing a word that EXISTS in the corpus ("remittance" → "dmt")
	// strips its surface form from the index, so fuzzy can no longer bridge a
	// typo to it. Alias only spellings the corpus never uses.
	it("still corrects a typo on a word the corpus actually contains", () => {
		expect(search(engine, "remitance", "all").length).toBeGreaterThan(0);
		expect(top("remitance")).toBe(top("remittance"));
	});

	// Regression: every alias target must be a real token. "cibil" → "creditscore"
	// pointed at a token present nowhere, so it returned 0 results by construction.
	it("only aliases onto tokens that exist in the index", () => {
		const corpus = SEARCH_INDEX.map(
			(i) =>
				`${i.label} ${i.sublabel ?? ""} ${i.slug ?? ""} ${i.keywords.join(" ")}`,
		)
			.join(" ")
			.toLowerCase();
		for (const target of ["aadhaar", "pan", "aeps", "bbps", "kyc", "gst"]) {
			expect(corpus, `alias target "${target}" missing from corpus`).toContain(
				target,
			);
		}
	});
});

describe("word forms", () => {
	// Regression: no stemming meant "verify" never reached "verification" — not
	// by prefix (verif-y vs verif-i) nor by fuzzy (too many edits) — so "verify
	// pan" found only the one doc whose slug said "verify" (pan-bulk-verify,
	// since disabled).
	it("matches verify to verification", () => {
		const found = ids("verify pan", "all", 10);
		expect(found).toContain("api:pan-verification-api");
		expect(found).toContain("endpoint:pan-lite");
		expect(ids("verify gstin", "all", 10)).toContain(
			"api:gst-verification-api",
		);
	});

	it("matches validate to validation", () => {
		expect(ids("validate passport", "all", 10)).toContain(
			"api:passport-application-validation-api",
		);
	});

	// Mid-word input must still prefix-match the surface form: "verific" is
	// not a stem, so it only works while the index keeps the unstemmed word.
	it("keeps prefix matching for a partly typed word", () => {
		expect(ids("verific pan", "all", 10)).toContain("api:pan-verification-api");
	});

	it("still bridges a typo in a stemmed word", () => {
		expect(ids("verfication pan", "all", 10)).toContain(
			"api:pan-verification-api",
		);
	});
});

describe("onboarding phrasing", () => {
	// Regression: no document said "go live", so AND matched nothing and the OR
	// fallback served "Go SDK" (go) and "PAN Lite" (lite, one edit from live).
	it("answers go live with the onboarding pages, not the Go SDK", () => {
		const found = ids("how do i go live", "all", 5);
		expect(found).toContain("page:signup");
		expect(found).toContain("page:docs");
		expect(found).not.toContain("sdk:go");
		expect(top("go sdk")).toBe("sdk:go");
	});

	// "documentation" stems to "document", which DigiLocker endpoints own.
	it("sends api documentation to the Developer Docs", () => {
		expect(top("api documentation")).toBe("page:docs");
	});
});

describe("type weighting", () => {
	// Regression: boostDocument receives STORED fields, not the source document.
	// With storeFields:["id"] the typeWeight lookup was undefined and every
	// multiplier silently collapsed to 1.0 — no error, just dead weighting.
	it("surfaces a product above its own endpoints on its acronym", () => {
		for (const q of ["bbps", "aeps", "dmt", "gst", "upi"]) {
			const first = search(engine, q, "all")[0];
			expect(first?.item.category, `query "${q}" → ${first?.item.id}`).toBe(
				"api",
			);
		}
	});

	it("keeps FAQs below richer content", () => {
		const results = search(engine, "pricing", "all");
		const firstFaq = results.findIndex((r) => r.item.category === "faq");
		const firstNonFaq = results.findIndex((r) => r.item.category !== "faq");
		if (firstFaq >= 0 && firstNonFaq >= 0) {
			expect(firstNonFaq).toBeLessThan(firstFaq);
		}
	});
});

describe("precision", () => {
	// The regression that motivated the old substring gate: cmdk's subsequence
	// matching let "pricing" hit half the index through long SEO keyword strings.
	it("does not match half the index on a generic term", () => {
		expect(search(engine, "pricing", "all").length).toBeLessThan(20);
	});

	it("returns nothing for gibberish", () => {
		expect(search(engine, "zzzqqxx", "all")).toHaveLength(0);
	});

	it("does not fuzzy-match short acronyms into unrelated terms", () => {
		// At 3 chars an edit distance of 1 would make "pan" match "pin"/"can"/"ban".
		for (const r of search(engine, "pan", "all")) {
			const haystack =
				`${r.item.label} ${r.item.sublabel ?? ""} ${r.item.slug ?? ""} ${r.item.keywords.join(" ")}`.toLowerCase();
			expect(haystack, r.item.id).toContain("pan");
		}
	});

	it("returns an empty list for a blank query", () => {
		expect(search(engine, "   ", "all")).toHaveLength(0);
	});
});

describe("descriptive-query fallback", () => {
	// combineWith:"AND" means one word no document uses zeroes the whole query.
	// Sentence-shaped queries hit that constantly, so a total miss retries with
	// OR and keeps only results near the top score.
	it("answers a sentence containing words no document uses", () => {
		// No document contains "confirm" AND "company" AND "actually" AND
		// "exists", so the strict pass finds nothing and the loose pass rescues it.
		const rescued = search(engine, "confirm a company actually exists", "all");
		expect(rescued.length).toBeGreaterThan(0);
		expect(rescued[0].item.id).toBe("api:cin-verification-api");
	});

	it("rescues descriptive queries across several phrasings", () => {
		const cases: [string, string][] = [
			["make sure a driver is licensed", "dl"],
			["prove a phone number belongs to someone", "otp"],
			["let shopkeepers withdraw cash for customers", "aeps"],
		];
		for (const [query, expected] of cases) {
			const top3 = search(engine, query, "all")
				.slice(0, 3)
				.map((r) => r.item.id)
				.join(" ");
			expect(top3, `query: ${query}`).toContain(expected);
		}
	});

	it("discards the OR noise tail rather than returning everything", () => {
		// Unfiltered OR over this corpus returns 30-100 items for such queries.
		const rescued = search(engine, "let shopkeepers withdraw cash", "all");
		expect(rescued.length).toBeLessThan(15);
	});

	it("does not dilute a query that already matched precisely", () => {
		// "pan verification api" matches under AND, so the loose pass must not run.
		const strict = search(engine, "pan verification api", "all");
		expect(strict[0].item.id).toBe("api:pan-verification-api");
		expect(strict.length).toBeLessThan(15);
	});

	it("still returns nothing for gibberish", () => {
		// The fallback must not turn a genuine miss into noise.
		expect(search(engine, "zzzqqxx", "all")).toHaveLength(0);
	});
});

describe("result cap", () => {
	it("caps how many results are returned", () => {
		// Body indexing widens recall a lot: "pricing" matches 102 documents.
		const withBodies = buildEngine(
			Object.fromEntries(
				SEARCH_INDEX.map((i) => [i.id, "pricing rates cost billing"]),
			),
		);
		expect(search(withBodies, "pricing", "all").length).toBeLessThanOrEqual(50);
	});

	it("caps after scope filtering, not before", () => {
		const withBodies = buildEngine(
			Object.fromEntries(
				SEARCH_INDEX.map((i) => [i.id, "pricing rates cost billing"]),
			),
		);
		// If the cap were applied to the global head, scoping to a category that
		// sorts late would return nothing.
		const faqs = search(withBodies, "pricing", "faq");
		expect(faqs.length).toBeGreaterThan(0);
		expect(faqs.every((r) => r.item.category === "faq")).toBe(true);
	});
});

describe("scope", () => {
	it("narrows without reordering", () => {
		const globalOrder = search(engine, "bank", "all")
			.filter((r) => r.item.category === "endpoint")
			.map((r) => r.item.id);
		expect(search(engine, "bank", "endpoint").map((r) => r.item.id)).toEqual(
			globalOrder,
		);
	});

	it("returns only the requested category", () => {
		for (const r of search(engine, "verification", "api")) {
			expect(r.item.category).toBe("api");
		}
	});
});

describe("parseQuery", () => {
	it("consumes a leading scope token", () => {
		expect(parseQuery("e: upi")).toEqual({ scope: "endpoint", query: "upi" });
		expect(parseQuery("guide:auth")).toEqual({
			scope: "guide",
			query: "auth",
		});
	});

	it("leaves an ordinary query alone", () => {
		expect(parseQuery("pan card")).toEqual({ scope: null, query: "pan card" });
	});
});

describe("body index", () => {
	// search-body.json is keyed by searchItemId(). If the plugin and the runtime
	// index ever disagreed, every body would silently attach to nothing — the
	// engine would still work, just with no body matches at all.
	it("keys bodies by the same id the index generates", () => {
		for (const item of SEARCH_INDEX) {
			if (item.category === "page" || item.category === "faq") continue;
			expect(searchItemId(item.category, item.slug as string)).toBe(item.id);
		}
	});

	// SDK pages say "constructor". A plain-object alias lookup returned
	// Object.prototype.constructor for it, MiniSearch threw "key must be a
	// string", and the palette silently stayed on the label-only index.
	it("indexes and queries words that name Object.prototype members", () => {
		const target = SEARCH_INDEX.find((i) => i.category === "sdk")!;
		const withBodies = buildEngine({
			[target.id]: "the client constructor takes a tostring hasownproperty",
		});
		expect(search(withBodies, "constructor", "all")[0]?.item.id).toBe(
			target.id,
		);
		expect(() => search(engine, "toString valueOf __proto__")).not.toThrow();
	});

	it("makes prose searchable that labels and keywords do not contain", () => {
		const target = SEARCH_INDEX.find((i) => i.category === "endpoint")!;
		const withBodies = buildEngine({
			[target.id]: "supercalifragilistic reconciliation ledger",
		});
		expect(search(engine, "supercalifragilistic", "all")).toHaveLength(0);
		expect(search(withBodies, "supercalifragilistic", "all")[0]?.item.id).toBe(
			target.id,
		);
	});

	it("ranks a body-only match below a label match for the same term", () => {
		const [labelled, bodied] = SEARCH_INDEX.filter(
			(i) => i.category === "endpoint",
		);
		const withBodies = buildEngine({ [bodied.id]: `prose ${labelled.label}` });
		const results = search(withBodies, labelled.label, "all");
		const labelRank = results.findIndex((r) => r.item.id === labelled.id);
		const bodyRank = results.findIndex((r) => r.item.id === bodied.id);
		if (bodyRank >= 0) expect(labelRank).toBeLessThan(bodyRank);
	});

	it("ignores body entries for ids that are not in the index", () => {
		expect(() =>
			buildEngine({ "endpoint:does-not-exist": "orphan" }),
		).not.toThrow();
	});
});

describe("highlight terms", () => {
	it("reports the matched terms for every result", () => {
		for (const r of search(engine, "bank", "all")) {
			expect(r.terms.length, r.item.id).toBeGreaterThan(0);
		}
	});

	it("reports the canonical term when the user typed an alias", () => {
		// User types "aadhar"; the term that actually matched is "aadhaar", which
		// is what should be bolded in the rendered row.
		const [first] = search(engine, "aadhar", "all");
		expect(first.terms).toContain("aadhaar");
	});
});
