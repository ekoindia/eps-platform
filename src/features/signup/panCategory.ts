import { COMPANY_TYPES } from "./businessFields";

/**
 * Indian PAN: three letters, a holder-category letter (one of the ten the
 * Income Tax Department allocates), the name initial, four digits and a check
 * letter. The only PAN check left now that upstream no longer verifies it, so
 * the 4th letter is held to the real list rather than any letter. Mirrored in
 * the BFF (`http/signup.ts`, `signup/service.ts`).
 */
export const PAN_PATTERN = /^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$/;
export const PAN_LENGTH = 10;

/**
 * Holder type encoded in the 4th letter of a PAN. Not a lookup we invented —
 * it is how the Income Tax Department allocates the number, so it is as
 * reliable as the PAN itself.
 */
export const PAN_CATEGORY_LABELS: Record<string, string> = {
	P: "Individual",
	C: "Company",
	H: "Hindu Undivided Family (HUF)",
	F: "Partnership Firm / LLP",
	A: "Association of Persons (AOP)",
	T: "Trust",
	B: "Body of Individuals (BOI)",
	L: "Local Authority",
	J: "Artificial Judicial Person",
	G: "Government Agency",
};

/**
 * Which `COMPANY_TYPES` a PAN category admits, and whether the first of them
 * dominates enough to preselect. One table so the ordering and the prefill can
 * never disagree about which option leads.
 *
 * A category absent from this table (H, A, T, B, L, J, G) has no matching
 * option at all: it gets the default order and no prefill rather than a
 * flattering guess.
 *
 * ponytail: `C` and `F` each hide a collision — `C` is Private *and* Public
 * Limited, `F` is LLP *and* Partnership Firm. The second entry is not padding;
 * it is the other half of an ambiguous letter, kept adjacent to the prefilled
 * one on purpose. Do not "simplify" these to single-element lists.
 */
const CATEGORY_CANDIDATES: Record<
	string,
	{ order: readonly string[]; prefill: string | null }
> = {
	// A personal PAN is equally likely a sole proprietor or a bare individual,
	// so surface both and preselect neither.
	P: { order: ["3", "7"], prefill: null },
	C: { order: ["1", "5"], prefill: "1" },
	F: { order: ["4", "2"], prefill: "4" },
};

/**
 * How each category reads in the success line under the field, article included.
 *
 * Separate from {@link PAN_CATEGORY_LABELS}, which names the legal type for
 * prose; these are written to slot into "Format looks right — ___."
 */
const PAN_CATEGORY_PHRASES: Record<string, string> = {
	P: "an individual's PAN",
	C: "a company PAN",
	H: "a Hindu Undivided Family PAN",
	F: "a partnership or LLP PAN",
	A: "an association-of-persons PAN",
	T: "a trust PAN",
	B: "a body-of-individuals PAN",
	L: "a local-authority PAN",
	J: "an artificial-judicial-person PAN",
	G: "a government-agency PAN",
};

/**
 * Names the holder type for the success line.
 *
 * `PAN_PATTERN` only admits the ten allocated categories, so the fallback is
 * reached only by a caller passing null or an unknown letter directly.
 *
 * @param category - A PAN category letter, or null when unknown.
 * @returns A phrase for "Format looks right — ___."
 */
export function panCategoryPhrase(category: string | null): string {
	return (category && PAN_CATEGORY_PHRASES[category]) ?? "a valid PAN";
}

/**
 * Cleans raw input into a PAN candidate: drops everything that is not a letter
 * or a digit, uppercases, and caps the length.
 *
 * Applied on every change rather than on paste alone, so a pasted
 * "abcde 1234 f", a typed lowercase character, a drag-and-drop and a browser
 * autofill all land the same way. This is also why the input carries no
 * `maxLength`: the browser applies that BEFORE the change handler sees the
 * value, so a pasted PAN with two spaces would be truncated to 10 dirty
 * characters and lose its last letter. Capping after the strip is the whole
 * fix.
 *
 * @param raw - Whatever the field received.
 * @returns Up to {@link PAN_LENGTH} uppercase alphanumerics.
 */
