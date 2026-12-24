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
        enabled: bool,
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
/// The padding of a row of tiles or segments, on every side.
const CELLS_PADDING: f32 = 4.0;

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
            Self::Tiles(tiles) => cells(tiles.iter().map(|tile| tile.enabled)),
            Self::Segments(segments) => cells(segments.iter().map(|_| true)),
            Self::Action { enabled: true, .. }
            | Self::Toggle { enabled: true, .. }
            | Self::Choice { enabled: true, .. } => RowRole::Command,
            Self::Submenu { .. } => RowRole::Submenu,
            Self::Separator
            | Self::Note(_)
            | Self::Error(_)
            | Self::Action { enabled: false, .. }
            | Self::Toggle { enabled: false, .. }
            | Self::Choice { enabled: false, .. } => RowRole::Inert,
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
            Self::Choice {
                id, enabled: true, ..
            } => Some((id, false)),
            Self::Submenu { .. }
            | Self::Separator
            | Self::Note(_)
            | Self::Error(_)
            | Self::Action { enabled: false, .. }
            | Self::Toggle { enabled: false, .. }
            | Self::Choice { enabled: false, .. } => None,
        }
    }

    /// About how wide the row is with its labels whole, without the padding of
    /// the panel. The names of choices and the values beside labels do not
    /// count: they come from elsewhere and may be of any length.
    fn label_width(&self) -> f32 {
        const LABEL_SIZE: f32 = 13.0;
        const SEGMENT_SIZE: f32 = 12.0;
        let side_by_side = |count: usize, widest: f32, spacing: f32| {
            count as f32 * (widest + spacing) - spacing + 2.0 * CELLS_PADDING
        };
        let widest = |widths: &mut dyn Iterator<Item = f32>| widths.fold(0.0, f32::max);
        let row = |label: &str, icon: bool, mark: bool| {
            let columns = usize::from(icon) as f32 * 30.0 + usize::from(mark) as f32 * 28.0;
            text_width(label, LABEL_SIZE) + columns + 20.0
        };
        match self {
            Self::Tiles(tiles) => side_by_side(
                tiles.len(),
                widest(
                    &mut tiles
                        .iter()
                        .map(|tile| text_width(&tile.label, LABEL_SIZE) + 52.0),
                ),
                8.0,
            ),
            Self::Segments(segments) => side_by_side(
                segments.len(),
                widest(
                    &mut segments
                        .iter()
                        .map(|segment| text_width(&segment.label, SEGMENT_SIZE) + 10.0),
                ),
                2.0,
            ),
            Self::Action { label, icon, .. } => row(label, *icon != MenuIcon::None, false),
            Self::Toggle { label, icon, .. } | Self::Submenu { label, icon, .. } => {
                row(label, *icon != MenuIcon::None, true)
            }
            Self::Separator | Self::Note(_) | Self::Error(_) | Self::Choice { .. } => 0.0,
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

/// The role of a row of cells, given which of them are enabled.
fn cells(enabled: impl Iterator<Item = bool>) -> RowRole {
    match enabled.enumerate().fold(0, |cells, (cell, enabled)| {
        cells | u32::from(enabled) << cell
    }) {
        0 => RowRole::Inert,
        cells => RowRole::Cells(cells),
    }
}

/// An estimate of how wide `text` is: a process that builds a menu for another
/// has no fonts. It is on the wide side for Latin and Cyrillic.
fn text_width(text: &str, font_size: f32) -> f32 {
    const FIRST_WIDE: char = '\u{1100}';
    text.chars()
        .map(|c| if c >= FIRST_WIDE { 1.0 } else { 0.62 })
        .sum::<f32>()
        * font_size
}

impl MenuPage {
    /// Widens the panel, to `max` at most, so that its labels fit. How long
    /// they are depends on the language.
    pub fn widened(mut self, max: u16) -> Self {
        let needed = self.items().map(MenuItem::label_width).fold(0.0, f32::max);
        let needed = (needed + 2.0 * PANEL_PADDING).ceil() as u16;
        self.width = self.width.max(needed.min(max));
        self
    }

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
            role if role.takes(spot.cell) => Some(Spot { row, ..spot }),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(label: &str) -> MenuPage {
        MenuPage {
            width: 176,
            fixed: Vec::new(),
            scroll: vec![MenuItem::Action {
                id: String::new(),
                label: label.to_owned(),
                icon: MenuIcon::None,
                keeps_open: false,
                enabled: true,
            }],
        }
    }

    #[test]
    fn a_page_widens_for_long_labels_up_to_a_limit() {
        assert_eq!(page("内核目录").widened(360).width, 176);
        let widened = page("Перезапустить приложение").widened(360).width;
        assert!((200..300).contains(&widened), "{widened}");
        assert_eq!(page(&"長".repeat(60)).widened(360).width, 360);
    }

    #[test]
    fn a_row_with_no_enabled_cell_is_inert() {
        let tile = |enabled| Tile {
            id: String::new(),
            label: String::new(),
            detail: String::new(),
            icon: MenuIcon::None,
            checked: false,
            enabled,
            accent: TileAccent::Primary,
        };
        let role = |enabled: [bool; 2]| MenuItem::Tiles(enabled.map(tile).into()).role();
        assert_eq!(role([false, true]), RowRole::Cells(0b10));
        assert_eq!(role([false, false]), RowRole::Inert);
    }
}
