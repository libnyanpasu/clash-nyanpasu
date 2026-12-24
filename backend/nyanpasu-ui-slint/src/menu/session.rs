//! An open menu: its content, the levels that are open and where they are.

use std::{rc::Rc, time::Duration};

use serde::{Deserialize, Serialize};

use super::{
    cascade::{Cascade, Effect, Input, Spot},
    model::{EntryId, MenuPage, PANEL_PADDING},
};
use crate::placement::{self, Point, Rect, Size};

/// The logical distance a menu keeps from the edges of the work area.
const SCREEN_MARGIN: f32 = 8.0;
/// The logical distance between a panel and its submenu.
const SUBMENU_GAP: f32 = 2.0;

/// Where a menu opens.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct MenuAnchor {
    /// The pointer, in physical desktop pixels.
    pub pointer: Point,
    /// The usable area of the monitor the pointer is on.
    pub work_area: Rect,
    /// The scale factor of that monitor.
    pub scale: f32,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Outcome {
    Activated(EntryId),
    CloseMenu,
    StartTimer(Duration),
    StopTimer,
}

struct Level {
    page: Rc<MenuPage>,
    rect: Rect,
    /// The logical distance the rows are scrolled by.
    scrolled: f32,
}

pub(super) struct MenuSession {
    anchor: MenuAnchor,
    levels: Vec<Level>,
    cascade: Cascade,
}

impl MenuSession {
    pub fn new(page: MenuPage, anchor: MenuAnchor) -> Self {
        let size = panel_size(&page, &anchor);
        let rect = placement::at_pointer(anchor.pointer, size, bounds(&anchor));
        Self {
            anchor,
            cascade: Cascade::new(page.roles(), rect),
            levels: vec![Level {
                scrolled: initial_scroll(&page, rect, anchor.scale),
                page: Rc::new(page),
                rect,
            }],
        }
    }

    pub fn depth(&self) -> usize {
        self.levels.len()
    }

    pub fn page(&self, level: usize) -> &Rc<MenuPage> {
        &self.levels[level].page
    }

    pub fn rect(&self, level: usize) -> Rect {
        self.levels[level].rect
    }

    pub fn scale(&self) -> f32 {
        self.anchor.scale
    }

    pub fn scrolled(&self, level: usize) -> f32 {
        self.levels[level].scrolled
    }

    /// Takes over how far the user scrolled a level.
    pub fn set_scrolled(&mut self, level: usize, scrolled: f32) {
        if let Some(level) = self.levels.get_mut(level) {
            level.scrolled = scrolled;
        }
    }

    pub fn highlight(&self, level: usize) -> Option<Spot> {
        self.cascade.highlight(level)
    }

    /// Whether the pointer, at the logical height `y` of `level`, is no longer
    /// on the row it entered last.
    pub fn has_left_row(&self, level: usize, y: f32) -> bool {
        let Some((hovered, spot)) = self.cascade.hovered() else {
            return false;
        };
        if hovered != level {
            return true;
        }
        let Level { page, scrolled, .. } = &self.levels[level];
        let Some(item) = page.item(spot.row) else {
            return true;
        };
        let scrolled = if spot.row < page.fixed.len() {
            0.0
        } else {
            *scrolled
        };
        let top = page.row_top(spot.row) - scrolled;
        !(top..top + item.height()).contains(&y)
    }

    pub fn is_keyboard(&self) -> bool {
        self.cascade.is_keyboard()
    }

    pub fn handle(&mut self, input: Input) -> Vec<Outcome> {
        let effects = self.cascade.handle(input);
        self.levels.truncate(self.cascade.depth());
        let mut outcomes = Vec::new();
        for effect in effects {
            match effect {
                Effect::Open { level, row, focus } => self.open(level, row, focus),
                Effect::Activate { level, spot } => {
                    let Some((id, keeps_open)) = self.levels[level]
                        .page
                        .item(spot.row)
                        .and_then(|item| item.entry(spot.cell))
                    else {
                        continue;
                    };
                    outcomes.push(Outcome::Activated(id.clone()));
                    if !keeps_open {
                        outcomes.push(Outcome::CloseMenu);
                    }
                }
                Effect::CloseMenu => outcomes.push(Outcome::CloseMenu),
                Effect::StartTimer(delay) => outcomes.push(Outcome::StartTimer(delay)),
                Effect::StopTimer => outcomes.push(Outcome::StopTimer),
            }
        }
        if self.is_keyboard() {
            self.reveal_highlight();
        }
        outcomes
    }

