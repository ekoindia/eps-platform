import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessStep } from "./BusinessStep";
import {
	SignupProfileProvider,
	type SignupProfile,
} from "./SignupProfileContext";

vi.mock("@/lib/auth/client", () => ({
	signupClient: { lookupPincode: vi.fn() },
}));

const { signupClient } = await import("@/lib/auth/client");
const lookupPincode = vi.mocked(signupClient.lookupPincode);

const noop = async () => {};

/** A profile with an upstream name and a Company-category PAN. */
const verifiedCompany: SignupProfile = {
	mobile: "9990000001",
	name: "Umbrella Foundation",
	pan: "AAATU1234E",
	panCategory: "C",
};

/**
 * Business Type's option values, in render order, minus the placeholder. Scoped
 * to that select — the State dropdown contributes 36 more options to the page.
 */
const businessTypeValues = () =>
	within(screen.getByLabelText(/business type/i) as HTMLSelectElement)
		.getAllByRole("option")
		.map((o) => (o as HTMLOptionElement).value)
		.filter((v) => v !== "");

/** Renders BusinessStep inside a profile provider (empty profile by default). */
const renderStep = (
	props: Parameters<typeof BusinessStep>[0],
	profile: SignupProfile = { mobile: "9990000001" },
) =>
	render(
		<SignupProfileProvider profile={profile}>
			<BusinessStep {...props} />
		</SignupProfileProvider>,
	);

/** Fills every text field with valid input. Selects are set separately. */
const fillText = () => {
	const name = screen.queryByLabelText(/company\/firm's name/i);
	if (name) fireEvent.change(name, { target: { value: "Acme Retail" } });
	fireEvent.change(screen.getByLabelText(/authorised signatory/i), {
		target: { value: "Asha Rao" },
	});
	fireEvent.change(screen.getByLabelText(/work email/i), {
		target: { value: "asha@acme.in" },
	});
	fireEvent.change(screen.getByLabelText(/street address/i), {
		target: { value: "12 MG Road, Indiranagar" },
	});
	fireEvent.change(screen.getByLabelText(/^city$/i), {
		target: { value: "Bengaluru" },
	});
	fireEvent.change(screen.getByLabelText(/pin code/i), {
		target: { value: "560038" },
	});
};

beforeEach(() => {
	// Default: a PIN code nothing is known about, so the address fields behave
	// exactly as they would with the lookup absent.
	lookupPincode.mockResolvedValue({ city: null, state: null });
});

afterEach(() => {
	vi.clearAllMocks();
});

describe("BusinessStep", () => {
	it("disables submit until every required field is valid", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		const button = screen.getByRole("button", { name: /continue/i });
		expect(button).toBeDisabled();
		fillText();
		// Both selects are still empty, so it stays disabled.
		expect(button).toBeDisabled();
	});

	it("shows a field error on blur, not while typing", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		const pincode = screen.getByLabelText(/pin code/i);
		// 6 characters (satisfies min/max) but non-numeric, so validateField
		// reaches the pattern check and returns the field's own message rather
		// than a length-based one.
		fireEvent.change(pincode, { target: { value: "5600ab" } });
		expect(screen.queryByText(/valid 6-digit PIN code/i)).toBeNull();
		fireEvent.blur(pincode);
		expect(screen.getByText(/valid 6-digit PIN code/i)).toBeInTheDocument();
	});

	it("renders the two group headings", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		expect(screen.getByText("Who signs the agreement")).toBeInTheDocument();
		expect(screen.getByText("Registered address")).toBeInTheDocument();
	});

	it("offers no second street-address line", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		expect(screen.queryByLabelText(/line 2/i)).toBeNull();
		expect(screen.queryByLabelText(/landmark/i)).toBeNull();
	});

	it("disables every field while busy", () => {
		renderStep({ onSubmit: noop, busy: true, error: null });
		expect(screen.getByLabelText(/company\/firm's name/i)).toBeDisabled();
		expect(screen.getByLabelText(/business type/i)).toBeDisabled();
		expect(screen.getByRole("button", { name: /saving/i })).toBeDisabled();
	});

	it("wires an invalid select's aria-describedby to its error message", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		const state = screen.getByLabelText(/^state$/i);
		fireEvent.blur(state);
		const message = screen.getByText(/state is required/i);
		expect(message).toHaveAttribute("id", "current_address_state-error");
		expect(state).toHaveAttribute(
			"aria-describedby",
			"current_address_state-error",
		);
		expect(state).toHaveAttribute("aria-invalid", "true");
	});

	it("shows a server error", () => {
		renderStep({ onSubmit: noop, busy: false, error: "Invalid pincode" });
		expect(screen.getByRole("alert")).toHaveTextContent("Invalid pincode");
	});

	it("submits every field keyed by name, trimmed, with no line 2", () => {
		const onSubmit = vi.fn().mockResolvedValue(undefined);
		renderStep({ onSubmit, busy: false, error: null });
		fillText();
		fireEvent.change(screen.getByLabelText(/company\/firm's name/i), {
			target: { value: "  Acme Retail  " },
		});
		fireEvent.change(screen.getByLabelText(/business type/i), {
			target: { value: "4" },
		});
		fireEvent.change(screen.getByLabelText(/^state$/i), {
			target: { value: "Karnataka" },
		});
		fireEvent.click(screen.getByRole("button", { name: /continue/i }));
		expect(onSubmit).toHaveBeenCalledWith({
			name: "Acme Retail",
			company_type: "4",
			authorized_signatory_name: "Asha Rao",
			email: "asha@acme.in",
			current_address_line1: "12 MG Road, Indiranagar",
			current_address_district: "Bengaluru",
			current_address_state: "Karnataka",
			current_address_pincode: "560038",
		});
	});

	it("submits Individual (upstream code 7), which validation must not reject", () => {
		const onSubmit = vi.fn(async () => {});
		renderStep({ onSubmit, busy: false, error: null });
		fillText();
		fireEvent.change(screen.getByLabelText(/business type/i), {
			target: { value: "7" },
		});
		fireEvent.change(screen.getByLabelText(/^state$/i), {
			target: { value: "Karnataka" },
		});
		fireEvent.click(screen.getByRole("button", { name: /continue/i }));
		expect(onSubmit).toHaveBeenCalledWith(
			expect.objectContaining({ company_type: "7" }),
		);
	});

	it("prefills email from the profile but leaves it editable", () => {
		renderStep(
			{ onSubmit: noop, busy: false, error: null },
			{ mobile: "9990000001", email: "asha@acme.in" },
		);
		const email = screen.getByLabelText(/work email/i);
		expect(email).toHaveValue("asha@acme.in");
		expect(email).not.toHaveAttribute("readonly");
	});

	it("says where the agreement is sent and which mobile carries the rest", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		expect(
			screen.getByText(/reaches you on \+91 9990000001/i),
		).toBeInTheDocument();
	});
});

