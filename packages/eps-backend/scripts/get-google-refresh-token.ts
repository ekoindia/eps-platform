#!/usr/bin/env tsx
/**
 * One-shot CLI that mints the Google OAuth refresh token for
 * GOOGLE_ADS_REFRESH_TOKEN (docs/features/google-ads-conversions.md).
 *
 * Requests both scopes: `datamanager` (what eps-backend uses to send the
 * signup conversion) and `adwords` (so the same token also works for Google
 * Ads API reporting tools). Needs a **Desktop app** OAuth client: Google
 * accepts any loopback redirect for those, so nothing has to be registered.
 *
 * Usage (from the repo root):
 *   npm run auth:google -w packages/eps-backend
 *
 * Credentials from env skip the prompts:
 *   GOOGLE_ADS_CLIENT_ID=xxx GOOGLE_ADS_CLIENT_SECRET=yyy \
 *     npm run auth:google -w packages/eps-backend
 */

import { execFileSync } from "node:child_process";
import * as http from "node:http";
import { stdin as input, stdout as output } from "node:process";
import * as readline from "node:readline/promises";

const SCOPES = [
	"https://www.googleapis.com/auth/datamanager",
	"https://www.googleapis.com/auth/adwords",
];
const PORT = Number(process.env.AUTH_PORT) || 3000;
const REDIRECT_URI = `http://localhost:${PORT}`;
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

/**
 * Opens the URL in the default browser. Non-fatal: the URL is always printed
 * so it can be opened by hand.
 * @param url - The consent URL.
 */
function openBrowser(url: string): void {
	const [cmd, args]: [string, string[]] =
		process.platform === "darwin"
			? ["open", [url]]
			: process.platform === "win32"
				? ["cmd", ["/c", "start", "", url]]
				: ["xdg-open", [url]];
	try {
		execFileSync(cmd, args, { stdio: "ignore" });
	} catch {
		// Non-fatal — the URL is printed above.
	}
}

/**
 * Trades the authorization code for tokens.
 * @param code - Code from Google's redirect.
 * @param clientId - OAuth client id.
 * @param clientSecret - OAuth client secret.
 * @returns The refresh token.
 * @throws When Google refuses, returns no refresh token, or a scope was
 *   unticked on the consent screen (Google lets users grant a subset).
 */
async function exchangeCode(
	code: string,
	clientId: string,
	clientSecret: string,
): Promise<string> {
	const response = await fetch(TOKEN_ENDPOINT, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			code,
			client_id: clientId,
			client_secret: clientSecret,
			redirect_uri: REDIRECT_URI,
			grant_type: "authorization_code",
		}),
	});
	if (!response.ok) {
		throw new Error(
			`Token exchange failed (HTTP ${response.status}): ${await response.text()}`,
		);
	}
	const data = (await response.json()) as {
		refresh_token?: string;
		scope?: string;
	};
	if (typeof data.refresh_token !== "string") {
		throw new Error(
			"No refresh_token in response.\n\n" +
				"Google only issues one on the FIRST consent approval. Revoke this\n" +
				"app's access and retry: https://myaccount.google.com/permissions",
		);
	}
	const granted = new Set((data.scope ?? "").split(" "));
	const missing = SCOPES.filter((scope) => !granted.has(scope));
	if (missing.length > 0) {
		throw new Error(
			`Consent did not grant: ${missing.join(", ")}\n` +
				"Re-run and leave every permission ticked on the consent screen.",
		);
	}
	return data.refresh_token;
}

/**
 * Serves one request on localhost and resolves with the authorization code
 * Google redirects there.
 * @returns The authorization code.
 */
function waitForCode(): Promise<string> {
	return new Promise((resolve, reject) => {
		const server = http.createServer((req, res) => {
			const url = new URL(req.url ?? "/", REDIRECT_URI);
			const error = url.searchParams.get("error");
			const code = url.searchParams.get("code");
			if (error) {
				res.writeHead(400, { "Content-Type": "text/plain" });
				res.end(`OAuth error: ${error}. You can close this tab.`);
				server.close();
				reject(new Error(`OAuth error from Google: ${error}`));
				return;
			}
			if (!code) {
				res.writeHead(400, { "Content-Type": "text/plain" });
				res.end("No authorization code received. Please retry.");
				return;
			}
			res.writeHead(200, { "Content-Type": "text/html" });
			res.end(
				"<h2>Authorization successful</h2><p>Close this tab and return to the terminal.</p>",
			);
			server.close();
			resolve(code);
		});
		server.on("error", (err: NodeJS.ErrnoException) => {
			reject(
				err.code === "EADDRINUSE"
					? new Error(
							`Port ${PORT} is in use. Stop that process or set AUTH_PORT.`,
						)
					: err,
			);
		});
		server.listen(PORT, "127.0.0.1");
	});
}

async function main(): Promise<void> {
	const rl = readline.createInterface({ input, output });
	const clientId =
		process.env.GOOGLE_ADS_CLIENT_ID?.trim() ||
		(await rl.question("OAuth Client ID: ")).trim();
	const clientSecret =
		process.env.GOOGLE_ADS_CLIENT_SECRET?.trim() ||
		(await rl.question("OAuth Client Secret: ")).trim();
	rl.close();
	if (!clientId || !clientSecret) {
		console.error("Error: Client ID and Client Secret are required.");
		process.exit(1);
	}

	const authUrl = `${AUTH_ENDPOINT}?${new URLSearchParams({
		client_id: clientId,
		redirect_uri: REDIRECT_URI,
		response_type: "code",
		scope: SCOPES.join(" "),
		access_type: "offline",
		prompt: "consent",
	})
		.toString()
		// Space-separated scopes as %20, as Google's docs show (values hold no literal "+").
		.replace(/\+/g, "%20")}`;
	console.log("\nOpening the browser for Google authorization.");
	console.log("If it does not open, paste this URL:\n");
	console.log(authUrl, "\n");
	openBrowser(authUrl);
	console.log(`Waiting for Google to redirect to ${REDIRECT_URI} ...\n`);

	const refreshToken = await exchangeCode(
		await waitForCode(),
		clientId,
		clientSecret,
	);
	console.log("─".repeat(60));
	console.log(`GOOGLE_ADS_REFRESH_TOKEN=${refreshToken}`);
	console.log("─".repeat(60));
	console.log(
		"\nPut it in eps-backend's .env (production: the VM's /deploy/.env). It is a secret.\n",
	);
}

main().catch((err: unknown) => {
	console.error("\nError:", (err as Error).message);
	process.exit(1);
});