    /// Shows a new version of the menu and keeps the open levels whose entries
    /// are still there. The levels stay where they are and only change their
    /// height.
    pub fn update(&mut self, page: MenuPage) {
        let mut page = Some(page);
        for level in 0..self.levels.len() {
            let Some(next) = page.take() else {
                self.levels.truncate(level);
                self.cascade.close_from(level);
                break;
            };
            let previous = &self.levels[level];
            let origin = previous.rect;
            let size = panel_size(&next, &self.anchor);
            let rect = Rect {
                y: origin
                    .y
                    .min(bounds(&self.anchor).bottom() - size.height)
                    .max(bounds(&self.anchor).y),
                height: size.height,
                ..origin
            };
            let highlight = self
                .cascade
                .highlight(level)
                .and_then(|spot| next.follow(&previous.page, spot));
            let expanded = self
                .cascade
                .expanded(level)
                .and_then(|row| next.follow(&previous.page, Spot { row, cell: 0 }))
                .map(|spot| spot.row)
                .filter(|&row| next.submenu(row).is_some());
            page = expanded.and_then(|row| next.submenu(row)).cloned();
            let scrolled = previous
                .scrolled
                .min(max_scroll(&next, rect, self.anchor.scale));
            self.cascade
                .replace(level, next.roles(), rect, highlight, expanded);
            self.levels[level] = Level {
                page: Rc::new(next),
                rect,
                scrolled,
            };
        }
    }

    fn open(&mut self, level: usize, row: usize, focus: bool) {
        let scale = self.anchor.scale;
        let parent = &self.levels[level];
        let Some(page) = parent.page.submenu(row).cloned() else {
            return;
        };
        let scrolled = if row < parent.page.fixed.len() {
            0.0
        } else {
            parent.scrolled
        };
        // The first row of the submenu lines up with the row it belongs to.
        let top =
            parent.rect.y + physical(parent.page.row_top(row) - scrolled - PANEL_PADDING, scale);
        let rect = placement::beside(
            parent.rect,
            top,
            physical(SUBMENU_GAP, scale),
            panel_size(&page, &self.anchor),
            bounds(&self.anchor),
        );
        self.cascade.opened(page.roles(), rect, focus);
        self.levels.push(Level {
            scrolled: initial_scroll(&page, rect, scale),
            page: Rc::new(page),
            rect,
        });
    }

    /// Scrolls every level so that its highlighted row is visible.
    fn reveal_highlight(&mut self) {
        for (index, level) in self.levels.iter_mut().enumerate() {
            let Some(row) = self
                .cascade
                .highlight(index)
                .map(|spot| spot.row)
                .filter(|&row| row >= level.page.fixed.len())
            else {
                continue;
            };
            let Some(item) = level.page.item(row) else {
                continue;
            };
            let fixed = PANEL_PADDING + level.page.fixed_height();
            let top = level.page.row_top(row) - fixed;
            let bottom = top + item.height();
            let visible = visible_scroll_height(&level.page, level.rect, self.anchor.scale);
            level.scrolled = level.scrolled.min(top).max(bottom - visible);
        }
    }
}

fn physical(logical: f32, scale: f32) -> i32 {
    (logical * scale).round() as i32
}

fn bounds(anchor: &MenuAnchor) -> Rect {
    anchor
        .work_area
        .inset(physical(SCREEN_MARGIN, anchor.scale))
}

fn panel_size(page: &MenuPage, anchor: &MenuAnchor) -> Size {
    let height = 2.0 * PANEL_PADDING + page.fixed_height() + page.scroll_height();
    Size {
        width: physical(f32::from(page.width), anchor.scale),
        height: physical(height, anchor.scale).min(bounds(anchor).height),
    }
}

