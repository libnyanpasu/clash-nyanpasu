// SPDX-License-Identifier: GPL-3.0-only
//
// Document endpoint of the embedded Clash Nyanpasu app (menu.d node
// `admin/services/nyanpasu/app`, action type `function`).
//
// The LuCI dispatcher calls `serve_document` as `call(fn, module, runtime.env)`,
// so `http`, `ctx`, `dispatched`, `ubus` and `uci` are the dispatcher's own
// runtime values, read as free identifiers. A leading `http` argument is
// accepted too, so the handler does not depend on that calling convention.
//
// The document is the only authenticated entry to the app: its static assets
// are served by the ACL-free `/www/cgi-bin/nyanpasu-ui`, and every RPC the app
// makes is authorized per call by rpcd. This handler therefore refuses to hand
// out the document unless the session may call `nyanpasu.rpc_call` and the
// connection is HTTPS (or the operator opted into plaintext).

import { readfile } from 'fs';

const DEFAULT_WEBUI_DIR = '/usr/share/nyanpasu/webui';
const ASSET_PREFIX = '/cgi-bin/nyanpasu-ui/';
const MAX_DOCUMENT_BYTES = 1048576;

// Mirrors docs/spec/2026-11-26-openwrt-luci-embedded/design.md section 2.1,
// plus 'wasm-unsafe-eval' so Shiki's Oniguruma WASM compiles cleanly in logs/changelog.
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

// Identifiers the dispatcher binds in the scope it calls the handler with; an
// absent one reads as null. `global` is not that scope, so name each one.
function environment() {
	return { http, ctx, dispatched, ubus, uci };
}

function request_object(args, env) {
	const first = args[0];

	if (type(first) == 'object' && type(first.header) == 'function' && type(first.status) == 'function')
		return first;

	return env.http;
}

function uci_option(env, option, fallback) {
	let value = null;

	try {
		// A fresh cursor reads the file instead of a copy the long-lived uhttpd
		// process cached earlier.
		value = require('uci').cursor().get('nyanpasu', 'main', option);
	}
	catch (e) {
		value = null;
	}

	value ??= env.uci?.get('nyanpasu', 'main', option);

	return (type(value) == 'string' && length(value)) ? value : fallback;
}

function request_env(http, name) {
	return (type(http.getenv) == 'function') ? http.getenv(name) : getenv(name);
}

function is_https(http) {
	const value = lc(request_env(http, 'HTTPS') ?? '');

	return (value == 'on' || value == '1');
}

function session_may_call_rpc(env) {
	const sid = env.ctx?.authsession;

	if (type(sid) != 'string' || !length(sid))
		return false;

	if (env.ctx?.node?.readonly || env.dispatched?.readonly)
		return false;

	let access = null;

	try {
		const bus = env.ubus ?? require('ubus').connect();

		access = bus?.call('session', 'access', {
			ubus_rpc_session: sid,
			scope: 'ubus',
			object: 'nyanpasu',
			'function': 'rpc_call'
		});
	}
	catch (e) {
		return false;
	}

	return access?.access === true;
}

// Point entry document asset references at the static `.gz` CGI responder and
// strip any `<base>` tag so in-document SVG `url(#id)` references stay intact.
// Because Vite emits JS/CSS sub-resources via relative URLs, chunks, styles and
// module workers loaded from `/cgi-bin/nyanpasu-ui/assets/...` follow automatically.
function rewrite_document(html) {
	html = replace(html, /<base\s+href=["']\/["']\s*\/?>/ig, '');
	html = replace(html, 'src="./', `src="${ASSET_PREFIX}`);
	html = replace(html, 'href="./', `href="${ASSET_PREFIX}`);
	html = replace(html, "src='./", `src='${ASSET_PREFIX}`);
	html = replace(html, "href='./", `href='${ASSET_PREFIX}`);
	html = replace(html, 'src="/assets/', `src="${ASSET_PREFIX}assets/`);
	html = replace(html, 'href="/assets/', `href="${ASSET_PREFIX}assets/`);
	html = replace(html, "src='/assets/", `src='${ASSET_PREFIX}assets/`);
	html = replace(html, "href='/assets/", `href='${ASSET_PREFIX}assets/`);

	return html;
}

function plain_response(http, code, reason, body) {
	http.status(code, reason);
	http.header('Content-Type', 'text/plain; charset=utf-8');
	http.header('Cache-Control', 'no-store');
	http.header('X-Content-Type-Options', 'nosniff');
	print(body, '\n');
}

function serve_document(...args) {
	const env = environment();
	const http = request_object(args, env);

	if (!http)
		die('nyanpasu_app: no LuCI HTTP context available');

	if (!session_may_call_rpc(env))
		return plain_response(http, 403, 'Forbidden',
			'Forbidden: opening Clash Nyanpasu needs a LuCI session with write access to this app.');

	if (!is_https(http) && uci_option(env, 'allow_insecure_http_embed', '0') != '1')
		return plain_response(http, 403, 'Forbidden',
			'Forbidden: Clash Nyanpasu opens only over HTTPS LuCI, because the app handles subscription URLs and configuration. ' +
			"Switch to HTTPS, or set 'option allow_insecure_http_embed 1' in /etc/config/nyanpasu for local testing.");

	const webui_dir = replace(uci_option(env, 'webui_dir', DEFAULT_WEBUI_DIR), /\/+$/, '');
	const html = readfile(`${webui_dir}/index.html`, MAX_DOCUMENT_BYTES);

	if (html == null)
		return plain_response(http, 503, 'Service Unavailable',
			'Service Unavailable: the Clash Nyanpasu web UI is not installed. Install the nyanpasu-webui package.');

	http.status(200, 'OK');
	http.header('Content-Type', 'text/html; charset=utf-8');
	http.header('Cache-Control', 'no-store');
	http.header('X-Content-Type-Options', 'nosniff');
	http.header('X-Frame-Options', 'SAMEORIGIN');
	http.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
	print(rewrite_document(html));
}

// The dispatcher loads the handler with `require()`, which takes the returned object.
return { serve_document, rewrite_document };