export function normalizePan(raw: string): string {
	return raw
		.replace(/[^a-zA-Z0-9]/g, "")
		.toUpperCase()
		.slice(0, PAN_LENGTH);
}

/**
 * Reads the holder-type letter out of a PAN.
 *
 * @param pan - The (uppercased) PAN as typed.
 * @returns The 4th letter, or null while the PAN is incomplete or malformed.
 */
export function panCategory(pan: string): string | null {
	return PAN_PATTERN.test(pan) ? pan[3] : null;
}

/**
 * True when the PAN belongs to a natural person rather than an entity.
 *
 * @param pan - The (uppercased) PAN as typed.
 */
export function isPersonalPan(pan: string): boolean {
	return panCategory(pan) === "P";
}

/**
 * The `company_type` value to preselect for a PAN category.
 *
 * @param category - A PAN category letter, or null when unknown.
 * @returns A `COMPANY_TYPES` value, or null when the letter admits more than
 * one equally likely option (P) or maps to nothing at all.
 */
export function companyTypeForPan(category: string | null): string | null {
	if (!category) return null;
	return CATEGORY_CANDIDATES[category]?.prefill ?? null;
}

/**
 * `COMPANY_TYPES` re-ordered so the options this PAN category permits come
 * first. Never filters — the PAN is a hint, the user is the authority, and a
 * partner whose PAN letter disagrees with their legal type must still be able
 * to pick the right one.
 *
 * @param category - A PAN category letter, or null when unknown.
 * @returns A permutation of `COMPANY_TYPES`; the default order when the
 * category is unknown or has no matching options.
 */
export function orderCompanyTypes(
	category: string | null,
): readonly { label: string; value: string }[] {
	const entry = category ? CATEGORY_CANDIDATES[category] : undefined;
	if (!entry) return COMPANY_TYPES;
	const head = entry.order
		.map((value) => COMPANY_TYPES.find((t) => t.value === value))
		.filter((t) => t !== undefined);
	return [
		...head,
		...COMPANY_TYPES.filter((t) => !entry.order.includes(t.value)),
	];
}

/** Leading words that are not part of the registered name ("M/s Acme", "The Oberoi Group"). */
const NAME_PREFIXES = new Set(["THE", "M/S", "M/S.", "MS", "MS."]);

/**
 * Splits a name into words that start with a letter, uppercased, minus any
 * leading `NAME_PREFIXES`. Leading punctuation is stripped ("(Acme)" → ACME);
 * words starting with a digit carry no comparable initial and are dropped.
 */
function nameWords(name: string): string[] {
	const words = name
		.toUpperCase()
		.split(/\s+/)
		.map((w) => w.replace(/^[^A-Z0-9]+/, ""))
		.filter((w) => /^[A-Z]/.test(w));
	while (words.length > 1 && NAME_PREFIXES.has(words[0])) words.shift();
	return words;
}

/**
 * Offline cross-check of the PAN's 5th letter against the name(s) entered.
 *
 * The 5th letter is the initial of the holder's surname (category P) or of the
 * entity's name (every other category). Advisory only: titles, trade names and
 * initials-last spellings all defeat it, so callers WARN on a mismatch, never
 * block.
 *
 * ponytail: prefix skip-list is `NAME_PREFIXES`; extend it if real names keep
 * tripping the warning.
 *
 * @param pan - The PAN; anything that fails `PAN_PATTERN` never mismatches.
 * @param entityName - Company/Firm's Name.
 * @param signatoryName - Authorised signatory; only consulted for category P,
 * where either name's surname matching is enough.
 * @returns True only when a comparable initial exists and none matches.
 */
export function panNameMismatch(
	pan: string,
	entityName: string,
	signatoryName = "",
): boolean {
	const category = panCategory(pan);
	if (!category) return false;
	const expected = pan[4];
	const initials =
		category === "P"
			? [entityName, signatoryName]
					.map((n) => nameWords(n).pop()?.[0])
					.filter((c): c is string => Boolean(c))
			: [nameWords(entityName)[0]?.[0]].filter((c): c is string => Boolean(c));
	return initials.length > 0 && !initials.includes(expected);
}
