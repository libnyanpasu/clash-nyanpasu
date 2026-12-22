# Testing and review

## Design tests around boundaries

- Prefer testing pure services directly with plain values.
- For infrastructure dependencies, define narrow traits and inject them.
- Traits that are intended to be mocked should be compatible with `mockall` / `automock` where practical.
- Keep mock-only APIs behind `#[cfg(test)]` or test-support modules.
- Do not use global test fixtures for application services. Construct a test `NyanpasuClient` or test-specific service graph.
- Actor tests should spawn the actor with fake adapters and send typed messages through its typed client.
- Avoid sleeping in actor tests. Prefer explicit acknowledgements, request/reply messages, or test hooks.

Example mockable trait:

```rust
#[cfg_attr(test, mockall::automock)]
pub trait UiEventSink: Send + Sync + 'static {
    fn emit_state_changed(&self, event: StateChanged) -> anyhow::Result<()>;
}
```

Another acceptable trait shape:

```rust
#[cfg_attr(test, mockall::automock)]
pub trait ConfigStore: Send + Sync + 'static {
    fn load(&self) -> anyhow::Result<Vec<u8>>;
    fn save(&self, bytes: &[u8]) -> anyhow::Result<()>;
}
```

## Run the relevant checks

Use the named `pnpm run` tasks from the root `package.json` for repository
tooling:

| Check                       | Command                                 |
| --------------------------- | --------------------------------------- |
| Frontend tests              | `pnpm test:frontend`                    |
| Backend tests               | `pnpm test:backend`                     |
| Repository script tests     | `pnpm run test:scripts`                 |
| Architecture ledger tests   | `pnpm run ops test architecture-ledger` |
| Architecture migration gate | `pnpm run lint:architecture-ledger`     |
| Frontend types              | `pnpm typecheck`                        |
| Project lint                | `pnpm lint`                             |

Choose tests that exercise the changed behavior and complete required checks. Rust
checks need the build prerequisites described in [workflow](workflow.md). See the
[frontend test guide](../frontend-testing.md) for Vitest setup and test placement,
and [Windows bundle testing](../testing/windows-bundle.md) for packaged validation.
Tests must use temporary or injected paths rather than real user configuration.

## Validate localized native text

Changes to native-window fonts, locale handling or renderers must exercise mixed
environments: the OS region, OS UI language and selected application language are
independent inputs. In particular, check Japanese regional defaults with Chinese
report text and a selected application language different from the OS UI language.

String validity and snapshot dimensions do not detect missing glyphs. Keep the
crash reporter's sparse-font pixel regression and extend its fixtures for new
missing characters or scripts. New locales belong in the rendering matrix;
inspect light/dark previews for labels, progress, failure states and non-Latin
paths. Renderer/font-library upgrades must rerun these checks on each supported
desktop OS and review the versioned font API and fallback behavior.

## Profile memory and startup

`pnpm build:profiling` builds the frontend and the application with the `profiling`
Cargo profile: release code generation plus line tables, so heap profilers resolve
allocation stacks to source lines. It skips bundling; run the application from
`backend/target/profiling/` directly (`Clash Nyanpasu.exe` on Windows, next to its
PDB and the sidecars). The
[memory profiling spec](../spec/2026-10-06-memory-profiling/design.md) describes the
measurement conditions and the analysis tools for each platform.

Two features compile profilers into the application; add them to the build with
`pnpm build:profiling --features <feature>`. Each writes its file to the
application's logs directory, which log rotation does not clean up, and finishes it
only when the application quits normally, for example from the tray menu.

