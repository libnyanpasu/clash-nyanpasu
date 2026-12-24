//! What a menu shows. The values are plain and serializable, so a process
//! without a user interface can build the menu another one shows.

use serde::{Deserialize, Serialize};
use strum::EnumIter;

use super::cascade::{RowRole, Spot};

/// Names an entry in [`MenuEvent::Activated`](super::MenuEvent::Activated).
/// The menu only hands it back.
pub type EntryId = String;

/// One level of a menu.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MenuPage {
    /// The width of its panel in logical pixels.
    pub width: u16,
    /// Rows that stay in place at the top.
    pub fixed: Vec<MenuItem>,
    /// Rows below them that scroll when the screen has no room for all. They
    /// are all [`MenuItem::Action`], [`MenuItem::Toggle`],
    /// [`MenuItem::Choice`] or [`MenuItem::Submenu`].
    pub scroll: Vec<MenuItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum MenuItem {
    Separator,
    /// A line of text, wrapped to at most two lines.
    Note(String),
    /// Why the last command failed.
    Error(String),
    /// Switches side by side.
    Tiles(Vec<Tile>),
    /// A choice between a few options side by side.
    Segments(Vec<Segment>),
    Action {
        id: EntryId,
        label: String,
        icon: MenuIcon,
        /// Whether the menu stays open after the click.
        keeps_open: bool,
        enabled: bool,
    },
    /// A switch as a row. The menu stays open after the click.
    Toggle {
        id: EntryId,
        label: String,
        icon: MenuIcon,
        checked: bool,
        enabled: bool,
    },
    /// One option of a list. The menu closes after the click.
    Choice {
        id: EntryId,
        label: String,
        selected: bool,
        detail: ChoiceDetail,
    },
    Submenu {
        id: EntryId,
        label: String,
        icon: MenuIcon,
        /// What is chosen inside it.
        value: String,
        /// Marks the value as pinned.
        pinned: bool,
        page: MenuPage,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tile {
    pub id: EntryId,
    pub label: String,
    pub detail: String,
    pub icon: MenuIcon,
    pub checked: bool,
    pub enabled: bool,
    pub accent: TileAccent,
}

/// The color of a [`Tile`] that is on.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TileAccent {
    #[default]
    Primary,
    Tertiary,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Segment {
    pub id: EntryId,
    pub label: String,
    pub selected: bool,
}

/// The end of a [`MenuItem::Choice`].
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ChoiceDetail {
    #[default]
    None,
    /// Not measured yet.
    Unknown,
    Text {
        text: String,
        tone: DetailTone,
    },
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DetailTone {
    #[default]
    Muted,
    Good,
    Slow,
    Bad,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, EnumIter, Serialize, Deserialize)]
pub enum MenuIcon {
    #[default]
    None,
    Dashboard,
    SystemProxy,
    Tun,
    TransparentProxy,
    Proxies,
    Environment,
    Folder,
    Restart,
    Exit,
    DelayTest,
    Unpin,
    Settings,
    Hide,
    Shrink,
    Expand,
}

/// The padding of a panel, on every side.
pub(super) const PANEL_PADDING: f32 = 6.0;

impl MenuItem {
    /// The logical height of the row.
    pub(super) fn height(&self) -> f32 {
        match self {
            Self::Separator => 9.0,
            Self::Note(_) => 44.0,
            Self::Error(_)
            | Self::Action { .. }
            | Self::Toggle { .. }
            | Self::Choice { .. }
            | Self::Submenu { .. } => 36.0,
            Self::Tiles(_) => 60.0,
            Self::Segments(_) => 44.0,
        }
    }

    pub(super) fn role(&self) -> RowRole {
        match self {
            Self::Tiles(tiles) => RowRole::Cells(tiles.len()),
            Self::Segments(segments) => RowRole::Cells(segments.len()),
            Self::Action { enabled: true, .. }
            | Self::Toggle { enabled: true, .. }
            | Self::Choice { .. } => RowRole::Command,
            Self::Submenu { .. } => RowRole::Submenu,
            Self::Separator
            | Self::Note(_)
            | Self::Error(_)
            | Self::Action { enabled: false, .. }
            | Self::Toggle { enabled: false, .. } => RowRole::Inert,
        }
    }

    /// The entry a click on `cell` activates, and whether the menu stays open.
    pub(super) fn entry(&self, cell: usize) -> Option<(&EntryId, bool)> {
        match self {
            Self::Tiles(tiles) => tiles
                .get(cell)
                .filter(|tile| tile.enabled)
                .map(|tile| (&tile.id, true)),
            Self::Segments(segments) => segments.get(cell).map(|segment| (&segment.id, true)),
            Self::Action {
                id,
                keeps_open,
                enabled: true,
                ..
            } => Some((id, *keeps_open)),
            Self::Toggle {
                id, enabled: true, ..
            } => Some((id, true)),
            Self::Choice { id, .. } => Some((id, false)),
            Self::Submenu { .. }
            | Self::Separator
            | Self::Note(_)
            | Self::Error(_)
            | Self::Action { enabled: false, .. }
            | Self::Toggle { enabled: false, .. } => None,
        }
    }

    /// What identifies the row across versions of a menu.
    fn row_id(&self) -> Option<&EntryId> {
        match self {
            Self::Tiles(tiles) => tiles.first().map(|tile| &tile.id),
            Self::Segments(segments) => segments.first().map(|segment| &segment.id),
            Self::Action { id, .. }
            | Self::Toggle { id, .. }
            | Self::Choice { id, .. }
            | Self::Submenu { id, .. } => Some(id),
            Self::Separator | Self::Note(_) | Self::Error(_) => None,
        }
    }
}

impl MenuPage {
    pub(super) fn items(&self) -> impl DoubleEndedIterator<Item = &MenuItem> {
        self.fixed.iter().chain(&self.scroll)
    }

    pub(super) fn item(&self, row: usize) -> Option<&MenuItem> {
        match row.checked_sub(self.fixed.len()) {
            None => self.fixed.get(row),
            Some(row) => self.scroll.get(row),
        }
    }

    pub(super) fn submenu(&self, row: usize) -> Option<&MenuPage> {
        match self.item(row)? {
            MenuItem::Submenu { page, .. } => Some(page),
            _ => None,
        }
    }

    pub(super) fn roles(&self) -> Vec<RowRole> {
        self.items().map(MenuItem::role).collect()
    }

    pub(super) fn fixed_height(&self) -> f32 {
        self.fixed.iter().map(MenuItem::height).sum()
    }

    pub(super) fn scroll_height(&self) -> f32 {
        self.scroll.iter().map(MenuItem::height).sum()
    }

    /// The top of `row` inside the panel while nothing is scrolled.
    pub(super) fn row_top(&self, row: usize) -> f32 {
        PANEL_PADDING + self.items().take(row).map(MenuItem::height).sum::<f32>()
    }

    /// The row a list opens at.
    pub(super) fn selected_row(&self) -> Option<usize> {
        self.items()
            .position(|item| matches!(item, MenuItem::Choice { selected: true, .. }))
    }

    /// Where `spot` of `previous` is in this page.
    pub(super) fn follow(&self, previous: &MenuPage, spot: Spot) -> Option<Spot> {
        let id = previous.item(spot.row)?.row_id()?;
        let row = self.items().position(|item| item.row_id() == Some(id))?;
        match self.item(row)?.role() {
            RowRole::Inert => None,
            RowRole::Cells(cells) if spot.cell >= cells => None,
            _ => Some(Spot { row, ..spot }),
        }
    }
}
