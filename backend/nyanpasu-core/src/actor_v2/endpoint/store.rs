//! IPC admission of a new archive and proof of the current program on every execution.
use super::{ServiceEndpoint, map_client_error};
use nyanpasu_contracts::core_compat::{BinarySha256, CoreProvenance};
use nyanpasu_core_manager::{CoreError, CoreErrorKind, CoreSpec};
use nyanpasu_core_metadata::Sha256Hex;
use nyanpasu_ipc::api::core::ingest::{FinishReq, IngestHeader, IngestSource, Ticket};
use nyanpasu_updater::PreparedCoreBinary;
use nyanpasu_utils::core::CoreType;

fn rejected(message: &str) -> CoreError {
    CoreError::new(CoreErrorKind::IngestRejected, message, false)
}

pub(super) fn unavailable() -> CoreError {
    CoreError::new(
        CoreErrorKind::CoreNotIngested,
        "core must be enrolled with a compatible service",
        false,
    )
}

// Only a refusal about the existing copy can be repaired by sending a new one.
// A busy, incompatible or unreachable service must retain its actual diagnosis.
fn needs_ingest(error: &CoreError) -> bool {
    matches!(
        error.kind,
        Some(
            CoreErrorKind::CoreNotIngested
                | CoreErrorKind::BinaryHashMismatch
                | CoreErrorKind::UnknownBuild
                | CoreErrorKind::TooOld
                | CoreErrorKind::TooNew
        )
    )
}

#[test]
fn only_copy_failures_allow_a_new_candidate() {
    for (kind, repair) in [
        (CoreErrorKind::CoreNotIngested, true),
        (CoreErrorKind::BinaryHashMismatch, true),
        (CoreErrorKind::TooOld, true),
        (CoreErrorKind::Busy, false),
        (CoreErrorKind::UnsupportedSlot, false),
        (CoreErrorKind::BackendUnavailable, false),
    ] {
        assert_eq!(
            needs_ingest(&CoreError::new(kind, "service readback", false)),
            repair
        );
    }
}

impl ServiceEndpoint {
    pub(super) async fn require_store(&self) -> Result<(), CoreError> {
        let server = self.client.status().await.map_err(map_client_error)?;
        if !crate::service::compat::supports_store(&server) {
            return Err(unavailable());
        }
        Ok(())
    }

    pub(super) async fn current_digest(
        &self,
        core: &CoreType,
        spec: &CoreSpec,
    ) -> Result<Sha256Hex, CoreError> {
        self.check_digest(core, spec, false).await
    }

    pub(super) async fn check_digest(
        &self,
        core: &CoreType,
        spec: &CoreSpec,
        candidate: bool,
    ) -> Result<Sha256Hex, CoreError> {
        self.require_store().await?;
        let spec = spec.clone();
        let digest = tokio::task::spawn_blocking(move || {
            let _guard = spec
                .execution_guard
                .as_ref()
                .ok_or_else(unavailable)?
                .acquire(&spec.binary_path)
                .map_err(|_| unavailable())?;
            let file = std::fs::File::open(&spec.binary_path).map_err(|_| unavailable())?;
            BinarySha256::read(file).map_err(|_| unavailable())
        })
        .await
        .map_err(nyanpasu_owner_support::blocking::resume_panic)
        .map_err(|_| unavailable())??;
        if candidate {
            return digest.to_string().parse().map_err(|_| unavailable());
        }
        self.match_current(core, digest).await
    }

    pub(super) async fn match_current(
        &self,
        core: &CoreType,
        digest: BinarySha256,
    ) -> Result<Sha256Hex, CoreError> {
        let record = self
            .client
            .current_core(core)
            .await
            .map_err(map_client_error)?
            .ok_or_else(unavailable)?;
        if &record.core_type != core || BinarySha256::from(record.binary_sha256.0) != digest {
            return Err(CoreError::new(
                CoreErrorKind::BinaryHashMismatch,
                "the service has a different core executable",
                false,
            ));
        }
        Ok(record.binary_sha256)
    }

