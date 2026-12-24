//! Independent public retention. Desktop capacity eviction never calls this projection.

use std::{collections::HashMap, mem};

use nyanpasu_runtime_values::{
    activity::{
        ActivitySummary, ActivitySummaryChange as Change, ActivitySummaryDelta, Epoch, HistoryId,
        Notice, NoticeKey, OccurrenceId, Revision, SummaryArea, SummaryId, SummaryRow,
    },
    configuration::EffectKind,
};

use super::model::CAPACITY;

fn project(value: &Notice, id: SummaryId, revision: Revision) -> Option<SummaryRow> {
    let Notice {
        id: _,
        key,
        source: _,
        revision: _,
        state,
        severity,
        message: _,
        count,
        first_at: _,
        updated_at,
        task_id: _,
        persistent: _,
        busy,
        silent: _,
        actions: _,
        detail: _,
        version: _,
    } = value;
    let area = match key {
        NoticeKey::CoreRuntime => SummaryArea::Runtime,
        NoticeKey::CoreHealth => SummaryArea::Health,
        NoticeKey::ServiceConnection | NoticeKey::ServiceHost => SummaryArea::Service,
        NoticeKey::ProxyGuardWrite => SummaryArea::Guard,
        NoticeKey::Effect { effect } => match effect {
            EffectKind::SystemProxy => SummaryArea::Proxy,
            EffectKind::TransparentProxy => SummaryArea::Tun,
            EffectKind::ProxyGuard => SummaryArea::Guard,
            EffectKind::Locale
            | EffectKind::Logger
            | EffectKind::CoreLogLevel
            | EffectKind::CoreLogStorage
            | EffectKind::AutoLaunch
            | EffectKind::Hotkeys
            | EffectKind::Widget
            | EffectKind::WidgetTheme
            | EffectKind::WidgetLogo
            | EffectKind::Tray => return None,
        },
        NoticeKey::ProfileRefresh { profile: _ }
        | NoticeKey::RefreshDay { day: _ }
        | NoticeKey::SyncConfig
        | NoticeKey::AppUpdate
        | NoticeKey::CoreDownload { core: _ }
        | NoticeKey::NetworkSwitch { occurrence: _ } => return None,
    };
    Some(SummaryRow {
        id,
        revision,
        area,
        state: *state,
        severity: *severity,
        count: *count,
        updated_at: *updated_at,
        busy: *busy,
    })
}

pub(super) struct Projection {
    pub snapshot: ActivitySummary,
    active: HashMap<OccurrenceId, SummaryId>,
    history: HashMap<HistoryId, SummaryId>,
    undo: Vec<(HistoryId, SummaryRow)>,
    changes: Vec<Change>,
}

impl Projection {
    pub fn new(epoch: Epoch) -> Self {
        Self {
            snapshot: ActivitySummary {
                epoch,
                revision: Revision(0),
                notices: vec![],
                history: vec![],
            },
            active: HashMap::new(),
            history: HashMap::new(),
            undo: vec![],
            changes: vec![],
        }
    }

    fn next(&self) -> Revision {
        Revision(self.snapshot.revision.0 + 1)
    }

    pub fn put(&mut self, notice: &Notice) {
        let id = self
            .active
            .get(&notice.id)
            .cloned()
            .unwrap_or_else(|| SummaryId(nanoid::nanoid!()));
        let Some(value) = project(notice, id, self.next()) else {
            return;
        };
        if let Some(row) = self
            .snapshot
            .notices
            .iter_mut()
            .find(|row| row.id == value.id)
        {
            *row = value.clone();
        } else {
            self.active.insert(notice.id.clone(), value.id.clone());
            self.snapshot.notices.push(value.clone());
        }
        self.changes.push(Change::PutNotice { value });
    }

    pub fn archive(&mut self, key: &HistoryId, notice: &Notice) {
        let Some(value) = project(notice, SummaryId(nanoid::nanoid!()), self.next()) else {
            return;
        };
        if let Some(id) = self.active.remove(&notice.id) {
            self.snapshot.notices.retain(|row| row.id != id);
            self.changes.push(Change::RemoveNotice { id });
        }
        self.insert(key.clone(), value);
        self.trim();
    }

    fn insert(&mut self, key: HistoryId, value: SummaryRow) {
        self.history.insert(key, value.id.clone());
        self.snapshot.history.push(value.clone());
        self.changes.push(Change::PutHistory { value });
    }

    fn trim(&mut self) {
        while self.snapshot.history.len() > CAPACITY {
            let id = self.snapshot.history.remove(0).id;
            self.history.retain(|_, v| *v != id);
            self.changes.push(Change::RemoveHistory { id });
        }
    }

    pub fn clear(&mut self, keys: &[HistoryId]) {
        self.undo.clear();
        for key in keys {
            if let Some(id) = self.history.remove(key)
                && let Some(index) = self.snapshot.history.iter().position(|row| row.id == id)
            {
                self.undo
                    .push((key.clone(), self.snapshot.history.remove(index)));
                self.changes.push(Change::RemoveHistory { id });
            }
        }
    }

    pub fn expire(&mut self) {
        self.undo.clear()
    }

    pub fn restore(&mut self) {
        for (key, row) in mem::take(&mut self.undo) {
            self.insert(key, row);
        }
        self.snapshot.history.sort_by_key(|r| r.revision);
        self.trim();
    }

    pub fn commit(&mut self) -> Option<ActivitySummaryDelta> {
        if self.changes.is_empty() {
            return None;
        }
        let base_revision = self.snapshot.revision;
        self.snapshot.revision = self.next();
        Some(ActivitySummaryDelta {
            epoch: self.snapshot.epoch.clone(),
            base_revision,
            revision: self.snapshot.revision,
            changes: mem::take(&mut self.changes),
        })
    }
}