describe("BusinessStep name and PAN-derived business type", () => {
	it("prefills the name from the profile but leaves it editable", () => {
		// PAN verification is gone, so an upstream name is a suggestion, never a
		// locked "verified" value.
		renderStep({ onSubmit: noop, busy: false, error: null }, verifiedCompany);
		const name = screen.getByLabelText(/company\/firm's name/i);
		expect(name).toHaveValue("Umbrella Foundation");
		expect(name).not.toHaveAttribute("readonly");
		expect(screen.queryByText(/verified/i)).toBeNull();
	});

	it("submits the name the user typed over the prefill", () => {
		const onSubmit = vi.fn(async () => {});
		renderStep({ onSubmit, busy: false, error: null }, verifiedCompany);
		fillText();
		fireEvent.change(screen.getByLabelText(/^state$/i), {
			target: { value: "Karnataka" },
		});
		fireEvent.click(screen.getByRole("button", { name: /continue/i }));
		expect(onSubmit).toHaveBeenCalledWith(
			expect.objectContaining({ name: "Acme Retail", company_type: "1" }),
		);
	});

	it("preselects the business type from the PAN but still shows the question", () => {
		renderStep({ onSubmit: noop, busy: false, error: null }, verifiedCompany);
		expect(
			screen.getByText(/how is the business registered/i),
		).toBeInTheDocument();
		expect(screen.getByLabelText(/business type/i)).toHaveValue("1");
	});

	it("asks the question for a PAN category that cannot answer it", () => {
		renderStep(
			{ onSubmit: noop, busy: false, error: null },
			{
				...verifiedCompany,
				panCategory: "P",
			},
		);
		expect(
			screen.getByText(/your PAN doesn't say which of these you are/i),
		).toBeInTheDocument();
		expect(screen.getByLabelText(/business type/i)).toHaveValue("");
		expect(businessTypeValues().slice(0, 2)).toEqual(["3", "7"]);
	});

	it("lets the user fix an upstream name the pattern rejects", () => {
		renderStep(
			{ onSubmit: noop, busy: false, error: null },
			{
				...verifiedCompany,
				name: "Tata & Sons",
			},
		);
		const name = screen.getByLabelText(/company\/firm's name/i);
		expect(name).toHaveValue("Tata & Sons");
		fireEvent.blur(name);
		expect(screen.getByText(/use only letters/i)).toBeInTheDocument();
		fireEvent.change(name, { target: { value: "Tata and Sons" } });
		expect(screen.queryByText(/use only letters/i)).toBeNull();
	});

	it("starts the name empty when the profile has none", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		expect(screen.getByLabelText(/company\/firm's name/i)).toHaveValue("");
	});

	it("floats the PAN category's candidates to the top without dropping any", () => {
		renderStep(
			{ onSubmit: noop, busy: false, error: null },
			{
				mobile: "9990000001",
				panCategory: "F",
			},
		);
		const options = businessTypeValues();
		expect(options.slice(0, 2)).toEqual(["4", "2"]); // LLP, Partnership
		expect(options).toHaveLength(6); // every option still selectable
	});
});

describe("BusinessStep PAN 5th-letter check", () => {
	const warning = () => screen.queryByText(/name and PAN don't seem to match/i);

	it("stays quiet when a prefilled entity name matches the PAN", () => {
		// verifiedCompany: PAN AAATU1234E, name "Umbrella Foundation" → U.
		renderStep({ onSubmit: noop, busy: false, error: null }, verifiedCompany);
		expect(warning()).toBeNull();
	});

	it("warns on a prefilled entity name that does not match, without blocking", () => {
		const onSubmit = vi.fn(async () => {});
		renderStep(
			{ onSubmit, busy: false, error: null },
			{
				mobile: "9990000001",
				name: "Infosys Limited",
				pan: "AAACT1234A",
				panCategory: "C",
			},
		);
		expect(warning()).toBeInTheDocument();
		fillText();
		fireEvent.change(screen.getByLabelText(/^state$/i), {
			target: { value: "Karnataka" },
		});
		fireEvent.click(screen.getByRole("button", { name: /continue/i }));
		expect(onSubmit).toHaveBeenCalled();
	});

	it("checks a personal PAN only once the signatory is in, accepting either surname", () => {
		renderStep(
			{ onSubmit: noop, busy: false, error: null },
			{ mobile: "9990000001", pan: "ABCPS1234K", panCategory: "P" },
		);
		const name = screen.getByLabelText(/company\/firm's name/i);
		fireEvent.change(name, { target: { value: "Krishna Traders" } });
		fireEvent.blur(name);
		expect(warning()).toBeNull(); // signatory not settled yet

		const signatory = screen.getByLabelText(/authorised signatory/i);
		fireEvent.change(signatory, { target: { value: "Rohan Gupta" } });
		fireEvent.blur(signatory);
		expect(warning()).toBeInTheDocument();

		fireEvent.change(signatory, { target: { value: "Rohan Sharma" } });
		expect(warning()).toBeNull();
	});

	it("skips the check when no PAN reached the step", () => {
		renderStep(
			{ onSubmit: noop, busy: false, error: null },
			{ mobile: "9990000001", name: "Infosys Limited" },
		);
		expect(warning()).toBeNull();
	});
});

describe("BusinessStep PIN code lookup", () => {
	it("fills City and State from a complete PIN code", async () => {
		lookupPincode.mockResolvedValue({
			city: "Bangalore",
			state: "Karnataka",
		});
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "560001" },
		});
		await waitFor(() =>
			expect(screen.getByLabelText(/^city$/i)).toHaveValue("Bangalore"),
		);
		expect(screen.getByLabelText(/^state$/i)).toHaveValue("Karnataka");
		expect(lookupPincode).toHaveBeenCalledTimes(1);
		expect(lookupPincode).toHaveBeenCalledWith("560001", expect.anything());
	});

	it("does not fire for an incomplete code", () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "56001" },
		});
		expect(lookupPincode).not.toHaveBeenCalled();
	});

	it("resolves a state name upstream spells differently", async () => {
		// 522 wants the full "National Capital Territory of Delhi (UT)"; the lookup
		// answers "Delhi". A literal match would leave the dropdown empty.
		lookupPincode.mockResolvedValue({ city: "New Delhi", state: "Delhi" });
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "110001" },
		});
		await waitFor(() =>
			expect(screen.getByLabelText(/^state$/i)).toHaveValue(
				"National Capital Territory of Delhi (UT)",
			),
		);
	});

	it("leaves the dropdown alone for a state it cannot match", async () => {
		lookupPincode.mockResolvedValue({ city: "Leh", state: "Ladakh" });
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "194101" },
		});
		await waitFor(() =>
			expect(screen.getByLabelText(/^city$/i)).toHaveValue("Leh"),
		);
		expect(screen.getByLabelText(/^state$/i)).toHaveValue("");
	});

	it("assigns nothing when the response carries no city", async () => {
		lookupPincode.mockResolvedValue({ city: null, state: null });
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "999999" },
		});
		await waitFor(() => expect(lookupPincode).toHaveBeenCalled());
		expect(screen.getByLabelText(/^city$/i)).toHaveValue("");
	});

	it("stays silent when the lookup fails", async () => {
		lookupPincode.mockRejectedValue(new Error("boom"));
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "560001" },
		});
		await waitFor(() => expect(lookupPincode).toHaveBeenCalled());
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByLabelText(/^city$/i)).not.toHaveAttribute("readonly");
	});

	it("clears the previous code's values when the next one finds nothing", async () => {
		lookupPincode.mockResolvedValueOnce({
			city: "Bangalore",
			state: "Karnataka",
		});
		renderStep({ onSubmit: noop, busy: false, error: null });
		const pincode = screen.getByLabelText(/pin code/i);
		fireEvent.change(pincode, { target: { value: "560001" } });
		await waitFor(() =>
			expect(screen.getByLabelText(/^city$/i)).toHaveValue("Bangalore"),
		);

		// Second code is unknown upstream. Leaving Bangalore/Karnataka in place
		// would be a complete, valid, wrong address.
		lookupPincode.mockResolvedValueOnce({ city: null, state: null });
		fireEvent.change(pincode, { target: { value: "999999" } });
		await waitFor(() =>
			expect(screen.getByLabelText(/^city$/i)).toHaveValue(""),
		);
		expect(screen.getByLabelText(/^state$/i)).toHaveValue("");
	});

	it("never clears a city the user typed themselves", async () => {
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/^city$/i), {
			target: { value: "Mysuru" },
		});
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "560001" },
		});
		await waitFor(() => expect(lookupPincode).toHaveBeenCalled());
		expect(screen.getByLabelText(/^city$/i)).toHaveValue("Mysuru");
	});

	it("does not overwrite an edit made while the lookup is in flight", async () => {
		let settle: (v: { city: string; state: string }) => void = () => {};
		lookupPincode.mockReturnValue(
			new Promise((resolve) => {
				settle = resolve;
			}),
		);
		renderStep({ onSubmit: noop, busy: false, error: null });
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "560001" },
		});
		// The user gets there first. Aborting on a PIN-code change would not
		// cover this — the code has not changed.
		fireEvent.change(screen.getByLabelText(/^city$/i), {
			target: { value: "Mysuru" },
		});
		settle({ city: "Bangalore", state: "Karnataka" });
		await waitFor(() =>
			expect(screen.getByLabelText(/^state$/i)).toHaveValue("Karnataka"),
		);
		expect(screen.getByLabelText(/^city$/i)).toHaveValue("Mysuru");
	});

	it("aborts an in-flight lookup on unmount", async () => {
		lookupPincode.mockReturnValue(new Promise(() => {}));
		const { unmount } = renderStep({
			onSubmit: noop,
			busy: false,
			error: null,
		});
		fireEvent.change(screen.getByLabelText(/pin code/i), {
			target: { value: "560001" },
		});
		const signal = lookupPincode.mock.calls[0][1] as AbortSignal;
		expect(signal.aborted).toBe(false);
		unmount();
		expect(signal.aborted).toBe(true);
	});
});
