use std::{collections::BTreeSet, sync::Arc};

use camino::Utf8PathBuf;
use nyanpasu_config::{
    application::NavigationSection,
    state::{
        AppUpdateCheckState, PersistentState, PersistentStatePatch,
        window::{WindowLabel, WindowState},
    },
};
use nyanpasu_contracts::bundle_metadata::BundleMetadata;
use nyanpasu_state_engine::{PersistentStateManagerSetup, StateSnapshot};
use ractor::{Actor, ActorRef, RpcReplyPort, rpc::CallResult};
use snafu::ResultExt as _;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::state::{
    config_error::{ConfigError, SessionStateStoppedSnafu},
    session_state::{
        SessionStateActor, SessionStateActorArgs, SessionStateActorMessage, SessionStateSnapshot,
    },
};

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to load session state"))]
    LoadState {
        source: nyanpasu_migration::session_state::Error,
    },
    #[snafu(display("failed to spawn actor"))]
    SpawnActor { source: ractor::SpawnErr },
}

#[derive(Clone)]
pub struct SessionStateClient {
    inner: Arc<SessionStateClientInner>,
}

struct SessionStateClientInner {
    actor_ref: ActorRef<SessionStateActorMessage>,
    /// Committed state, read straight from the snapshot store so a reader
    /// never queues behind a mutation the actor is still holding open.
    snapshot: StateSnapshot<PersistentState>,
}

#[allow(dead_code)]
impl SessionStateClient {
    /// The actor admits every request, the shutdown's final geometry save
    /// included: `shutdown` only drains it, so whatever was queued before the
    /// cancel is written before it stops.
    pub(crate) async fn new(
        config_path: Utf8PathBuf,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, Error> {
        let path = config_path.clone();
        let state = nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                nyanpasu_migration::session_state::read(path.as_std_path())
            })
            .await,
        )
        .context(LoadStateSnafu)?
        .unwrap_or_default();
        let setup = PersistentStateManagerSetup::<PersistentState>::builder()
            .config_path(config_path.clone())
            .assemble();
        let manager = setup.from_state(state);

        let snapshot = manager.snapshot_handle();
        let actor_ref = Actor::spawn(None, SessionStateActor, SessionStateActorArgs { manager })
            .await
            .context(SpawnActorSnafu)?
            .0;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, actor_ref.get_cell());

        Ok(Self {
            inner: Arc::new(SessionStateClientInner {
                actor_ref,
                snapshot,
            }),
        })
    }

    /// The last committed session state. Reads bypass the mailbox, so an
    /// in-flight source write cannot delay them.
    pub fn snapshot(&self) -> SessionStateSnapshot {
        SessionStateSnapshot::from_versioned(&self.inner.snapshot.load())
    }

    pub fn window_geometry(&self, label: &str) -> Option<WindowState> {
        self.snapshot()
            .state
            .window_state
            .get(&WindowLabel(label.into()))
            .cloned()
    }

    /// The geometry the main window reopens with.
    pub fn main_window_geometry(&self, metadata: &BundleMetadata) -> Option<WindowState> {
        main_window_geometry(&self.snapshot().state, metadata)
    }

    pub async fn save_window(
        &self,
        label: &str,
        geometry: nyanpasu_config::state::window::WindowState,
    ) -> Result<SessionStateSnapshot, ConfigError> {
        self.call(|reply| SessionStateActorMessage::SaveWindow {
            label: WindowLabel(label.into()),
            geometry,
            reply: Some(reply),
        })
        .await
    }

    /// Queues a save of a window's geometry without waiting for it:
    /// the actor writes it after what is already queued.
    pub fn queue_window_save(
        &self,
        label: &str,
        geometry: nyanpasu_config::state::window::WindowState,
    ) -> Result<(), ConfigError> {
        match self
            .inner
            .actor_ref
            .cast(SessionStateActorMessage::SaveWindow {
                label: WindowLabel(label.into()),
                geometry,
                reply: None,
            }) {
            Ok(()) => Ok(()),
            Err(_) => SessionStateStoppedSnafu.fail(),
        }
    }

    /// The pages last recorded as being in a window of their own.
    pub fn detached_sections(&self) -> BTreeSet<NavigationSection> {
        self.snapshot().state.detached_sections
    }

    /// Queues a record of whether `section` is in a window of its own.
    pub fn queue_section_detached(
        &self,
        section: NavigationSection,
        detached: bool,
    ) -> Result<(), ConfigError> {
        match self
            .inner
            .actor_ref
            .cast(SessionStateActorMessage::SetSectionDetached { section, detached })
        {
            Ok(()) => Ok(()),
            Err(_) => SessionStateStoppedSnafu.fail(),
        }
    }

    pub async fn patch(
        &self,
        patch: PersistentStatePatch,
    ) -> Result<SessionStateSnapshot, ConfigError> {
        self.call(|reply| SessionStateActorMessage::Patch { patch, reply })
            .await
    }

    pub async fn replace(
        &self,
        state: PersistentState,
    ) -> Result<SessionStateSnapshot, ConfigError> {
        self.call(|reply| SessionStateActorMessage::Replace { state, reply })
            .await
    }

    async fn call<F>(&self, make: F) -> Result<SessionStateSnapshot, ConfigError>
    where
        F: FnOnce(
            RpcReplyPort<Result<SessionStateSnapshot, ConfigError>>,
        ) -> SessionStateActorMessage,
    {
        match self.inner.actor_ref.call(make, None).await {
            Ok(CallResult::Success(result)) => result,
            Ok(CallResult::SenderError) | Err(_) => SessionStateStoppedSnafu.fail(),
            Ok(CallResult::Timeout) => {
                unreachable!("session state calls are made without a timeout")
            }
        }
    }
}

