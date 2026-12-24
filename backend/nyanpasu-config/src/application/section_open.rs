//! How a navigation bar item opens its page: in the main window or in a window
//! of its own.

use serde::{Deserialize, Serialize};
use specta::Type;
use struct_patch::Patch;

/// A page of the navigation bar, which can live in a window of its own.
///
/// The serialized name is also the page's path segment and its window's label
/// suffix.
#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Hash,
    Deserialize,
    Serialize,
    Type,
    strum::VariantArray,
    strum::IntoStaticStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum NavigationSection {
    Dashboard,
    Proxies,
    Profiles,
    Connections,
    Topology,
    Rules,
    Logs,
    Settings,
    Providers,
}

impl NavigationSection {
    pub fn as_str(self) -> &'static str {
        self.into()
    }
}

/// How a page opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SectionOpenMode {
    /// In the main window.
    Main,
    /// In a window of its own, once its item is clicked.
    Window,
    /// In the main window, unless it was in its own window when the app last
    /// quit: that window then comes back with the main one.
    Last,
}

/// What every page follows unless it sets its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Default, Type)]
#[serde(rename_all = "snake_case")]
pub enum SectionOpenBehavior {
    #[default]
    Main,
    Last,
}

/// One page's choice: follow the global behavior or set its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Default, Type)]
#[serde(rename_all = "snake_case")]
pub enum SectionOpenOverride {
    #[default]
    Inherit,
    Main,
    Window,
    Last,
}

impl SectionOpenOverride {
    pub fn resolve(self, global: SectionOpenBehavior) -> SectionOpenMode {
        match self {
            Self::Inherit => match global {
                SectionOpenBehavior::Main => SectionOpenMode::Main,
                SectionOpenBehavior::Last => SectionOpenMode::Last,
            },
            Self::Main => SectionOpenMode::Main,
            Self::Window => SectionOpenMode::Window,
            Self::Last => SectionOpenMode::Last,
        }
    }
}

/// How each page of the navigation bar opens: a global behavior that every page
/// follows unless it sets its own.
///
/// A patch names only the fields it changes, like [`super::WindowCloseSettings`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type, Patch)]
#[patch(attribute(serde_with::skip_serializing_none))]
#[patch(attribute(derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, Type)))]
#[patch(attribute(serde(default)))]
#[serde(default)]
pub struct SectionOpenSettings {
    pub global: SectionOpenBehavior,
    pub dashboard: SectionOpenOverride,
    pub proxies: SectionOpenOverride,
    pub profiles: SectionOpenOverride,
    pub connections: SectionOpenOverride,
    pub topology: SectionOpenOverride,
    pub rules: SectionOpenOverride,
    pub logs: SectionOpenOverride,
    pub settings: SectionOpenOverride,
    pub providers: SectionOpenOverride,
}

impl SectionOpenSettings {
    /// How `section` opens under these settings.
    pub fn mode(&self, section: NavigationSection) -> SectionOpenMode {
        let choice = match section {
            NavigationSection::Dashboard => self.dashboard,
            NavigationSection::Proxies => self.proxies,
            NavigationSection::Profiles => self.profiles,
            NavigationSection::Connections => self.connections,
            NavigationSection::Topology => self.topology,
            NavigationSection::Rules => self.rules,
            NavigationSection::Logs => self.logs,
            NavigationSection::Settings => self.settings,
            NavigationSection::Providers => self.providers,
        };
        choice.resolve(self.global)
    }
}

#[cfg(test)]
mod tests {
    use strum::VariantArray as _;

    use super::*;

    #[test]
    fn every_page_opens_in_the_main_window_by_default() {
        let settings = SectionOpenSettings::default();
        for section in NavigationSection::VARIANTS {
            assert_eq!(settings.mode(*section), SectionOpenMode::Main);
        }
    }

    #[test]
    fn a_page_follows_the_global_behavior_until_it_sets_its_own() {
        let settings = SectionOpenSettings {
            global: SectionOpenBehavior::Last,
            settings: SectionOpenOverride::Window,
            logs: SectionOpenOverride::Main,
            ..SectionOpenSettings::default()
        };
        assert_eq!(
            settings.mode(NavigationSection::Rules),
            SectionOpenMode::Last
        );
        assert_eq!(
            settings.mode(NavigationSection::Settings),
            SectionOpenMode::Window
        );
        assert_eq!(
            settings.mode(NavigationSection::Logs),
            SectionOpenMode::Main
        );
    }

    #[test]
    fn every_page_reads_its_own_field() {
        for section in NavigationSection::VARIANTS {
            let settings: SectionOpenSettings =
                yaml_serde::from_str(&format!("{}: window\n", section.as_str())).unwrap();
            for other in NavigationSection::VARIANTS {
                let expected = if other == section {
                    SectionOpenMode::Window
                } else {
                    SectionOpenMode::Main
                };
                assert_eq!(settings.mode(*other), expected);
            }
        }
    }

    #[test]
    fn a_patch_changes_only_the_fields_it_names() {
        let mut settings = SectionOpenSettings {
            global: SectionOpenBehavior::Last,
            ..SectionOpenSettings::default()
        };
        let mut patch = SectionOpenSettings::new_empty_patch();
        patch.settings = Some(SectionOpenOverride::Window);

        settings.apply(patch);

        assert_eq!(
            settings,
            SectionOpenSettings {
                global: SectionOpenBehavior::Last,
                settings: SectionOpenOverride::Window,
                ..SectionOpenSettings::default()
            }
        );
    }
}