/// The logical height the scrolling rows show in a panel of `rect`.
fn visible_scroll_height(page: &MenuPage, rect: Rect, scale: f32) -> f32 {
    (rect.height as f32 / scale - 2.0 * PANEL_PADDING - page.fixed_height()).max(0.0)
}

fn max_scroll(page: &MenuPage, rect: Rect, scale: f32) -> f32 {
    (page.scroll_height() - visible_scroll_height(page, rect, scale)).max(0.0)
}

/// Opens a list with its selected row in the middle.
fn initial_scroll(page: &MenuPage, rect: Rect, scale: f32) -> f32 {
    let Some(row) = page.selected_row() else {
        return 0.0;
    };
    let Some(item) = page.item(row) else {
        return 0.0;
    };
    let top = page.row_top(row) - PANEL_PADDING - page.fixed_height();
    let visible = visible_scroll_height(page, rect, scale);
    (top + item.height() / 2.0 - visible / 2.0).clamp(0.0, max_scroll(page, rect, scale))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::menu::{
        cascade::Key,
        model::{ChoiceDetail, MenuIcon, MenuItem},
    };

    const SCREEN: Rect = Rect {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    };

    fn action(id: &str) -> MenuItem {
        MenuItem::Action {
            id: id.into(),
            label: id.into(),
            icon: MenuIcon::None,
            keeps_open: false,
            enabled: true,
        }
    }

    fn submenu(id: &str, page: MenuPage) -> MenuItem {
        MenuItem::Submenu {
            id: id.into(),
            label: id.into(),
            icon: MenuIcon::None,
            value: String::new(),
            pinned: false,
            page,
        }
    }

    fn nodes(count: usize, selected: usize) -> MenuPage {
        MenuPage {
            width: 224,
            fixed: vec![action("test")],
            scroll: (0..count)
                .map(|index| MenuItem::Choice {
                    enabled: true,
                    id: format!("node-{index}"),
                    label: format!("Node {index}"),
                    selected: index == selected,
                    detail: ChoiceDetail::None,
                })
                .collect(),
        }
    }

    fn root(submenus: Vec<MenuItem>) -> MenuPage {
        MenuPage {
            width: 272,
            fixed: submenus,
            scroll: Vec::new(),
        }
    }

    fn session(page: MenuPage, scale: f32) -> MenuSession {
        MenuSession::new(
            page,
            MenuAnchor {
                pointer: Point { x: 100, y: 100 },
                work_area: SCREEN,
                scale,
            },
        )
    }

    fn click(level: usize, row: usize) -> Input {
        Input::Click {
            level,
            spot: Spot { row, cell: 0 },
        }
    }

    #[test]
    fn a_submenu_lines_up_with_its_row_at_every_scale() {
        for scale in [1.0, 1.5, 2.0] {
            let mut session = session(
                root(vec![action("a"), submenu("groups", nodes(3, 0))]),
                scale,
            );
            session.handle(click(0, 1));
            let (parent, child) = (session.rect(0), session.rect(1));
            assert_eq!(child.y, parent.y + physical(36.0, scale));
            assert_eq!(child.x, parent.right() + physical(2.0, scale));
            assert_eq!(child.width, physical(224.0, scale));
        }
    }

    #[test]
    fn a_long_list_fills_the_screen_and_opens_at_its_selection() {
        let mut session = session(root(vec![submenu("nodes", nodes(500, 250))]), 1.0);
        session.handle(click(0, 0));
        let rect = session.rect(1);
        assert_eq!((rect.y, rect.bottom()), (8, 1072));
        // 1064 − 12 padding − 36 fixed = 1016 visible; row 250 is centred.
        let top = 250.0 * 36.0 - session.scrolled(1);
        assert_eq!(top, 1016.0 / 2.0 - 18.0);
    }

    #[test]
    fn the_keyboard_scrolls_the_highlight_into_view() {
        let mut session = session(root(vec![submenu("nodes", nodes(500, 0))]), 1.0);
        session.handle(Input::Key(Key::Down));
        session.handle(Input::Key(Key::Enter));
        assert_eq!(session.scrolled(1), 0.0);
        // From the fixed first row up to the last one.
        session.handle(Input::Key(Key::Up));
        assert_eq!(session.highlight(1), Some(Spot { row: 500, cell: 0 }));
        assert_eq!(session.scrolled(1), 500.0 * 36.0 - 1016.0);
        session.handle(Input::Key(Key::Down));
        session.handle(Input::Key(Key::Down));
        assert_eq!(session.scrolled(1), 0.0);
    }

    #[test]
    fn the_pointer_leaves_a_row_at_its_edges() {
        let mut session = session(root(vec![submenu("nodes", nodes(3, 0))]), 2.0);
        assert!(!session.has_left_row(0, 0.0), "it is on none");
        let row = session.page(0).items().count() - 1;
        let top = session.page(0).row_top(row);
        let point = Point { x: 0, y: 0 };
        session.handle(Input::Hover {
            level: 0,
            spot: Spot { row, cell: 0 },
            from: point,
            to: point,
        });
        assert!(!session.has_left_row(0, top));
        assert!(!session.has_left_row(0, top + 35.0));
        assert!(session.has_left_row(0, top - 1.0));
        assert!(session.has_left_row(0, top + 36.0));
    }

    #[test]
    fn commands_close_the_menu_unless_they_keep_it_open() {
        let mut menu = session(root(vec![action("exit")]), 1.0);
        assert_eq!(
            menu.handle(click(0, 0)),
            [Outcome::Activated("exit".into()), Outcome::CloseMenu]
        );
        let mut menu = session(
            root(vec![MenuItem::Action {
                id: "test".into(),
                label: String::new(),
                icon: MenuIcon::DelayTest,
                keeps_open: true,
                enabled: true,
            }]),
            1.0,
        );
        assert_eq!(
            menu.handle(click(0, 0)),
            [Outcome::Activated("test".into())]
        );
    }

    #[test]
    fn an_update_keeps_open_levels_and_follows_moved_rows() {
        let page = |groups: &[&str]| {
            root(vec![submenu(
                "proxies",
                MenuPage {
                    width: 224,
                    fixed: Vec::new(),
                    scroll: groups
                        .iter()
                        .map(|group| submenu(group, nodes(3, 0)))
                        .collect(),
                },
            )])
        };
        let mut session = session(page(&["a", "b"]), 1.0);
        session.handle(click(0, 0));
        session.handle(click(1, 1));
        assert_eq!(session.depth(), 3);

        session.update(page(&["new", "a", "b"]));
        assert_eq!(session.depth(), 3);
        assert_eq!(session.highlight(1), Some(Spot { row: 2, cell: 0 }));

        session.update(page(&["new", "a"]));
        assert_eq!(session.depth(), 2, "the open group is gone");
        assert_eq!(session.highlight(1), None);

        session.update(root(vec![action("a")]));
        assert_eq!(session.depth(), 1);
    }

    #[test]
    fn the_keyboard_stays_in_a_list_whose_highlighted_row_is_disabled() {
        let page = |testing: bool| {
            let mut nodes = nodes(3, 0);
            nodes.fixed = vec![MenuItem::Action {
                id: "test".into(),
                label: String::new(),
                icon: MenuIcon::DelayTest,
                keeps_open: true,
                enabled: !testing,
            }];
            root(vec![submenu("group", nodes)])
        };
        let mut session = session(page(false), 1.0);
        session.handle(Input::Key(Key::Down));
        session.handle(Input::Key(Key::Enter));
        assert_eq!(session.highlight(1), Some(Spot { row: 0, cell: 0 }));

        session.update(page(true));
        assert_eq!(session.highlight(1), None);
        session.handle(Input::Key(Key::Down));
        assert_eq!(session.depth(), 2);
        assert_eq!(session.highlight(1), Some(Spot { row: 1, cell: 0 }));
    }

    #[test]
    fn a_menu_that_grows_moves_up_to_stay_on_screen() {
        let mut session = MenuSession::new(
            root(vec![action("a")]),
            MenuAnchor {
                pointer: Point { x: 100, y: 1020 },
                work_area: SCREEN,
                scale: 1.0,
            },
        );
        session.update(root(
            (0..5).map(|index| action(&index.to_string())).collect(),
        ));
        assert_eq!(session.rect(0).bottom(), 1072);
    }
}
