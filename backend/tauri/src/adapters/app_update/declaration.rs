//! Authenticate the exact release declaration using the application's updater key.

use anyhow::{Context as _, Result, ensure};
use base64::prelude::{BASE64_STANDARD, Engine as _};
use minisign_verify::{PublicKey, Signature};
use nyanpasu_config::application::ReleaseChannel;
use nyanpasu_contracts::core_compat::{BinarySha256, CorePolicy};
use nyanpasu_core::client::app_update::UpdateDeclaration;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope<'a> {
    payload: &'a str,
    signature: &'a str,
}

#[derive(Deserialize)]
struct Binding {
    app: String,
    channel: ReleaseChannel,
    target: String,
    package_sha256: BinarySha256,
    #[serde(flatten)]
    policy: CorePolicy,
}

fn decode(encoded: &str) -> Result<String> {
    Ok(String::from_utf8(BASE64_STANDARD.decode(encoded)?)?)
}

pub(super) fn verify(
    value: &Value,
    key: &str,
    app: &str,
    channel: ReleaseChannel,
    target: &str,
) -> Result<UpdateDeclaration> {
    let envelope = Envelope::deserialize(value)?;
    ensure!(
        envelope.payload.len() <= 64 * 1024 && envelope.signature.len() <= 4096,
        "oversized core compatibility declaration"
    );
    let payload = envelope.payload.as_bytes();
    PublicKey::decode(&decode(key)?)?.verify(
        payload,
        &Signature::decode(&decode(envelope.signature)?)?,
        true,
    )?;
    bind(payload, app, channel, target)
}

fn bind(
    payload: &[u8],
    app: &str,
    channel: ReleaseChannel,
    target: &str,
) -> Result<UpdateDeclaration> {
    let binding: Binding =
        serde_json::from_slice(payload).context("invalid core compatibility declaration")?;
    ensure!(
        binding.app == app && binding.channel == channel && binding.target == target,
        "wrong application release for core compatibility declaration"
    );
    Ok(UpdateDeclaration {
        policy: binding.policy,
        package_sha256: binding.package_sha256,
        declaration_sha256: BinarySha256::read(payload)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ReleaseChannel::{Beta, Stable};
    use serde_json::json;
    const APP: &str = "2.1.0+abc";
    const TARGET: &str = "windows-x86_64";

    #[test]
    fn signed_payload_binds_release_and_package() {
        // Tauri CLI signer with a disposable test key. Only public data is retained.
        let fixture: Value = serde_json::from_str(include_str!("test-policy.json")).unwrap();
        let key = fixture["pubkey"].as_str().unwrap();
        let data = &fixture["core_compat"];
        let declaration = verify(data, key, APP, Stable, TARGET).unwrap();
        declaration.verify_package(b"installer").unwrap();
        assert!(declaration.verify_package(b"other").is_err());
        assert!(verify(data, key, "2.1.0+def", Stable, TARGET).is_err());
        assert!(verify(data, key, APP, Beta, TARGET).is_err());
        assert!(verify(data, key, APP, Stable, "windows-x86_64-fixed-webview").is_err());
        assert!(verify(&Value::Null, key, APP, Stable, TARGET).is_err());
        let mut forged = data.clone();
        forged["payload"] = json!(format!("{} ", data["payload"].as_str().unwrap()));
        assert!(verify(&forged, key, APP, Stable, TARGET).is_err());
        let mut payload: Value = serde_json::from_str(data["payload"].as_str().unwrap()).unwrap();
        let read = |value: &Value| bind(&serde_json::to_vec(value).unwrap(), APP, Stable, TARGET);
        let before = read(&payload).unwrap();
        payload["slots"]["mihomo"]["min"] = json!("1.0.0");
        assert_ne!(
            before.declaration_sha256,
            read(&payload).unwrap().declaration_sha256
        );
        payload["schema"] = json!(2);
        assert!(read(&payload).is_err());
        payload["schema"] = json!(1);
        payload["slots"].as_object_mut().unwrap().remove("mihomo");
        assert!(read(&payload).is_err());
    }
}
