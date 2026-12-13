# Guard override hints

Follow-up to #6609, option 2 of the discussion there: show the user when a
value Nyanpasu forces differs from the one the profile set.

## 0. Summary

- During a build, Nyanpasu compares each boolean guard field it forces with
  the value the profiles produced. The fields that differ are kept on the
  runtime snapshot as `{ key, profile, forced }`.
- A new query, `get_runtime_overridden_fields` (`profile:read`), returns them
  for the promoted runtime.
- In Settings, the "Follow profile / Always on / Always off" selector shows a
  line under its title, such as "Profile: on", when the field is forced and
  the profile asks for the other value.
- Defaults, `allow-lan` ownership, the inspector and DNS are unchanged.

## 1. Why

A forced value only exists in the config Nyanpasu generates. The profile
author sees a correct profile, and the user sees a setting they never changed.
#6609 made `ipv6` manageable, but a user who keeps the default
`Managed(false)` has no way to learn that their subscription asked for IPv6.
The selector already offers the fix ("Follow profile"); the hint tells the
user when it matters.

## 2. Current state

- `ClashGuardOverrides` (`nyanpasu-config/src/clash/config/overrides/mod.rs`)
  derives `OwnedFields`. Plain fields become `Ownership::Forced`, and a
  `ManageableField` becomes `Forced` when managed, `Inherited` otherwise.
- The executor (`runtime/executor/mod.rs`) runs field filter → keep unmanaged
  → managed settings → defaults. `apply_settings` writes the forced values
  and records a JSON Patch `replace`, which does not keep the old value.
- `plan::managed_settings_logs` already reads the config before the settings
  land, to warn about the profile's `dns`.
- The settings page reads the stored overrides (`get_clash_settings`); no
  query exposes what the profiles produced.

## 3. Design

### 3.1 Comparison (nyanpasu-config)

`plan::overridden_guard_fields(guard, profile_config)` walks
`guard.overrides.ownership_entries()` and returns an entry for every
top-level key where:

- the ownership is `Forced(ConfigValue::Bool(forced))`, and
- the profile config has that key as `ConfigValue::Bool(profile)`, and
- `profile != forced`.

`profile_config` is the config before the field filter. The filter may drop a
key the profile set, and the hint is about what the profile wrote, not about
what survived filtering.

Only booleans are compared. `secret` is a string and always differs, so the
restriction also keeps it out. Ports, `external-controller` and
`routing-mark` come from `guard_ownership` outside the typed overrides and are
host bindings, so they are not compared either. A key the profile left out is
not an override: the forced value fills a gap rather than replacing a choice.

```rust
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct OverriddenField {
    /// The runtime config key, such as `ipv6`.
    pub key: String,
    /// What the profiles produced.
    pub profile: bool,
    /// What Nyanpasu wrote instead.
    pub forced: bool,
}
```

`RuntimeArtifact` gains `overridden_fields: Vec<OverriddenField>`. A halted
build produces no artifact, so it has none.

### 3.2 Snapshot and query (nyanpasu-core, nyanpasu-rpc)

`RuntimeSnapshotData` and `RuntimeSnapshot` carry `overridden_fields`, filled
in `runtime_snapshot_data_from_artifact` next to `exists_keys`.

```rust
#[nyanpasu_rpc::rpc(query)]
pub async fn get_runtime_overridden_fields(..) -> Result<Vec<OverriddenField>>
```

It lives next to `get_runtime_exists` in `commands/profile/runtime.rs`,
returns the entries of the last promoted runtime (an empty list without
one), and is not sensitive: the
values are booleans of non-secret fields. The resource table, permission
baseline, mapping report, capability inventory and the three frontend
bindings are regenerated.

### 3.3 Settings (frontend)

`ManagedGuardFieldSelector` reads the query and renders an `ItemDescription`
under the title, "Profile: on" or "Profile: off", for the entry of its field.

The entries describe the last successfully promoted runtime. A failed build
or publication keeps that runtime, and the settings change is published
before the rebuild, so an entry can describe a setting the user has since
changed. The selector therefore shows the entry only while the stored field
is still `managed` with the entry's `forced` value: picking "Follow profile"
or the profile's value hides the line at once.

The query needs `profile:read` while the selector needs `settings:read`, so
the query runs only for a caller holding `profile:read`; the selector itself
stays available. It is refetched on the `clash_config` state change, sent
after every apply, together with `get_clash_settings`.

## 4. Out of scope

- The inspector. Its managed settings diff already shows both lines; marking
  them is a separate change.
- `allow-lan`, `log-level` and `mode`: they have no "Follow profile" option,
  so a hint would point at nothing the user can do. The backend still reports
  `allow-lan` when it differs; the settings page does not show it.
- `tun.auto-route`: it has no settings control.
- Changing defaults (see #6609).

## 5. Tests

- `nyanpasu-config`: forced value that differs is reported; equal value,
  missing key, non-boolean profile value and an unmanaged field are not; a
  key the field filter drops is still reported.
- Frontend: the selector shows the hint for a reported field, nothing
  without an entry, and nothing for an entry the stored setting no longer
  forces.
