# Unified RPC

Use this guide when adding or changing an application command, frontend call, or
shared event. See [architecture](architecture.md) for dependency and actor rules.

Application commands use the neutral `nyanpasu-rpc` registry, with Tauri IPC, HTTP and opt-in local sockets as transport adapters. The [target RPC layer](../design/application-platform-extraction.md#rpc-targets) will add the CLI as a client of the local transport. Commands should be thin adapters. They should:

- parse request DTOs;
- call `NyanpasuClient`;
- map domain errors into command errors;
- never perform business orchestration directly;
- never read or mutate config through globals;
- never spawn core/service background tasks directly.

Allowed shape, in `nyanpasu-rpc/src/commands/settings/app.rs`, below the `settings` namespace;
the mutation requires `settings:write` and is exposed where `settings` is (HTTP and the local
socket), both derived from its position:

```rust
#[nyanpasu_rpc::rpc(privacy)]
pub async fn patch_app_config(
    client: nyanpasu_rpc::registry::RpcState<'_, NyanpasuClient>,
    patch: ApplicationPreferencesPatch,
) -> Result<RpcUnitMutationOutcome> {
    Ok(client.patch_app_config(patch.into()).await?.into())
}
```

Avoid shape:

```rust
#[tauri::command]
pub async fn patch_verge_config(patch: IVerge) -> Result<()> {
    Config::verge().draft().patch_config(patch)?;
    CoreManager::global().update_config().await?;
    Config::verge().apply();
    Ok(())
}
```

### Use the unified RPC surface

A setting whose privilege class differs from ordinary preferences uses a dedicated command, with transport exposure declared on that command. Each command requires one permission, so each `patch_*` command has a concrete request type that writes only fields of the resource it writes; reject fields of another resource while decoding the request type, and split the domain when another such field or a policy group would grow the exception list.

| Request type (`nyanpasu-config`) | Command                     | Permission       | Writes                                                                                                              |
| -------------------------------- | --------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| `ApplicationPreferencesPatch`    | `patch_app_config`          | `settings:write` | ordinary application preferences                                                                                    |
| `SystemSettingsPatch`            | `patch_system_settings`     | `system:write`   | autostart, system proxy, proxy guard, bypass list, PAC URL, network rules                                           |
| `ClashSettingsPatch`             | `patch_clash_config`        | `settings:write` | `expand_include_all`, `break_connection`                                                                            |
| `ClashSystemPatch`               | `patch_clash_system_config` | `system:write`   | TUN, ports, controller and control channel, transparent proxy, DNS and hosts tables, web UI templates, field filter |
| `ClashOverridesSettingsPatch`    | `patch_runtime_overrides`   | `settings:write` | `log-level`, `ipv6`, `unified-delay`, `tcp-concurrent`                                                              |
| `ClashAccessPatch`               | `patch_runtime_access`      | `system:write`   | `allow-lan`, `secret`                                                                                               |
| `Mode`                           | `set_proxy_mode`            | `proxy:write`    | the proxy mode                                                                                                      |

The network rules (`network_automation`) are a `system` setting rather than an ordinary
preference: applying a rule writes the system proxy, TUN and transparent proxy switches, so a
caller without `system:write` must not be able to change them through a policy. Their live status
carries the Wi-Fi name and gateway, so `get_network_automation_status` is marked `sensitive`;
`apply_network_automation` and `request_wifi_name_access` (an OS location prompt) are `system:write`
mutations that return the status as `RpcNetworkAutomationStatus`: a redacted response
carries `NetworkAutomationSummary` (supported, whether a rule matched and what each switch did),
with no Wi-Fi name, gateway, rule id or refusal text. A refused policy is projected to the fixed
`invalid_network_automation` public error; an admitted `system` writer receives the full diagnostic. All three are Desktop-only. The rules themselves name Wi-Fi networks and gateway
MAC addresses, so the safe settings view (`get_app_settings`) reduces them to
`network_automation_enabled`; the rule editor reads the full config (a sensitive query) and
writes through `patch_system_settings`.

First-run acceptance uses its desktop-only `accept_usage_notice` mutation;
neither ordinary nor system patches accept `first_run`. The `settings:read`
status query returns details, while the non-sensitive `meta:read`
`get_usage_notice_required` query returns only whether the desktop GUI gate is
required (false on the standalone server).

Hotkeys, service mode, remote access and the core selection keep their dedicated commands
(`set_hotkeys`, `set_service_mode`, `set_remote_access`, `change_clash_core`). The whole
`overrides` record is in no Clash patch: replacing it also writes the proxy mode and the
ordinary overrides, which are other classes, so overrides are written only through the
three per-class commands above. This is an intentional tightening of the wire contract: a
`patch_clash_config` body with `overrides`, or any field of another class, is refused as a
whole with `invalid_params` and commits nothing. `NyanpasuAppConfigPatch` and
`ClashConfigPatch` stay the internal patches of trusted Rust callers and are not exported
to the frontend schema.

Every request type is decoded through its internal full patch, so omitted and `null`
fields, aliases and unrelated unknown keys keep their meaning, and is then projected
explicitly. The projection destructures the full patch without `..`, so a field added to
the config must be classified before it compiles; a present field of another class,
whatever its value, refuses the whole patch and names the field the way the wire spells it
(for example `allow-lan`). Converting a request back to the full patch sets only its own
fields. For an ordinary field `null` is a no-op; only the double-option fields
(`theme_color`, `release_channel`, `pac_url` and the optional Clash ports) clear on `null`. A generated
schema is derived from the fields of the request type and never advertises a field of
another class.

`remote_access` is written only by `set_remote_access`, a `remote:write` mutation reachable
from Desktop and the same-user local socket but never over HTTP, that
returns `MutationOutcome`: the settings commit first, then the HTTP listener follows
them (`HttpServerActor` restarts on `port`, `serve_webui`, `auth`, `listen`, `lan_allow`, `tls`,
`anonymous_permissions` or certificate changes), and a listener that cannot follow is a
`http_server_unavailable` degradation, never a rollback. A single serial owner
(`RemoteAccessClient` in core) runs the whole operation, so concurrent edits cannot
configure the listener from an older snapshot and a caller that leaves does not cancel
it. Startup validates the saved settings (`RemoteAccessConfig::validate` rejects
`anonymous_permissions` beyond the `operator` role, `auth: optional` beyond `listen: local`, a
network `listen` without `tls: self_signed`, and `listen: lan` with an empty `lan_allow`) before
activating a listener. `get_http_server_status` is HTTP- and Local-exposed and
never carries a credential; `get_local_socket_status` returns the endpoint path, so it is a
`remote:read` query on Desktop and Local only. `list_local_networks` returns the host's IPv4
networks (interface name, address and CIDR network) that `lan_allow` may name; it is a Desktop-only
`remote:read` query, so the reviewed Local allowlist is unchanged. `get_remote_access_certificate`
(a Desktop-only `remote:read` query) reads the local root and the listener's current certificate
without making either and returns their viewer fields (`RemoteAccessCertificates` of
`TlsCertificateDetails`: subject, issuer, serial, validity, SANs, algorithms and SHA-256/SHA-1
fingerprints), so the settings page shows them while nothing listens.
`open_remote_access_certificate` (a Desktop-only native `remote:write` mutation, capability `opener`)
shows the root in the platform's read-only viewer: the Windows certificate dialog, Quick Look on
macOS, or `gcr-viewer`, else `xdg-open`, on Linux; none of them imports it into a trust store.
`export_remote_access_authority` (Desktop-only native, capability `dialog`) saves the root as a PEM
`.crt` file the user chooses, for importing on other devices. Access tokens and browser sessions are managed
through the `remote` commands in `nyanpasu-rpc/src/commands/remote/{tokens,sessions,settings}.rs`
(`list_remote_access_tokens`, `create_remote_access_token`, `revoke_remote_access_token`,
`list_remote_browser_sessions`, `revoke_remote_browser_session`), which Desktop and the local
socket may call and HTTP never offers. A token holds a `Grant`: the `viewer`, `operator` or
`admin` role, or a custom permission map without `meta` or `remote`; it is validated when the token is
issued and again when the stored record is loaded, so loading rejects a grant that issuance
forbids (`owner`, `anonymous`, or a custom map holding `meta` or `remote`).
When the bounded browser-session table is full, a login evicts the caller's least recently
active session first (or the least recently active session overall) and announces its
revocation; capacity never turns into a global login denial.
`create_http_launch_url` stays Desktop-only: it is a browser credential, and a mutation so
launch codes are not kept in a client cache.

`tls: self_signed` serves HTTPS with certificates from the application's own certificate
authority. The remote-access authentication owner makes the root (ten years, path length zero, no
name constraints) when HTTPS is turned on or first needed, and keeps it with the token hashes in
`auth-secrets.json`; it is replaced only near its end or by `reset_remote_access_tls`
(`remote:write`, Desktop and Local only), because a new root breaks every client that trusted or
pinned it. The listener presents a seven-day certificate the root issues for `localhost`, the host
name and every interface address (an `HttpTlsIdentitySource` port, installed late like the
authenticator; `nyanpasu-os` implements the generator), followed by the root. It is memory only:
the owner issues a new one when none exists, the host's addresses changed, or less than two days are
left, and the listener asks for it every minute and presents a new one from the next handshake on
without restarting; only a new root restarts the listener. A listener that must serve HTTPS and has
no usable certificate, or one it cannot build a TLS configuration from, stops with the
`tls_unavailable` fault; it never falls back to plain HTTP, and `reset_remote_access_tls` repairs
it. Certificates are valid from one day before they were made, so a device whose clock runs behind
does not reject them. `get_http_server_status` carries the root's SHA-256 fingerprint and the
current certificate's expiry, which are public to every TLS client. The settings
split who may reach the listener from how they authenticate: `listen: local` binds `127.0.0.1`;
`listen: lan` and `listen: any` bind every IPv4 interface, always serve HTTPS and require a
credential from every caller (`auth: required`), loopback peers included. `listen: lan` drops a
connection before the TLS handshake unless its peer is loopback or in a `lan_allow` network. Its `Host` policy accepts an IP literal on the bound port or a name the
certificate covers (`localhost`, the host name and `<host>.local`); a `Host` without a port names
the scheme's default port (443 under TLS), as browsers send it; HTTP/2 carries the authority as
`:authority` instead of `Host`, so the policy reads either and refuses a request in which they
differ. The session cookie is `Secure` under TLS. `nyanpasu-cli` pins the root's fingerprint per
context (`context add --fingerprint`, or an interactive trust on first use that prints it), accepts
a certificate that root signed and that is within its validity whatever name it was reached by,
sends nothing, not even the token, to a server with another root, and exits with status 4. `nyanpasu-server`
keeps its plain loopback listener.

`set_hotkeys` and `set_service_mode` are Desktop-only mutations. The shared
`patch_app_config` command's validating decode rejects `Some` for `hotkeys` or
`enable_service_mode` on both Desktop and HTTP, before handler admission. Empty arrays, `false` and same-value writes
still count as requests; a mixed patch is rejected as a whole with
`invalid_params` (HTTP 400, no domain payload). Explicit `null` leaves these two
ordinary Option fields unchanged. These settings are absent from the concrete
preferences DTO's schema. Their dedicated commands use the internal domain patch;
`remote_access` is written only through its serial owner.

`install_cli` is a Desktop-only native `system` mutation (capability `os_integration`) behind the
settings action that puts `nyanpasu-cli` on `PATH` for the macOS app and the AppImage; packages and
the Windows installer can provide it. The command starts the bundled
`nyanpasu-cli --json install` (`adapters/cli_install.rs`) rather than linking in the shell, so the
CLI alone owns the link and the standalone copy an AppImage needs, because its mount disappears
with the app.

On Windows the desktop checks the persisted user and system `PATH` directly.
`set_cli_user_path` is a Desktop-only `system:write` mutation with `os_integration`.
It accepts only `enabled` and uses the bundled CLI directory. It edits only the
current user's entry, and broadcasts the environment change after committing it.
The CLI sidecar still reports and installs agent skills, with its console suppressed.

HTTP retains `retry_configuration_effect(Hotkeys)` and profile mutations;
conditional elevation follows the injected shell policy. Desktop, including
embedded HTTP/local, uses interactive OS consent. The standalone server injects
`RefuseElevation`; command metadata does not replace that execution policy.
The Local allowlist, which includes `patch_app_config`, is listed under
[Desktop local client and listener](#desktop-local-client-and-listener).
`get_configuration_status` is a query; the two dedicated setters are mutations in
the hand-maintained Specta metadata.

- Declare new application commands with `#[nyanpasu_rpc::rpc(...)]`; the macro generates transport handlers and registers them with `UnifiedRpc`. Do not add standalone `#[tauri::command]` application APIs, direct `generate_handler!` registration, or a separate HTTP implementation of the same operation.
- Commands returning committed mutation outcomes or sensitive-filtered update snapshots must declare canonical union reply types (`RpcUnitMutationOutcome`, `RpcProfileMutationOutcome`, `RpcFolderMutationOutcome` wrapping `RpcMutationOutcome<T>`, `RpcAppUpdateOutcome`, or `RpcNetworkAutomationStatus`) and pass `privacy` on `#[nyanpasu_rpc::rpc(..., privacy)]`. The macro extracts original completion metadata before projecting `Public` shapes so aliases resolve through `RpcResponseProjection` while raw domain outcome returns under `privacy` fail compilation.
- Keep command metadata in `backend/tauri/src/specta_export.rs`. Register read-only operations as queries and side-effecting operations as mutations, even if their names start with `get` or `query`. Regenerate TypeScript bindings through the existing export workflow; do not hand-edit generated bindings.
- Frontend application calls use generated protocol types and transport adapters from `@nyanpasu/rpc`, then query/mutation bindings from `@nyanpasu/query`. The app injects the RPC client/context into query providers. Transport selection belongs in the RPC package. Do not call raw Tauri `invoke`, import legacy transport bindings for application commands, or add ad hoc HTTP fetches in pages/hooks.
- Native Tauri plugin APIs and frame delivery remain boundary-specific adapters. Channel subscription control is an application operation: declare it with `#[nyanpasu_rpc::rpc]`, register it as a mutation, and call it through `rpc`. The desktop dispatcher binds Channel descriptors to the invoking webview; a Channel does not opt an operation into HTTP. Browser-accessible UI must guard native capabilities and provide an appropriate browser path or explicit unsupported state.

### Neutral declarations and native wrappers

`rpc` generates a neutral handler and declaration metadata. An accompanying
`#[tauri::command]` additionally generates and registers the native wrapper that
extracts State, AppHandle, Window, Webview and Channel inputs. Shared declarations
live in `backend/nyanpasu-rpc/src/commands/` and have no native wrapper: they
declare `RpcState<'_, NyanpasuClient>` (or `Storage` or `PathResolver`) from the
explicit `RpcDependencies` slots, `rpc(owner)` with `RpcCaller` as the annotated
source marker (which the macro rewrites to `RpcOwner` on the generated
underlying implementation function, so command bodies receive only `RpcOwner`
rather than the caller's permissions or metadata), and (for `rpc_describe`)
`RpcDescribeContext` built from `RpcCallMeta` and `RpcCaller`. These neutral
declaration types live in `nyanpasu-rpc::registry` and are omitted from Specta's
schema. At dispatch, the generated neutral handler receives borrowed
dependencies, `RpcCallMeta`, and `RpcCaller`, extracts `RpcOwner` (for
`rpc(owner)`) or `RpcDescribeContext` (for `rpc_describe`), and passes only those
narrower bindings to the implementation.
None of these injected bindings are decoded from request JSON. Both paths
preserve camelCase inputs, unknown-field compatibility, Result aliases and empty-object/null
handling for zero inputs.

HTTP and the local socket are independent targets, derived from the namespace's `expose`;
desktop remains the complete surface. A native command exposed beyond the desktop names its
`expose` itself and needs a transport-neutral signature: the attribute fails at compile time
otherwise (`exposing a command over HTTP requires a transport-neutral signature`, or the local
socket diagnostic). A valid declaration can still
return `unsupported` when its host lacks a required capability.

`RpcTarget::Ubus` is the application embedded in LuCI on an OpenWrt host. It offers the same
features as the desktop, so every transport-neutral command belongs to it whatever its
`expose` says; native commands and events do not. A command whose feature a router does not
have opts out with `no_ubus = "reason"`, and
`ubus_offers_every_shared_command_but_the_reviewed_exclusions` lists the exclusions. Write
the reason for the reader: it stays in the source. `rpcd` keeps no list of its own. Before
adding a shared command, check that the headless server can complete it, or exclude it, so
that `rpc_describe` never offers a command that always fails.
The `rpcd` plugin reaches the server over the local socket and asks for the `ubus` feature in
its `Hello`. Only a server composed with `HostProfile::OpenWrt` (`LocalServer::accept_ubus`)
accepts it; every call of that connection is then admitted and audited as `Ubus`. A server
that does not is the process of an older package, and `rpcd` reports
`service_version_mismatch` instead of falling back to `Local`. This selects a command set; it
is not a security boundary. The boundary is the `write` ACL of the `rpc_*` ubus methods, and
that ACL is equivalent to root on the router, because the application chooses the core and
the configuration that root runs.
Each ubus call is its own process and connection, so state that spans calls has the fixed
owner `ubus` and a lease instead of a connection: log sessions expire after 45 seconds, and
`get_clash_connection_details` keeps frames coming for ten seconds after each query.

`capabilities(...)` and `optional_capabilities(...)` record
required facilities and reachable conditional effects. Optional elevation is
valid on the local socket; it is not a blanket rejection or an execution policy.
Production declarations classify required facilities separately from conditional
effects. Reachability includes indirect tray refreshes after profile commits,
lifecycle completion and proxy-cache notifications, even for reads that refresh
that cache. These presentation effects remain optional. Native admission errors
name the unavailable shell command; HTTP retains its existing rejection message.
The composition root explicitly supplies `ServerInfo` and available capabilities;
metadata describes availability, not authorization or elevation consent. `ServerInfo.host` names
the managed system (`openwrt`, or `generic` when absent), so a client can leave out features that
host does not have. The shared
authorization slice (part of design Layer 05) adds `rpc_describe` as the
fourteenth reviewed production local command (and on Desktop/HTTP) and enforces
fail-closed admission in `nyanpasu-rpc::permission::Authority`: authentication resolution (and
missing HTTP auth context rejecting with `401 unauthorized`) precedes method and
event availability lookup; resolved callers are then checked in order for known
name (`unknown_method`), target/capability/native-linkage availability
(`unsupported`), the required permission (`403 forbidden`, naming it:
`missing permission proxy:write`), resource admission, and
parameter decoding/execution. The same target/capability/permission policy applies
across direct HTTP routes (`/bridge/logs/archive` at `logs:read`,
`/bridge/connection-details` at `traffic:read` and `/bridge/icons/{*path}` at `system:read`), named and
unnamed `/bridge/events` SSE (filtering by target/capability/permission plus `resync`
and session revocation cancellation), and `LocalServer` `Subscribe` (refusing
`Forbidden`/`Unsupported` before snapshot or event-stream allocation).
`rpc_describe` requires `meta:read`, which every resolved caller holds, so any resolved
caller may describe itself (unresolved/unauthenticated callers still receive
`401 unauthorized`); it reports the caller's role (absent for a custom map) and permissions,
and for each command its permission, its `sensitive` marking and whether `allowed` holds for
this target, capabilities, native linkage and permissions, without disclosing other principals
or credentials.
`LocalSocket` attributes the peer OS user (`UID`/`SID` in
`nyanpasu-single-instance`). HTTP consumes a late-bound `HttpAuthenticator` port
(`RpcHttpAuthenticator` / `NyanpasuClientHttpAuthenticator`) backed by
`RemoteAccessAuthActor`: after Host/Origin verification and `Content-Type: application/json`
checks on `/bridge/rpc`, credentials resolve in order as `Authorization: Bearer <token>` on
`/bridge/*` only (`Principal::Token`), `nyanpasu_session` (`HttpOnly; SameSite=Strict; Path=/`)
cookie (`Principal::Session`, `sess_...`), or (under `auth: optional` with `listen: local`)
`Principal::Anonymous` with the `anonymous` role, which holds only the non-sensitive meta queries, plus
`anonymous_permissions` capped at the `operator` role by `cap_anonymous_permissions`, whatever
the persisted settings say. The desktop window and the same-user local socket are the `owner`;
a launch-code session is `admin`; a token, and every browser session opened with it, holds the
token's grant. Unauthenticated HTML document `GET` requests redirect
(`302`) to the CSP-locked `/login` page; `GET /?code=...` exchanges a 60-second single-use
launch code for a session cookie and a page that opens `/`; `POST /bridge/login` (JSON
`{ token }`) creates a token-backed browser session; and `POST /bridge/logout` revokes the session
and clears the cookie (`Max-Age=0`). `PrincipalStreams` watches `AuthRevocation` (and cancels all active
streams if the receiver lags or closes) so active SSE and `Frontend::Dev` WebSocket streams
terminate on token/session revocation or expiry. `RpcOwner::http` derives from
`principal.audit_label()` and the validated `X-Nyanpasu-Client-Id` header (or `?client_id=`
fallback on `/bridge/events` and `/bridge/connection-details`). Authentication rejections
log at `WARN` on `nyanpasu::remote_access` with peer IP and optional public token ID only,
never raw secrets, cookies, or launch codes; audit headers log only non-secret public
principal identifiers (`desktop:<window>`, `local_socket:<user>`, `session:<id>`,
`token:<id>`, `anonymous`). Layer 09 delivers public typed
application and transport-parse error privacy (`PublicFailure`, `CoreLogCommandError`,
optional `IpcError::detail`, and `ResponseVisibility` projection across RPC, parse/route
rejections, `/bridge/icons/*`, `/bridge/events`, and `LocalServer`). The redaction layer
(`nyanpasu-rpc::redaction`) decides the visibility after admission and stores it in the call
metadata (`RpcCallMeta::visibility`); the `rpc` wrapper encodes results and errors for it.
Until the layer has its own rules it applies the transitional rule of the
[permission namespace spec](../spec/2026-11-16-rpc-permission-namespace/design.md#25-脱敏投影)
(C-2): a caller that holds `write` on the resource it called gets `Full` visibility, every other
caller `Public`. Visibility projects errors and the replies that implement
`RpcResponseProjection` (declared with `rpc(privacy)`); ordinary successful values and event
payloads are returned unchanged, so a caller admitted to a sensitive query receives its value.
Errors of requests and subscriptions that no admitted resource produced (a malformed request,
an unknown method or event) are always `Public`.
The allowlist is independent of HTTP; signature compatibility never grants exposure.

The committed resource table `nyanpasu-rpc-protocol/src/permission/generated.rs`
(`RESOURCES`, rows of `ResourceMetadata`) is the only source of the authorization metadata of
every resource a caller is admitted to — commands, shared events, direct HTTP routes and
streams: name, logical namespace, kind, effect, permission, `sensitive`, source, targets and
capabilities.
`#[rpc]` registers only implementation facts (`CommandEntry`: name, kind, whether the neutral
handler is transport-neutral, and the handler); the registry matches each linked entry to its
row by name and refuses an entry without one (`SetupError::UndeclaredCommand`).

Events, routes and streams are declared with `nyanpasu_rpc::resource!` in the namespace module
they belong to, for example `resource!(event "core-logs-changed", targets = [desktop, http,
local], sensitive)` in `commands/logs/core.rs`; it expands to nothing and only the generator
reads it. They read their namespace's resource. Their targets are explicit, because routes and
streams are not offered to the desktop, and stay within the namespace's exposure. `EventName` keeps only the wire identities;
`EventName::resource()` returns an event's row, and a protocol test requires every identity to
have exactly one row. Transports admit a route or stream through its named row
(`permission::declared(ICON_FETCH)`), never a permission literal.

`Authority::admit` takes the row, the transport and the caller's `Permissions`, never its
identity, role or the row's `sensitive` marking, and
refuses in a fixed order: `401` for an unresolved caller, `unsupported` for a row not offered on
the transport or whose capabilities the host lacks, `403` for a missing requirement; the registry
resolves the name (`unknown_method`) and the linked handler before it. `Authority::visible` is
the same predicate for filtering event deliveries and `rpc_describe`. After admission the call
metadata carries the admitted row (`RpcCallMeta::resource`): the seam for the reserved data
sharing layer and for the redaction layer of the
[permission namespace spec](../spec/2026-11-16-rpc-permission-namespace/design.md#46-rpc-的生命周期与请求管线).

The table's development-only generator in `nyanpasu-rpc-macro` follows the explicitly listed
production roots (currently `tauri/src/ipc.rs` and `nyanpasu-rpc/src/commands/mod.rs`, treated
as one module tree) through inline and ordinary external modules, records each declaration's
module path below its root as the row's `namespace`, inherits ancestor `cfg`/`cfg_attr` guards
and excludes test fixtures. It owns every rule about where a declaration stands and what it may
say, and reports every invalid declaration at once. It does not resolve arbitrary Rust module
systems or add a protocol build dependency on application code.

Every declaration stands in the namespace tree. A top-level module of either root that declares
`nyanpasu_rpc::namespace!(expose = [http, local])` is a resource of the permission model, and
every declaration below it derives its requirement from its position
(`PermissionSource::Derived`): the resource is the top-level module, the level is the effect,
and events, routes and streams read. A command whose level differs from its effect writes
`access = read|write` (`PermissionSource::Override`, at most `MAX_OVERRIDES`). The exposure is
inherited and only narrows: a module below may declare a smaller `expose`, and a command may
write its own. `namespace!(sensitive)` marks a subtree and `sensitive` marks one command. Both
roots form one tree, so a native module (`tauri/src/ipc/system/os.rs`) inherits the settings
of the shared one of the same path (`nyanpasu-rpc/src/commands/system`); native commands that
stay on the desktop write `expose = []`. `meta` holds only `rpc_describe` and
`get_usage_notice_required`, and a namespace is unconditional: `cfg` guards go
on the declarations below it. A declaration outside a registered
top-level module is an error, and the attribute rejects `permission`, `http` and `local` at
compile time.

To add a command, put the function in the module of its domain and write `#[rpc]` or
`#[rpc(query)]`: it derives its requirement and exposure, and every role that holds the
requirement reaches it. A new top-level module is a new `Resource`, which changes the
permission model and the roles; that is a reviewed change of its own. The generator writes
the `Resource` enum (`nyanpasu-config/src/application/permission/generated.rs`) from the
top-level `namespace!` declarations, one variant per module in name order, documented by
the first paragraph of the module documentation. The roles stay hand-written: the tests that
`owner` writes every resource and that pin the resource names fail until both name it. Resource
names are persisted in tokens and settings, so renaming a top-level module is a migration of
the stored names, not only a move. When commands move, migrate the roots, schema and
handler inventories together.
Run from `backend/`:

```sh
cargo test -p nyanpasu-rpc-macro --features syn/full export_rpc_resource_table -- --ignored
cargo test -p nyanpasu-rpc-macro --features syn/full rpc_resource_table_is_fresh
cargo test -p nyanpasu-rpc-macro --features syn/full export_capability_inventory -- --ignored
```

The exporter writes explicitly; the freshness test only compares. Regenerate
after changing names, targets, capabilities, permissions, markings, modules or declaration
guards. The
registry loads the table before associating linked handlers, so an unlinked native
wrapper leaves a known command returning `unsupported`. The host coverage test
(`assert_command_category_inventory`) checks that each row has exactly one linked declaration
of its kind and that a row exposed beyond the desktop has a transport-neutral handler.
Declarations that exist only in tests have hand-written rows in
`nyanpasu-rpc/src/registry/test_resources.rs`, compiled under `test` or the dependency-free
`test-resources` feature (implied by `test-support`). Regenerate the three frontend bindings
as well; this seam must leave them unchanged.

`nyanpasu-rpc/src/permission_baseline.rs` compares the authorization of every command, event,
route and stream with the reviewed baseline in `nyanpasu-rpc/tests/fixtures/permission-baseline.txt`,
on every transport for the unresolved caller and every combination of levels on the grantable
resources. A change that is not meant to alter authorization must leave that comparison empty.
The scope table the permission switch replaced is kept, frozen, in
`permission-scope-baseline.txt`; `permission_baseline/mapping.rs` checks that every admission
difference between it and the current table is in the reviewed change list.

The capability inventory uses Linux's rows as one `[baseline]`, with per-platform
differences: `+ row` adds or replaces a command and `- name` removes it. Its
freshness check compares the complete generated inventory for every platform.

`#[rpc]` generates a `schema` function in a module named after each visible
command. Private handlers used in local tests need no exported signature.
It exports the Rust argument names and the declared return type, omitting
injected dependencies and retaining typed Channels. Keep the command lists in
`build_specta_builder` in sync with the declarations. Its `schema_commands!`
collector converts argument names to camelCase for Tauri Specta without generating handlers
for shared commands. The GUI collector alone uses `tauri_specta::internal::command`
because the public collector requires native commands. Recheck this constructor
and run `specta_export::tests::export_typescript_bindings` on upgrades.
`build_transport_builder` registers only `unified_rpc::native::call_rpc`.
The shell's `DesktopRpc` binds native handlers separately from `UnifiedRpc`;
both native calls and shared desktop calls enter the same audit kernel exactly
once. Shared HTTP commands retain their registry entries when an injected host
port is absent and return `unsupported`. Executable resolution, icon files,
service-install prompt formatting and accent queries use consumer-owned ports in
`nyanpasu-rpc::ports`; the shell supplies the AppImage process value explicitly.

### Declare effect and permission

Every `rpc` declaration states what the command does and which permission a caller must hold
to call it. A permission is a resource and an access level, written `proxy:write`; `write`
includes `read`, and every resolved caller holds `meta:read`. The declaration is the single
source: the generator turns it into the `effect`, `permission` and `sensitive` fields of the
committed resource table and the capability inventory, and the Specta query/mutation groups
that become the frontend bindings are checked against it.

- The resources are `nyanpasu_config::application::Resource`: `meta` (only
  `rpc_describe` and `get_usage_notice_required`),
  `proxy`, `profile`, `settings`, `system`, `logs`, `traffic` and `remote` (never HTTP), one per
  top-level command module. A declaration's resource is the module it stands in.
- `query` marks a command that only reads and changes nothing; it requires its resource's
  `read`. Everything else is a mutation and requires `write`. The exceptions are written as
  `access = read|write`, reviewed and budgeted: latency measurements are queries that require `proxy:write`, and the log session and
  connection-detail subscriptions are mutations that require `read`, because they only allocate a
  resource the caller owns. Operations that read but advance a cursor, allocate a session or
  otherwise change application state are mutations.
- `sensitive` marks a resource whose responses may carry credentials, subscription URLs,
  configuration text, paths or diagnostics (the Clash secret, profile or runtime contents,
  generic storage, the clipboard, sync logs that echo request URLs). It never takes part in
  admission: a sensitive read requires its domain's `read` like any other. `rpc_describe` reports
  it, the token dialog and the anonymous settings list every HTTP command a grant reaches with its
  permission and effect and mark the sensitive ones, and `nyanpasu-cli remote token create` lists, in its human-readable output, those
  its local connection describes, which omits HTTP-only commands. The reserved data sharing layer
  will gate their responses. A shell, OS or elevation facility needs
  `system:write`.
- A secret-free companion query reduces fields, it does not redact them. Destructure the
  source type exhaustively (no `..`) so a new field is a compile error, replace a reduced field
  with an explicit flag (`pac_configured`) or omit it, and never return a placeholder, a
  syntax-filtered URL or a reconstructed value that a form could write back. A URL is not safe
  because it has no userinfo or query: its path or host can carry the credential. Callers that
  need the original value use the sensitive query. The failures of a query that is not marked
  sensitive are part of its contract: use a small typed error with fixed messages, carried as its
  own domain so the discriminant survives RPC (`ClashReadError`), and never forward a source
  error.
- The permission is independent of target. `system:write` never makes a command HTTP- or
  Local-reachable and never lifts a shell, OS or elevation restriction; target and
  capability admission still apply. `remote` commands are never HTTP: only Desktop and the
  same-user local socket, whose principal is the owner, may call them.
- Roles are named permission sets, `Role::permissions` in `nyanpasu-config`: `anonymous`
  (nothing beyond `meta:read`), `viewer` (`read` on `proxy`, `profile`, `settings`, `system`,
  `logs` and `traffic`), `operator` (adds `proxy`,
  `profile`, `settings` and `traffic` writes), `admin` (adds `system` and `logs` writes) and
  `owner` (adds `remote:write`). Admission never sees a role, only the expanded permissions.
  The RPC bindings export the expansions as `ROLE_PERMISSIONS`, the anonymous limit as
  `ANONYMOUS_PERMISSIONS_LIMIT`, and what a token can be granted (`Grant::ASSIGNABLE_ROLES`,
  `Grant::grantable_resources`) as `ASSIGNABLE_ROLES` and `GRANTABLE_RESOURCES`, and the commands
  HTTP offers (name, namespace, permission, effect and `sensitive`, from the resource table) as
  `HTTP_COMMANDS`; the frontend reads them from `@nyanpasu/rpc` rather than copying them.
- The resource table tests pin the sensitive set, the HTTP-reachable `system:write` set and the
  `remote` set with its Local subset, so changing any of them is a reviewed change.

### Declare capabilities and preserve transport semantics

Authentication resolution precedes command availability lookup: missing HTTP
auth context rejects with `401 unauthorized` before recognizing a method name or
checking capabilities. For a resolved caller, the registry first recognizes the
command name (`unknown_method`), then checks the requested target and every
required capability (`unsupported`), then checks the required permission
(`403 forbidden`), and only then parses arguments
and runs the handler. All duplicate handler names fail registration before
availability is considered. Rejections pass through `dispatch_audited`, and HTTP
keeps its existing 501 mapping and `update_core` rejection before updater job
admission.

Use required metadata for clipboard, dialogs/notifications, native webviews and
channels, windows, lifecycle, openers, tray/widget refresh, deep-link queues,
application-update operations, and host accent/HTTP-server facilities. Caller
ownership is `rpc(owner)`, not a native-webview requirement. Icon/file queries,
release-channel configuration, changelog HTTP reads and service-install prompt
formatting do not require presentation, installation or elevation facilities.
Direct DNS/service elevation operations require `elevation`. Runtime service
switches and compensation record optional elevation. Desktop and LuCI can
refresh the signed core catalog and run `update_core` without an elevated copy.
HTTP and local sockets cannot invoke either mutation. Only desktop can set
a core variant or open the managed core directory.
Config patch/hotkey/effect retries record their reachable optional effects, so
missing presentation or elevation does not reject unrelated edits. Existing domain
validation and injected execution policy still decide whether a particular effect
can run; these annotations do not close the embedded WebUI's indirect elevation
paths or provide per-call authority.

All dispatched application calls enter `dispatch_audited`, including direct HTTP
archive and subscription routes and dispatch-time parameter rejections. The
injected synchronous sink records an `AuditHeader` for each invocation: an
instance-owned atomic invocation ID, transport, fixed method name, safe caller
(the window label, or an instance-keyed hash of the HTTP/local owner), and optional
local request ID. Invocation IDs are independent of transport request IDs and do
not promise cross-process uniqueness. Unknown names record `unknown_method`;
owner cookies and request values never reach a record. Records include monotonic
elapsed duration and phases from actual control flow:

- `Rejected { kind, code }` is the only dispatch phase when target, capability, injected
  dependency or argument decoding fails before a prepared handler future exists.
- `Admitted` precedes polling that future. A handler error is then `Finished`
  with a failure outcome, even when its kind also occurs in admission errors.
- `Finished` includes the handler outcome and a `CompletionSummary`. Explicit
  `MutationOutcome<_>` success signatures report receipt metadata, notification
  status and degradation counts before JSON erasure, retaining them on response
  encoding failure. Aliases are not inferred; a test fixes the current reporting
  command set. Other signatures report `NotReported`, which does not mean no side
  effects, no commit or transaction cancellation.
- `Delivery { outcome }` records adapter facts separately from handler results.
  Local response/control writes report completed, failed, not attempted, or
  interrupted using the ordered writer's existing completion point. Completed
  writes do not prove client processing. HTTP records `ResponsePrepared` after
  constructing a response, including error responses; creating an archive response
  does not mean its download completed. There are no new ACK frames or per-frame
  stream records.
- `Subscription { outcome }` records establishment, explicit unsubscribe,
  disconnect cleanup or failure. Termination records follow receiver teardown;
  local unsubscribe still releases demand and discards queued frames before its
  acknowledgement. Subscription termination correlates to its establishment
  invocation; explicit unsubscribe also has its own invocation chain.

A dropped admitted future records `Finished` with `NotObserved` and `NotReported`:
the dispatch observation ended without a handler result, followed by
`ObservationEnded { reason: FutureDropped }`; owner-started work may still complete.
HTTP retains E1 semantics: handlers are polled inline, with no tracked invocation
executor. A dropped request future reports an unobserved outcome and cannot claim
business cancellation or a late result. A body dropped after response preparation
does not produce a download-completion fact. Local accepted tasks continue draining
after disconnect, and successful late log sessions are still closed.

Delivery observations belong to adapters and may cover multiple invocations;
records retain each invocation's header. Audit correlation handles own no response,
invoke handle, handler or business work, and impose no exclusive response-to-invocation
relationship. Unwinding records `Panicked` without catching or converting the
panic; abort builds cannot record on Drop. Audit durability is diagnostic tracing
only, best effort on crashes, with no durable transaction log or delivery guarantee.
The sink is synchronous and must not panic, queue business work or wait on external
services. Records exclude business values, full degradations and Debug dumps.
Native shell dispatch uses the same preparation boundary and audit kernel.

HTTP and local use INFO and Tauri
IPC uses DEBUG on `nyanpasu::rpc_audit`, regardless of outcome. Results, polling,
cancellation and panic propagation are unchanged. Streams have one invocation
record chain for establishment and termination, never per frame. Authentication
rejections, static assets and envelopes rejected by Tauri before `call_rpc` are
outside this boundary. E2b moved the kernel and its port with the registry; E3's
local socket/CLI must enter this same kernel at INFO.

- HTTP access is explicit opt-in through the namespace's `expose = [http]` (or a command's own `expose`), not inferred authorization from a compatible signature. Review the operation's effects before enabling it. Desktop OS operations, arbitrary outbound URL diagnostics, and desktop-only server controls stay desktop-only unless deliberately adapted and reviewed.
- Never inject `AppHandle` into an HTTP-enabled RPC command or add it to `RpcDependencies`; doing so grants the handler every capability reachable from the app. Route shared side effects through `NyanpasuClient` and the existing typed client or actor message that owns them. Do not add a one-off managed Tauri closure when an existing actor path already performs the operation. `EventBus` and `rpc.events` carry notifications from backend to frontend; they are not an inbound command channel.
- Shared operations receive explicit dependencies and call `NyanpasuClient`. Assemble `RpcDependencies`, routers, and server adapters in the composition root. The facade must not accept `axum::Router` or expose transport infrastructure; avoid strong reference cycles between the server/router and client.
- Use `rpc(owner)` and the injected `RpcOwner` for caller-owned resources such as log sessions. Enforce ownership on every resource operation; do not use Tauri window identity as the shared domain identity or trust a client-supplied owner.
- Use `rpc(result)` when a Result alias needs explicit fallible-return handling. Preserve structured `RpcError` metadata and domain errors across both transports; never serialize an error as a successful payload or flatten it into an unstructured string.
- Application error conversion belongs to the registry consumer: `nyanpasu_rpc::error::application_error_for` (given the visibility the redaction layer decided) walks the source chain and preserves domain payloads and core retry metadata for `Full` responses, while projecting `Public` responses to typed `PublicFailure` payloads without `IpcError::detail`, raw error text, paths, URLs, or credentials (`CoreLogCommandError` exposes the public/full union explicitly on the core log mutations; transport/parse errors use `RpcError::unknown_method_for` / `invalid_params_for`). Keep these conversions as free functions, outside the `RpcError` envelope. HTTP owner cookie parsing and status mapping are likewise free functions in the HTTP adapter; protocol values do not own transport parsing or classification.
- Keep HTTP RPC, SSE, and the development proxy behind token/session authentication (or explicitly configured `auth: optional` anonymous access on loopback), Host/Origin checks, and `/bridge/rpc` `application/json` checks. `nyanpasu_session` authenticates an established browser session (`HttpOnly; SameSite=Strict; Path=/`); `X-Nyanpasu-Client-Id` (or `?client_id=` on SSE routes) isolates per-tab/per-client `RpcOwner::http` namespaces within the resolved principal. Keep the server disabled by default and bound to loopback, except under `listen: lan` or `listen: any`, which listen on every IPv4 interface over HTTPS only. Frontend assets and the dev frontend are optional: without either, authenticated API calls work and missing static pages return 404.
- Shared frontend event subscriptions use `event-transport.ts` through `rpc.events`. Preserve shared connection disposal and state resynchronization on connection, reconnection, and event-buffer overflow. Register shared events in the transport metadata and publish them through the bus and its delivery adapters; do not create desktop-only listeners for shared state.
- The unified transport does not change actor ownership rules: in-process RPC waits for the real result without a timeout, and dropping a caller does not cancel owner-started work. Network/IPC and connection-draining deadlines stay at their respective boundaries. A transport timeout does not prove cancellation or safe retry.
- Verify changed shared commands on both transports, including error mapping, query/mutation classification, HTTP capability restrictions, and owner isolation where applicable.

## Icon byte entries

Icon reads use special byte entries rather than JSON commands. The neutral
`nyanpasu_rpc::icons` module owns `IconRequest`, the shared path/query parser,
MIME validation and reads through the existing cache and host ports. HTTP mounts
`GET /bridge/icons/{*path}` behind the listener's Host/Origin and HTTP authentication
(`Authorization: Bearer`, `nyanpasu_session`, or clamped `auth: optional` anonymous); the
resolved principal identifies the audit owner. Desktop registers
`nyanpasu-icons` and calls the neutral module directly, with accepted requests
tracked by the existing startup task tracker and refused during shutdown.
Neither entry exposes a local command or a resource registry.

Both entries allow only the explicit image MIME list (including SVG), and apply
`X-Content-Type-Options: nosniff` and
`Content-Security-Policy: sandbox; default-src 'none'` on success and error.
Validation also applies to old cache hits. These headers isolate direct image
document navigation; app-page CSP alone is insufficient for Tauri local protocols.
Desktop CORS permits packaged app origins and the configured development origin,
with `Vary: Origin`, so preset detection can read canvas pixels.

Successful remote icons use `private, max-age=3600`; mutable tray/widget icons use
`private, no-cache` with a page-owned version in their URL. Errors use `no-store`.
Only successful icon responses carry the internal cache-policy extension that
overrides the listener's `no-store`; all other routes retain that policy.
The core file cache remains seven days, with up to one extra browser TTL.
Headless hosts can read cached remote icons; absent host icon ports return 501.

Frontend callers use `rpc.icons.url(IconRequest)` through `@nyanpasu/rpc` and the
URL hooks in `@nyanpasu/query`. The transport owns encoding and platform URL
construction. Components handle image load/error events; mutable writes refresh
preview and preset-detection versions even after partial failure. The old
`get_cached_icon`, `get_tray_icon`, `get_widget_icon` commands and `IconData` are
removed; icon write and is-set operations remain commands.

Each fetch enters the audit kernel as fixed `icon_fetch`, using HTTP or
`TauriProtocol` with the host webview label. Parser failures are rejected before
admission; reads and MIME checks finish after admission. Audit records contain no
URL, image bytes or credential and make no per-byte delivery claim.

## Frontend error handling

Both HTTP and Tauri command transports reject reported RPC error envelopes with
`RpcFailure` from `@nyanpasu/rpc`. It extends `Error`, uses the envelope's message,
and retains `method` and a shallow-frozen copy of the complete `envelope`:
`kind`, `message`, `code`, `retryable`, `operation_id` and `domain_error`.
Its `cause` is the original domain payload. The error module is below the
transport; it does not depend on transport adapters or generated clients.

Use `rpcDomainError(error)` to extract the payload only from an
`application_error` RpcFailure, then narrow that unknown value to the domain type
the consumer handles. For example, `isIpcError` narrows the main application
error for localized messages. `invalid_params` and other protocol rejections
keep their envelope message and must not be coerced to a domain error. Diagnostic
copy actions explicitly serialize `{ method, envelope }`; do not rely on
`JSON.stringify(Error)` or copy only the domain detail.

Generated clients rethrow Error instances, so remote failures now reject rather
than resolve as a domain-error Result. Mutation wrappers must propagate
`RpcFailure` unchanged: a reported refusal is not an unconfirmed operation.
Success Results and MutationOutcome values remain unchanged. Network failures,
non-JSON responses and HTTP failures without an RPC envelope remain plain Errors.
Preserve log cursor/session recovery and subscription cleanup on rejection,
including releasing subscriptions whose successful replies arrive after unmount.

## Local frame and session contract

E3b implements `nyanpasu-rpc-protocol::frame` and `session` without exposing a
listener. A frame is a big-endian u32 byte length followed by UTF-8 JSON, limited
to 4 MiB excluding the prefix. The incremental codec consumes one bounded frame
at a time, supports fragmented/coalesced input, and becomes terminal on malformed,
unknown, oversized or truncated input. `frame-io` is default-off and adds Tokio
read/write helpers; pure values and session rules require no IO runtime.

The first client frame is hello with `versions`, `requiredFeatures` and
`optionalFeatures`. Version 1 is currently the only supported version; the server
selects the highest common version. Both peers must support required `rpc`.
Known optional features are `events` and `connection-details`; unknown optional
features are ignored, unknown required features reject the connection. Accept
passes through the sole ordered writer before request admission, and hello cannot
be repeated. Invalid input/state produces an outer reject when safe to write,
then closes; it never executes a command or adds a variant to `RpcError`.

Request, subscribe and unsubscribe share strictly increasing positive u64 JSON
integer IDs for the entire connection lifetime, including completed/rejected
requests. They cannot wrap; exhaustion requires a new connection. Responses
repeat the request ID and contain exactly one of `result`/`error`. Business
errors preserve existing RpcError JSON and do not close the connection. Raw calls
retain JSON; typed calls decode owned receiving values without reconstructing
operational sources or static strings. Frame failures never provide request payloads to audit.

Each events subscription names exactly one of configuration status, core status,
service status, app-update state (when available), or core-log status. The
server-generated opaque subscription ID is distinct from its request ID and is
never reused. The ordered output is subscribed acknowledgement → initial reset
→ complete events; overflow requires lag → fresh reset → complete events. Reset
contains the full current value, including the `{"status": ...}` wrapper for
core logs, not log rows. The receiver replaces that stream's current value.
Other event identities return `unknown_stream`; recovery does not add commands
or issue recovery queries. There is no cross-source total-order promise.

Connection details use separate subscribe/data frames, outside EVENT_NAMES/bus.
After acknowledgement the adapter sends the current Some frame, or waits for the
first Some; empty connections are valid. It coalesces to the latest bounded value
and permits sequence gaps without lag/reset. Unsubscribe stops production and
discards pending output before its idempotent acknowledgement; no event/data is
permitted afterwards, including for repeated/unknown unsubscribe IDs.

Establishment errors use `subscription_error` with request `id` and no ack;
post-establishment errors use `subscription` and end that stream. Codes are
`feature_not_negotiated`, `unsupported`, `unknown_stream`, `resource_limit` and
`snapshot_unavailable`. The session bounds pending operations and subscriptions.
E3d implements capability checks, snapshots/race handling, continuous overflow
failure, resource cleanup (including late completions), and audited admission.
E3e implements real client reset application through `protocol/local-client`. Frame-only tests do not claim those
dispatcher or demand-release behaviors; E3d tests those through real local connections.

`local::server::LocalServer` owns accepted connections and drains them on shutdown.
Each connection has a fresh instance/connection owner, bounded in-flight work,
output queues and one capacity budget for pending/established resources and closed
log IDs retained for overlapping opens. Admission counts queued and dispatched
operations together against `in_flight` (default 16); coalesced requests within
that budget remain valid. The reader never waits for work capacity: an operation
that finds the budget exhausted closes only that connection, while disconnects
remain visible and all admitted work, including queued requests, still drains.
Request JSON never supplies its owner. Reader/writer closure stops delivery, while
accepted command and establishment tasks finish; every returned log-session ID is
registered and closed with its original source and owner, including late results.
Cleanup settles accepted log opens and closes before sweeping deduplicated session
IDs. A successful explicit close of a tracked session wins over opens issued
before it, even when their duplicate ID arrives after the close reply or disconnect;
closed IDs retain their resource slot until pending log opens and closes settle. Cleanup
therefore never closes that session again, and duplicate successful opens cause
only one cleanup close.
Unsubscribe releases demand before its acknowledgement and discards late queued
frames for that subscription. The root observes every task result and resumes
original panic payloads; the shell must supervise the server future.

Snapshots come from the existing facade, without recovery queries. Bus receivers
are acquired before snapshot reads; publication during a read triggers a bounded
retry. Event notifications read the authoritative full value, so delayed older
publications cannot regress a reset. This permits coalescing and promises only
per-source order, with lag followed by a fresh reset. Continuous snapshot churn,
oversized payloads and failed reads end the subscription explicitly. Missing
app-update capability returns the `unsupported` subscription code and records
`unsupported` in the audit kernel.

Successful Service opens have an ID and are closed promptly. A lost upstream reply
or the existing five-second `IpcServiceLogs` timeout returns `Unavailable` without
an ID; no close ID can be invented. Without renewal, that session expires under
the service's 45-second lease measured from creation/last renewal. Physical stores
have a separate 30-second grace period; this is not a disconnect-to-reclamation
deadline. The runtime service protocol is unchanged.

## Phase E ownership and planned transports

E1a-b moved `RpcOwner`, `RpcError`, `RpcValue`, the request envelope and the eleven shared `EventName` identities into `nyanpasu-rpc-protocol`. Desktop event wrappers remain in the shell and are checked against the protocol names. HTTP cookie parsing, status mapping and application error downcasts remain consumer-side free functions. This move preserves existing owner labels, HTTP errors and bindings.

E1a-c separates neutral declarations from native wrappers and generates independent target/capability metadata and the neutral catalog. E1a-d annotates production declarations and enforces required-capability admission while retaining known commands as `unsupported`; `unknown_method` remains reserved for unknown names. Desktop/HTTP exposure and all three bindings are unchanged. Optional effect metadata does not deny unrelated configuration edits and does not replace elevation policy. The remaining changes are planned in [tasks §5](../spec/2026-11-03-core-package-split/tasks.md#5-phase-e-的-pr-划分).

E2b moved shared commands, registry, error conversion, HTTP infrastructure, event bus and `dispatch_audited`/`RpcAuditSink` and the Tauri-free production `TracingRpcAuditSink` into `nyanpasu-rpc`; the desktop injects that sink, with the same implementation available to the planned headless shell. Native IPC/window/Channel binding and Tauri asset resolution stay in the shell. A schema-only Specta collector accepts neutral commands without generating Tauri handlers; `build_transport_builder` registers only `call_rpc`. Retained host HTTP facilities use explicitly injected ports, including the original Tauri executable resolver and pure icon/file queries. E2a compares the full HTTP exposure set before and after extraction. `nyanpasu-rpc-protocol::types` owns the receiving error/mutation graph, owned error envelope and connection details needed by the thirteen local operations and their five full-value snapshots; application downcasts stay in the registry. Ordinary values have one canonical foundation definition in config, contracts or runtime-values. Separate receiving shapes exist only where skipped operational sources or borrowed sending values prevent faithful deserialization. Other commands retain their existing domain types. The thirteen local operations bind their public contracts to both the client and shared handlers.

E2c makes observations publish first to `nyanpasu-rpc::events::EventBus` through the seven-source `forward` module and bus adapters for state invalidations and app-update snapshots. Its injected Tauri delivery sink runs synchronously, preserving single-window/type/all-window targets, missing-window errors and payloads; it cannot lag behind an asynchronous native queue. SSE/local receivers are bounded and retain lag/resync. The `listen_any` input bridge is removed; native delivery must never re-enter publication. Acquire forwarder subscriptions synchronously after client construction but before reconciliation, stream activation and listener admission, with initial snapshots where needed. Preserve source order without promising a causal total order across independent producers. Full connection details remain demand-driven, outside the shared broadcast. Shell-originated shared events publish explicitly into the bus.

E3a delivers API-only HTTP startup with optional frontend assets, preserving per-start credentials, owner cookies, loopback binding, default-disabled state and Host/Origin middleware. The frontend fallback is mounted only when supplied; authenticated missing static pages return 404. E3b delivers the pure local frame/session contract described below; E3c delivers optional endpoint listeners; E3d delivers connection dispatch and resource cleanup; E3e delivers the client and opt-in desktop composition. Unix sockets and Windows named pipes both require actual platform tests and secure endpoint ownership. One default endpoint per user and app data directory belongs to whichever shell binds first; a second live binder fails with a typed error. CLI uses this default or `--endpoint`. Unix only reclaims a valid user-owned socket in its private directory when connect is refused; all other existing endpoints are refused. Windows uses first-instance pipe exclusivity and needs no stale cleanup. The server generates transport-tagged connection owners; request JSON cannot supply one. Disconnect releases connection resources and subscriptions, including late App/Service log-session completions, without cancelling owner-started work. Successful completion tasks register returned IDs even after closure and promptly close them. A Service open whose upstream reply is lost or exceeds IpcServiceLogs’ five-second timeout has no ID to close; that unconfirmed session relies on the existing 45-second service lease (without renewal, measured from creation/last renewal). This is the explicit V-61 limitation, not a service-protocol change.

Local dispatch and subscription admission enter the existing audit kernel at INFO, with no payloads or per-frame records; Tauri stays DEBUG and HTTP INFO. Every transport preserves fatal panic propagation, with no panic/JoinError conversion into `RpcError`. A dedicated transport task owns the client connection; dropping a call future does not interrupt a partial exchange or desynchronize the stream. Timeout/transport error closes the connection and reports an unknown outcome for potentially submitted calls; mutations are never retried automatically. The initial local allowlist and default-off desktop listener are specified by E3e, independently of HTTP exposure.

E2a moved the four shared HTTP response definitions with their commands before E2b extraction, and puts the shared `TrayIcon` value in protocol; shell asset operations become free functions. E1b completes the remaining downward projections and receiving closure. Runtime-values is an unconditional E2b policy member.

E3 local subscriptions retain only full-value configuration, core and service status, app-update state when available, and core-log status, plus the separate connection-detail demand stream. Each retained event replaces the complete value it describes; subscription starts with a snapshot and local lag triggers a fresh reset. Tasks E3b lists the source evidence and payloads. State invalidations, storage changes/resync, deep links and window messages return the existing unknown-stream outcome and allocate no subscription. The Clash WS stream is the one packet stream the CLI follows: its subscription starts with a full `Reset` snapshot, forwards the published packets and resynchronizes from a fresh `Reset` after lag. Their recovery requires a separately reviewed card; the deferred item records round-3 invalidation, storage mapping and watermark acceptance criteria. Connection-detail frames, negotiation, current-after-ack delivery, coalescing and demand release remain unchanged. Real local-connection reset tests cover the five full-value identities and the Clash WS stream, with no recovery queries. Tauri/SSE payloads and admission-only auditing are unchanged.

All E cards follow D2 → D3 → D4 → A2b, then E1a → E2 → E3 → E1b → E4. E4 installs a neutral process panic policy before any tasks start; HTTP/local/background-owner subprocess tests must demonstrate non-zero fatal exit with original panic evidence and no synthesized RPC error. E4's separately composed server supplies `RefuseElevation` to service, DNS and binary-install adapters and tests config-driven service changes, runtime retry, compensation and copy fallback. Embedded desktop WebUI policy is unchanged; per-call authority remains outside O-5's scope. E5/OpenWrt and ticket-based LAN login remain paused. Existing frontend transport code, command/event wire shapes and all three generated bindings remain unchanged by E1a–E4.

## Connection-detail streams

`subscribe_clash_connection_details` and `unsubscribe_clash_connection_details`
are desktop-only UnifiedRpc mutations, generated in `rpc-bindings.ts`. Subscription
control must go through `rpc`/`call_rpc`, even though frames use a native Tauri
Channel. The macro parses the serialized Channel descriptor and constructs the
Channel on the invoking webview; unsubscribe verifies the same webview owns the
subscription. Page reload, window destruction, explicit unsubscribe, and application
shutdown release its receiver. A late subscribe result must still be unsubscribed
when its frontend consumer has already unmounted.

Browsers retain `/bridge/connection-details` as a dedicated SSE delivery adapter;
closing the SSE body releases demand. Neither desktop subscription command is
HTTP-enabled. Keep full detail frames out of the shared state event broadcast so
inactive pages do not deserialize them. Native Channel delivery and HTTP SSE are
transport adapters, not exceptions permitting standalone application commands.

`build_transport_builder` registers only `unified_rpc::native::call_rpc`, the framework's
Tauri entrypoint. Put application metadata in `build_specta_builder` and regenerate
all three binding files (`frontend/rpc/src/tauri-bindings.ts`,
`frontend/rpc/src/rpc-bindings.ts`, and `frontend/query/src/query-bindings.ts`)
with `specta_export::tests::export_typescript_bindings`. Do not
add a direct application command to the transport builder. The macro source tests
check that every IPC application command has a working UnifiedRpc desktop handler.

E2b preserves the C2f kernel and production sink without changing audit or wire
behavior. Shared commands and archive collection live in `nyanpasu-rpc/commands`,
application error conversion in `error.rs`, audit instances/owners/sinks/transports,
records/outcomes and the record guard in `audit.rs`, host facilities in `ports.rs`,
and HTTP routes/actor/assets ports in `http/`. Dispatch and `dispatch_audited`
stay in `registry.rs`, which imports audit
and host ports without depending on commands. Audit imports no registry, commands
or transport modules; host ports import no commands or registry. The Tauri shell
explicitly enables `http` and injects synchronous native delivery
into the bus. It explicitly publishes deep links and window messages; resolved
window-type instances keep their individual payloads and targeted delivery. E3a allows HTTP enable without frontend assets or a dev frontend, through the same authenticated API server.
No forwarding modules remain at the old shell paths.

## Local endpoint infrastructure

E3c adds `nyanpasu-rpc/local-server`, off by default, with `protocol/frame-io`
and the endpoint crate. The endpoint mechanism lives in
`nyanpasu-single-instance::endpoint`, a leaf crate with no workspace dependency,
so shells can also claim endpoints before composing the application.
`Endpoint::discover` with `nyanpasu_rpc::local::ENDPOINT_NAMESPACE` is the shared
mapping for desktop, server and CLI: canonicalize the existing app data directory,
then derive a stable 128-bit SHA-256 identity from that path and the current UID/SID.
No shell name or PID enters the identity. The namespace names the pipe prefix and
the Unix socket directory, so other endpoint families never meet this one. An
explicit location uses the same validation as the default. Discovery performs
synchronous filesystem inspection; async hosts call it on a blocking thread.
Binding already uses a blocking task.

| Platform           | Location and ownership                                                                                                                                               | Acceptance tests                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unix (Linux/macOS) | Socket in canonical `/tmp/nyanpasu-rpc-<uid>` (0700), socket 0600; override requires an absolute path in a current-user private directory without symlink components | Consecutive accepts, first/racing binder, refused-only stale reclamation, inaccessible/foreign/mode/link refusal and replacement-safe cleanup; run on Linux/macOS CI |
| Windows            | `\\.\pipe\nyanpasu-rpc-<sid>-<identity>`; override retains this user namespace, protected current-user-only DACL on every instance, first-instance exclusivity       | Real named-pipe reconnects, actual pipe DACL, first/racing binder and pipe-name competition                                                                          |

Unix claims retain a nonblocking OS lock on a validated 0600 sidecar file for the
listener's lifetime. The lock file remains after shutdown so binders always lock
the same inode. Only a valid current-user socket with an explicitly refused
connection can be reclaimed, under that lock and after identity revalidation.
Every Unix ancestor must be a real directory owned by root or the current user,
without group/other write permission unless sticky; the endpoint directory itself
must be owned by the current user with mode 0700. This applies to defaults and
overrides. Cleanup checks directory, claim and socket identity and preserves
replacements detected by those checks. The claim serializes binders and the
validated directory chain prevents other users from replacing entries; the same
user and root are trusted between the final identity check and unlink.
Windows has no stale cleanup; accepted instances can retain the name after the
listener closes. The byte-stream library can defer a Windows stream's close while
flushing unread output; connection lifecycle code must account for that ownership.
Endpoint construction alone does not enable desktop service or dispatch.
The parent-child `nyanpasu-local-channel` API and wire protocol are unchanged.
Musl explicitly enables `nyanpasu-rpc/local-server` on the existing RPC library target
and runs the endpoint crate's own tests.

## Desktop local client and listener

E3e delivers `nyanpasu-rpc-protocol/local-client`, default-off and dependent only
on frame IO and Tokio OS/client facilities. It has no RPC adapter, core, server,
GUI or implementation-crate dependency. The desktop explicitly compiles
`nyanpasu-rpc/local-server`. The listener follows the persisted
`remote_access.local_socket.enabled` switch, off by default and independent of the
HTTP switch. `LocalSocketClient` (an actor in `nyanpasu-rpc::local::control`,
reached through the core `LocalSocketControl` port) binds and drains it, and
`RemoteAccessClient` runs `set_remote_access` through the same serial owner as the
HTTP listener: the settings commit first, and a listener that cannot follow is a
`local_socket_unavailable` degradation, never a rollback. Disabling stops admission,
flushes replies of in-flight calls up to a bounded drain and releases the endpoint.
An optional `NYANPASU_LOCAL_RPC_ENDPOINT` overrides the discovered endpoint under the
same security rules. While the switch is off, no endpoint is discovered or bound.
The listener uses the desktop's existing client,
capabilities and elevation policy; it makes no global refusal-of-elevation claim.
The separately composed E4 server remains responsible for its refusal policy.
E4a delivers its library composition: one client and registry, neutral event/audit
sinks, no presentation capabilities, and `RefuseElevation` on service, DNS and
binary installation. E4b activates the resident executable's listeners and
observations over that single application. Embedded desktop HTTP and local RPC continue to
use the desktop composition's policy.
Root shutdown stops admission and joins accepted work and resource cleanup.

### Standalone server usage and shutdown

Run `nyanpasu-server --config-dir <directory> --data-dir <directory>` with explicit
application roots. It serves the E3 local endpoint for the canonical data directory;
`--endpoint <path>` uses the same validation and first-binder rules. Add `--http`
to bind an OS-assigned loopback port, and optionally `--assets <directory>` to serve
frontend files. HTTP is disabled by default and requires no assets. Readiness prints
the endpoint and, when enabled, the credential-bearing HTTP bootstrap URL to the
launching user's stdout. Treat that URL as a credential; it is not an audit field.
The existing cookies and Host/Origin validation apply unchanged. There are no LAN
tickets or new RPC commands.

The executable installs its neutral panic hook before creating Tokio or starting
owners. A running-task panic reports its original payload/location, returns from
the hook to unwind, and notifies the fatal supervisor. The process stops serving,
drains resources and exits unsuccessfully; startup without an active supervisor
exits immediately. This includes library-spawned HTTP request tasks. Owned join
handles preserve panic propagation; they do not manufacture an RPC error.

Forwarders subscribe before reconciliation and observation/Clash stream activation.
Readiness is published after both requested listeners bind. Ctrl-C (and SIGTERM on
Unix), startup failure and listener failure release transports before application
shutdown. The HTTP network drain bound never aborts business owners; the shell
waits for admitted work and owner cleanup without a domain deadline. E4c's CLI and
E4d's consecutive-process session acceptance remain separate work.

The local command allowlist is exactly:

- profiles: `get_profiles`, `get_profiles_listing`, `create_profile`, `delete_profile`,
  `activate_profile`, `update_profile`, `import_profile`, `read_profile_file`
- status: `get_configuration_status`, `get_configuration_status_summary`,
  `get_core_status`, `get_core_status_summary`
- settings and core: `get_app_settings`, `get_first_run_status`, `get_clash_settings`, `set_proxy_mode`,
  `patch_app_config`, `patch_system_settings`, `patch_clash_system_config`,
  `change_clash_core`, `restart_sidecar`, `get_sys_proxy`
- remote access: `get_http_server_status`, `get_local_socket_status`, `set_remote_access`,
  `list_remote_access_tokens`, `create_remote_access_token`, `revoke_remote_access_token`,
  `list_remote_browser_sessions`, `revoke_remote_browser_session`
- proxies and connections: `get_proxies`, `select_proxy`, `clash_api_get_proxy_delay`,
  `clash_api_get_group_delay`, `clash_api_delete_connections`, `clash_api_get_version`,
  `query_traffic_active_connection_ids`, `get_traffic_summary`
- logs and storage: `query_core_logs`, `list_log_files`, `open_log_session`,
  `query_logs`, `close_log_session`, `get_storage_item`, `set_storage_item`,
  `remove_storage_item`
- `rpc_describe`, `get_usage_notice_required`

These declarations reuse shared handlers and retain the existing HTTP exposure, except
that the `remote` commands are never HTTP. The local principal is the same OS user
that owns the application and is the `owner`, `remote:write` included; this is what lets
`nyanpasu-cli remote` administer the HTTP server, the socket, tokens and sessions, while
tokens and browser sessions can never hold it. Mutations retain their optional
runtime/service/elevation effects. Known commands outside this list return `unsupported`;
expanding it requires a separate behavior card. `patch_app_config` is Local, with the same
`ApplicationPreferencesPatch` contract as on the other transports, so the CLI's `config patch`
works over the socket. Disabling the socket through the socket itself stops admission at once
and finishes the drain in the background, so the reply to that call is still delivered.
Event/details subscriptions use control frames, not native Channel commands.

`LocalClient::connect(path, timeout)` negotiates an explicit Unix socket or Windows
pipe. One task owns its byte stream, incremental decoder and bounded request queue;
exchanges serialize, and dropping a call future cannot interrupt partial IO.
Unsent queued requests can be discarded. `call_with_timeout` bounds the exchange
once dequeued; it does not impose a domain deadline or cancel owner-started work.
Timeout, partial IO, malformed replies and disconnect permanently invalidate the
connection. Every failure after writing may have started reports outcome unknown;
connect/negotiation and unsent submission failures remain distinct. No automatic
retry or replay occurs. A fresh connection has fresh correlation state.

### Typed local operation contracts

The `operations` module binds `NAME`, `Request`, `Response`, `ReceivedResponse` and
`DomainError` across the fourteen reviewed Local operations (the thirteen original
typed contracts plus `RpcDescribe` at `rpc_describe`); they use canonical foundation
values and `types` receiving values where sending mutations/errors cannot be
deserialized faithfully. These contracts do not grant target admission or duplicate
capability metadata. Commands outside the local allowlist have no protocol
operation contract.

Prefer the operation API for reviewed local commands:

```rust
use nyanpasu_rpc_protocol::{client::LocalClient, operations::GetCoreStatus};

let status = client.call_operation::<GetCoreStatus>(()).await?;
```

`call_operation_with_timeout::<O>(request, timeout)` delegates to the same
connection owner and exchange deadline as raw calls. `call_typed::<T>(method,
params)` and its timeout variant remain available for generic Serde consumers;
`call` and `call_with_timeout` retain the raw `Reply` API. No typed API retries,
reconnects or replays a mutation.

The non-generic `TypedCallError` distinguishes unsent request encoding failures,
local transport failures, reply decoding failures and reported remote errors.
`Remote` retains all six envelope fields and the original domain JSON, including
nested causes. `operation_domain_error::<O>(&error)` decodes only a reported
`application_error` payload; protocol errors and local failures return `None`.
An absent domain payload also stays `None`; an incompatible payload returns a
Serde error. `GetConfigurationStatus` uses the empty `NoDomainError` enum.
Malformed success values or error envelopes close the connection and report an
unknown outcome. This does not prove a mutation failed or make retry safe.

To bind a local command after its exposure has been separately reviewed:

1. Define its public request and operation in protocol. Outer argument keys use
   camelCase (`fileData`), nested DTOs retain their own Serde names, and injected
   `RpcState` and caller/owner values are not fields. Preserve optional and
   unknown-field handling.
2. Add `operation = nyanpasu_rpc_protocol::operations::YourOperation` to the
   existing `#[nyanpasu_rpc::rpc(...)]` declaration. Keep target, capability,
   `owner` and Result-alias hints. The existing generator decodes the contract's
   `Request`, destructures its fields into handler parameters, assigns success to
   `Response`, and checks `NAME` against the function name in a constant. It emits
   one neutral `CommandEntry`; native wrappers retain their shell supplementary
   table. Unbound commands use the same generator with private `Args` and their
   declared success type.
3. Keep unit requests compatible with both `null` and `{}`; nonempty objects and
   other JSON inputs are rejected. Add request/receiving fixtures, compile-fail
   binding checks and a typed real-server round trip. Regenerate the resource table when
   metadata changes, and regenerate all three frontend bindings. A contract-only
   refactor must leave those files byte-identical.

Contract fixtures follow D2: retain the current and previous contract releases,
without an old implementation shim. The retained previous baseline is
`backend/nyanpasu-rpc-protocol/tests/fixtures/contracts/2026-11-12.json`
(13 operations, preserved byte-for-byte without modification) and the current
release fixture is
`backend/nyanpasu-rpc-protocol/tests/fixtures/contracts/2026-11-14.json`
(adding `rpc_describe` as the 14th reviewed local operation while keeping all 13
previous operations intact). `current_contract_accepts_the_supported_previous_fixtures`
decodes every supported operation's requests, successes and failures using
current receiving types and checks request encoding across both fixture sets.
The operation unit tests and RPC failure-encoding test also compare current
sending values with `2026-11-14.json`. Later contract releases will add a new
fixture set and drop the oldest baseline beyond the current/previous pair. A
fixture proves JSON compatibility, while macro compile tests prove
Request/Response/name binding and real local round trips prove dispatch and
owner behavior.

`command_scope_is_identical_across_rpc_transports` exercises preparation for
every command in the resource table with multiple targets, including dedicated-field patches
on Desktop/HTTP and Local requests on all three transports. Existing server
composition tests
`server_refuses_elevation_on_config_retry_compensation_and_copy_paths_*`
cover config changes, runtime retry, compensation and binary-copy fallback
without starting an elevated command. The desktop adapter test
`desktop_conditional_elevation_uses_existing_consent_policy` intercepts execution
after interactive consent on conditional copy fallback; ordinary copies need no
elevated command. These tests use injected adapters and never perform real
elevation. The acceptance record and remaining R2 `rename` work are tracked in
the [contract design](../audit/2026-11-07-rpc-contract-design.md#612-r10整体验收).

The client applies initial/reset/event values by whole replacement for the five
full-value identities. Lag clears trust in the old value until fresh reset;
lag alone never means recovery. Its bounded latest-value receiver can coalesce
complete values. Connection details decode separately, including independent
subscription errors and permitted sequence gaps. Snapshot failure, size limits
and continuous overflow remain explicit terminal subscription errors. Recovery
never calls an RPC query, and independent sources promise no causal total order.
Musl enables both protocol/local-client and RPC/local-server on the existing
library targets; no static prefixes or package collections are added.