    pub(super) async fn check_stored(
        &self,
        submission: super::CheckSubmission,
    ) -> Result<(), CoreError> {
        use super::ControlEndpoint as _;
        use std::borrow::Cow;
        let core = submission.core_type;
        let local = self
            .check_digest(&core, &submission.core_spec, true)
            .await?;
        let mut ticket = None;
        if submission.transaction.is_none() {
            match self.match_current(&core, local.0.into()).await {
                Ok(_) => {}
                Err(error)
                    if matches!(
                        error.kind,
                        Some(CoreErrorKind::CoreNotIngested | CoreErrorKind::BinaryHashMismatch)
                    ) =>
                {
                    let Some(identity) = submission.bundle else {
                        return Err(error);
                    };
                    let expected: CoreType = (&identity.slot()).into();
                    if expected != core || identity.binary_sha256() != BinarySha256::from(local.0) {
                        return Err(unavailable());
                    }
                    ticket = Some(self.ingest_bundle(&identity).await?);
                }
                Err(error) => return Err(error),
            }
        }
        let result = async {
            let dir =
                tempfile::tempdir().map_err(|_| rejected("cannot stage service preflight"))?;
            let path = dir.path().join("check.yaml");
            tokio::fs::write(&path, submission.config_bytes)
                .await
                .map_err(|_| rejected("cannot write service preflight"))?;
            self.client
                .check_config(&nyanpasu_ipc::api::core::check::CoreCheckReq {
                    binary_sha256: local,
                    transaction: submission
                        .transaction
                        .or_else(|| ticket.as_ref().map(|candidate| candidate.transaction)),
                    core_type: Cow::Owned(core),
                    config_file: Cow::Owned(path),
                })
                .await
                .map_err(map_client_error)
        }
        .await;
        if let Some(mut request) = ticket {
            request.commit = result.is_ok();
            self.finish_core(&request).await?;
        }
        result
    }

    async fn ingest_bundle(
        &self,
        identity: &nyanpasu_contracts::core_compat::CoreIdentity,
    ) -> Result<FinishReq, CoreError> {
        self.require_store().await?;
        let header = IngestHeader {
            format: 1,
            core_type: (&identity.slot()).into(),
            source: IngestSource::InstallDirectory,
            payload_len: 0,
            manifest_len: 0,
            signature_len: 0,
        };
        let ticket = self
            .client
            .ingest_core(&header, &[], &[], tokio::io::empty())
            .await
            .map_err(map_client_error)?;
        self.validate_ticket(ticket, &header, identity.binary_sha256())
            .await
    }

    pub(super) async fn stage_archive(
        &self,
        artifact: &PreparedCoreBinary,
    ) -> Result<Option<FinishReq>, CoreError> {
        self.require_store().await?;
        let core_type: CoreType = (&artifact.target).into();
        let digest = artifact.record.identity.binary_sha256();
        match self.match_current(&core_type, digest).await {
            Ok(_) => return Ok(None),
            Err(error) if needs_ingest(&error) => {}
            Err(error) => return Err(error),
        }
        if !matches!(
            artifact.record.provenance,
            CoreProvenance::Manifest { anchored: true, .. }
        ) {
            return Err(rejected(
                "only authoritative archives can be enrolled automatically",
            ));
        }
        let pair = artifact
            .evidence
            .as_ref()
            .ok_or_else(|| rejected("missing signed archive evidence"))?;
        let file = tokio::fs::File::open(artifact.staging.path().join("archive"))
            .await
            .map_err(|_| rejected("missing staged archive"))?;
        let payload_len = file
            .metadata()
            .await
            .map_err(|_| rejected("cannot read staged archive metadata"))?
            .len();
        let header = IngestHeader {
            format: 1,
            core_type,
            source: IngestSource::SignedManifest,
            payload_len,
            manifest_len: u32::try_from(pair.manifest.len())
                .map_err(|_| rejected("oversized manifest"))?,
            signature_len: u32::try_from(pair.signature.len())
                .map_err(|_| rejected("oversized signature"))?,
        };
        if !header.valid() {
            return Err(rejected("invalid archive or manifest length"));
        }
        let ticket = self
            .client
            .ingest_core(
                &header,
                pair.manifest.as_bytes(),
                pair.signature.as_bytes(),
                file,
            )
            .await
            .map_err(map_client_error)?;
        self.validate_ticket(ticket, &header, digest)
            .await
            .map(Some)
    }

    async fn validate_ticket(
        &self,
        ticket: Ticket,
        header: &IngestHeader,
        digest: BinarySha256,
    ) -> Result<FinishReq, CoreError> {
        let mut finish = finish_request(&ticket);
        if ticket.record.core_type != header.core_type
            || BinarySha256::from(ticket.record.binary_sha256.0) != digest
            || ticket.record.anchor != header.source
        {
            if let Err(error) = self.client.finish_core(&finish).await {
                tracing::warn!(%error,"could not discard rejected service candidate")
            }
            return Err(rejected("service candidate identity mismatch"));
        }
        finish.commit = true;
        Ok(finish)
    }
}

fn finish_request(ticket: &Ticket) -> FinishReq {
    FinishReq {
        core_type: ticket.record.core_type.clone(),
        binary_sha256: ticket.record.binary_sha256,
        transaction: ticket.transaction,
        commit: false,
    }
}