- `trace-chrome` records the application's own spans and info-level events from the
  moment logging starts to `trace-<time>.json`; open it in
  [Perfetto](https://ui.perfetto.dev). The startup stages are `prepare_app`, `setup`
  (with `spawn_core_actors`, `spawn_effect_owners`, `build_client`, and
  `setup_widget`), and `resolve_setup` (with `startup_reconcile` and
  `create_window`). The time spent before logging starts is logged as
  `pre_logging_ms`.
- `dhat-heap` makes dhat the global allocator and writes `dhat-heap-<time>.json`
  when you quit: the allocations live at that moment and at the heap's peak, with
  their call stacks; open it in the
  [DHAT viewer](https://nnethercote.github.io/dh_view/dh_view.html). It sees only
  allocations made through the Rust allocator, and it slows each one down, most of
  all on Windows, where writing the file also takes minutes, during which the
  application does not respond. Memory that WebView2, system libraries, or injected
  DLLs allocate needs the operating system's tools.

## Review before submitting

- Each changed line supports the request; assumptions and success criteria are clear.
- Services have an explicit role and injected dependencies, without new mutable global state.
- Actors keep ownership private, use their mailbox for serialization, and avoid RPC cycles.
- Tauri and infrastructure remain behind adapters; `NyanpasuClient` stays a facade.
- No new Tauri dependency enters `NyanpasuClient`, typed clients, actors, or pure services
  ([core and frontend separation](architecture.md#core-and-frontend-separation)).
- Compatibility layers explain their blocker and removal condition.
- Shared RPC changes preserve capability restrictions, owner isolation, errors, and events on both transports.
- Tests use pure values, injection, or boundary fakes and verify meaningful behavior.
- Relevant checks pass, generated bindings are current, and remaining limitations are documented.
- Language style follows the [Rust](rust.md) or [TypeScript and React](typescript.md) guide. Review React slots, shared constants, logical grouping, and project UI reuse as well as lint results.
- User-facing changes were evaluated against [Documentation site synchronization](workflow.md#documentation-site-synchronization), and affected pages in `libnyanpasu.github.io` were updated in both `en` and `zh-cn` (or confirmed unaffected).
- The commit is atomic and only related files are staged.

## RPC extraction test ownership

E2b runs neutral registry/audit/HTTP tests in `nyanpasu-rpc` with Tokio and injected
profile/runtime fixtures. Shell tests enable `nyanpasu-rpc/test-support` through a
dev-dependency; the shell's `test-support` feature forwards it for downstream tests.
The shared audit fixture retains the production `TracingRpcAuditSink`.

A test that declares its own command with `#[nyanpasu_rpc::rpc]` or submits a `CommandEntry`
by hand adds the command's row to `nyanpasu-rpc/src/registry/test_resources.rs`: the registry
refuses a linked handler without a resource table row, and the generator reads only the
production declaration roots. The rows are compiled under `test` and the dependency-free
`test-resources` feature, which `test-support` implies and the server's `panic-injection`
binary enables.

| Existing audit test                                         | Owner after E2b                 |
| ----------------------------------------------------------- | ------------------------------- |
| `tauri_dispatch_records_one_audit_event`                    | Tauri                           |
| `native_tauri_dispatch_records_one_audit_event`             | Tauri                           |
| `duplicate_commands_fail_even_when_a_capability_is_missing` | Tauri, checking both registries |
| `http_dispatch_records_one_audit_event`                     | RPC                             |
| `direct_http_routes_use_the_same_audit_seam`                | RPC                             |
| `audit_never_records_payloads_or_error_details`             | RPC, production sink            |
| `audited_failure_preserves_the_original_rpc_error`          | RPC                             |
| `audit_level_follows_transport_not_outcome`                 | RPC, production sink            |
| `dropping_audited_call_preserves_cancellation`              | RPC                             |
| `audited_command_panic_keeps_its_payload`                   | RPC                             |

The remaining admission/owner/HTTP tests move to RPC; browser and native Channel
checks stay in Tauri. Compare the combined test-name inventories using only the
`unified_rpc` → `registry` and `server::debug_http` → `http` prefix changes.
E3a replaces `http::tests::unavailable_frontend_keeps_server_disabled` with
`http::tests::api_starts_without_frontend_assets`. The musl runner explicitly enables `nyanpasu-rpc/http` and requires
`lib:nyanpasu_rpc`; it must not rely on desktop feature unification.