#[async_trait::async_trait]
impl super::app_update::CheckStore for SessionStateClient {
    fn load(&self) -> AppUpdateCheckState {
        self.inner.snapshot.load().state.app_update.clone()
    }

    async fn save(&self, check: AppUpdateCheckState) -> anyhow::Result<()> {
        self.patch(PersistentStatePatch {
            app_update: Some(check),
            ..PersistentStatePatch::default()
        })
        .await?;
        Ok(())
    }
}

/// The entry `save_main_window` writes: the one under the main window label.
fn main_window_geometry(state: &PersistentState, metadata: &BundleMetadata) -> Option<WindowState> {
    state
        .window_state
        .get(&WindowLabel(metadata.main_window_label.into()))
        .cloned()
}

impl Drop for SessionStateClientInner {
    fn drop(&mut self) {
        self.actor_ref.stop(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA;
    use std::collections::BTreeMap;
    use struct_patch::Patch;
    use tempfile::{TempDir, tempdir};

    fn temp_config_path(dir: &TempDir) -> Utf8PathBuf {
        Utf8PathBuf::from_path_buf(dir.path().join("session-state.yaml"))
            .expect("temp path should be UTF-8")
    }

    async fn test_client() -> (SessionStateClient, TempDir) {
        let dir = tempdir().expect("tempdir should be created");
        let client = SessionStateClient::new(
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("session state client should be created");
        (client, dir)
    }

    #[tokio::test]
    async fn app_update_history_round_trips_without_replacing_window_geometry() {
        use crate::client::app_update::CheckStore as _;

        let dir = tempdir().unwrap();
        let path = temp_config_path(&dir);
        std::fs::write(&path, "window_state: {}\n").unwrap();
        let client =
            SessionStateClient::new(path.clone(), CancellationToken::new(), &TaskTracker::new())
                .await
                .unwrap();
        assert_eq!(client.load(), AppUpdateCheckState::default());
        client.save_window("main", geometry(42)).await.unwrap();
        let check = AppUpdateCheckState {
            checked_channel: Some(nyanpasu_config::application::ReleaseChannel::Beta),
            last_successful_check_at: Some("2026-12-20T00:00:00Z".into()),
            offer_hint: Some(nyanpasu_config::state::AppUpdateOfferHint {
                sources: vec![nyanpasu_config::application::UpdateSource::Github],
                version: "2.1.0-beta.1".into(),
                published_at: None,
            }),
        };
        client.save(check.clone()).await.unwrap();
        let saved = nyanpasu_migration::session_state::read(path.as_std_path())
            .unwrap()
            .unwrap();
        assert_eq!(saved.app_update, check);
        assert_eq!(
            main_window_geometry(&saved, &TEST_BUNDLE_METADATA),
            Some(geometry(42))
        );
    }

    #[tokio::test]
    async fn get_patch_and_replace_session_state() {
        let (client, _dir) = test_client().await;

        let initial = client.snapshot();
        assert!(initial.state.window_state.is_empty());

        let label = WindowLabel("main".into());
        let window = WindowState {
            width: 800,
            height: 600,
            x: 10,
            y: 20,
            maximized: false,
            fullscreen: false,
        };

        let mut patch = PersistentState::new_empty_patch();
        patch.window_state = Some(BTreeMap::from([(label.clone(), window.clone())]));
        let patched = client.patch(patch).await.expect("patch should succeed");
        assert_eq!(patched.state.window_state.get(&label), Some(&window));

        let replaced = client
            .replace(PersistentState::default())
            .await
            .expect("replace should succeed");
        assert!(replaced.state.window_state.is_empty());
    }

    fn geometry(x: i32) -> WindowState {
        WindowState {
            width: 1024,
            height: 768,
            x,
            y: 20,
            maximized: false,
            fullscreen: false,
        }
    }

    #[test]
    fn main_window_geometry_reads_only_the_main_label() {
        let state = PersistentState {
            window_state: BTreeMap::from([
                (WindowLabel("editor-css".into()), geometry(1)),
                (WindowLabel("main".into()), geometry(2)),
            ]),
            ..PersistentState::default()
        };
        assert_eq!(
            main_window_geometry(&state, &TEST_BUNDLE_METADATA),
            Some(geometry(2))
        );

        let metadata = BundleMetadata {
            main_window_label: "editor-css",
            ..TEST_BUNDLE_METADATA
        };
        assert_eq!(main_window_geometry(&state, &metadata), Some(geometry(1)));

        let without_main = PersistentState {
            window_state: BTreeMap::from([(WindowLabel("editor-css".into()), geometry(1))]),
            ..PersistentState::default()
        };
        assert_eq!(
            main_window_geometry(&without_main, &TEST_BUNDLE_METADATA),
            None
        );
    }

    #[tokio::test]
    async fn a_saved_main_window_geometry_is_what_the_window_restores() {
        let (client, _dir) = test_client().await;
        assert_eq!(client.main_window_geometry(&TEST_BUNDLE_METADATA), None);

        client
            .save_window("main", geometry(42))
            .await
            .expect("saving the main window geometry should succeed");

        assert_eq!(
            client.main_window_geometry(&TEST_BUNDLE_METADATA),
            Some(geometry(42))
        );
    }

    #[tokio::test]
    async fn window_kinds_keep_separate_geometry_and_maximized_restore_bounds() {
        let (client, dir) = test_client().await;
        client.save_window("main", geometry(10)).await.unwrap();
        client.save_window("editor", geometry(20)).await.unwrap();
        let mut maximized = WindowState::default();
        maximized.maximized = true;
        client.save_window("editor", maximized).await.unwrap();

        assert_eq!(client.window_geometry("main"), Some(geometry(10)));
        let mut expected = geometry(20);
        expected.maximized = true;
        assert_eq!(client.window_geometry("editor"), Some(expected));
        let saved = nyanpasu_migration::session_state::read(temp_config_path(&dir).as_std_path())
            .unwrap()
            .unwrap();
        assert_eq!(
            saved.window_state.get(&WindowLabel("main".into())),
            Some(&geometry(10))
        );
        assert_eq!(
            saved.window_state.get(&WindowLabel("editor".into())),
            client.window_geometry("editor").as_ref()
        );
    }

    #[tokio::test]
    async fn detached_pages_are_recorded_apart_from_each_other_and_from_geometry() {
        let (client, dir) = test_client().await;
        client.save_window("main", geometry(1)).await.unwrap();

        for (section, detached) in [
            (NavigationSection::Settings, true),
            (NavigationSection::Logs, true),
            (NavigationSection::Settings, false),
        ] {
            client.queue_section_detached(section, detached).unwrap();
        }
        // The mailbox is FIFO, so the queued records are written by now.
        client
            .patch(PersistentState::new_empty_patch())
            .await
            .unwrap();

        let expected = BTreeSet::from([NavigationSection::Logs]);
        assert_eq!(client.detached_sections(), expected);
        let saved = nyanpasu_migration::session_state::read(temp_config_path(&dir).as_std_path())
            .unwrap()
            .unwrap();
        assert_eq!(saved.detached_sections, expected);
        assert_eq!(client.window_geometry("main"), Some(geometry(1)));
    }

    #[tokio::test]
    async fn a_queued_geometry_save_is_written_before_the_next_request() {
        let (client, _dir) = test_client().await;

        client.queue_window_save("main", geometry(7)).unwrap();
        // The mailbox is FIFO: a request sent afterwards is answered only once
        // the queued save has been written.
        client
            .patch(PersistentState::new_empty_patch())
            .await
            .unwrap();

        assert_eq!(
            client.main_window_geometry(&TEST_BUNDLE_METADATA),
            Some(geometry(7))
        );
    }
}
