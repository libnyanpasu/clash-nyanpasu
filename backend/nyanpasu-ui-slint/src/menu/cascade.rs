//! Which levels of a menu are open and which row has the highlight, driven by
//! the pointer, the keyboard and one timer. It knows neither windows nor what
//! the rows are for.

use std::time::Duration;

use crate::placement::{Point, Rect, heads_for};

/// How long the pointer rests on a row before its submenu opens.
pub(super) const OPEN_DELAY: Duration = Duration::from_millis(200);
/// How long the pointer may cross other rows on its way to an open submenu.
pub(super) const AIM_GRACE: Duration = Duration::from_millis(260);

/// What a row does with the highlight and a click.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RowRole {
    /// A separator, a note or a disabled row.
    Inert,
    /// Side by side cells. Bit `n` is set if cell `n` is clickable; one is.
    Cells(u32),
    Command,
    Submenu,
}

impl RowRole {
    /// The cell nearest to `from`, which counts too, that takes the highlight.
    fn cell(self, from: usize, forward: bool) -> Option<usize> {
        let takes = |&cell: &usize| match self {
            Self::Inert => false,
            Self::Cells(cells) => cells & (1 << cell) != 0,
            Self::Command | Self::Submenu => cell == 0,
        };
        if forward {
            (from..u32::BITS as usize).find(takes)
        } else {
            (0..=from).rev().find(takes)
        }
    }

    pub fn takes(self, cell: usize) -> bool {
        self.cell(cell, true) == Some(cell)
    }
}

/// A row, and the cell in it: 0 unless the row has [`RowRole::Cells`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Spot {
    pub row: usize,
    pub cell: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Key {
    Up,
    Down,
    Left,
    Right,
    Enter,
    Escape,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Input {
    /// The pointer entered `spot` of `level`, moving from `from` to `to`.
    Hover {
        level: usize,
        spot: Spot,
        from: Point,
        to: Point,
    },
    /// The pointer moved without entering another row.
    PointerMoved,
    /// The pointer left the row or cell it was on.
    PointerLeft,
    Click {
        level: usize,
        spot: Spot,
    },
    Key(Key),
    /// The timer of [`Effect::StartTimer`] ran out.
    TimerElapsed,
}

/// What the owner of the windows does next. The cascade has already applied
/// the change to itself, except that it learns of an opened level through
/// [`Cascade::opened`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Effect {
    /// Open the submenu of `row` of `level` and report it with
    /// [`Cascade::opened`], passing `focus` on.
    Open {
        level: usize,
        row: usize,
        focus: bool,
    },
    Activate {
        level: usize,
        spot: Spot,
    },
    CloseMenu,
    /// Replaces a running timer.
    StartTimer(Duration),
    StopTimer,
}

#[derive(Debug)]
struct Level {
    rows: Vec<RowRole>,
    rect: Rect,
    highlight: Option<Spot>,
    /// The row whose submenu is the next level.
    expanded: Option<usize>,
}

#[derive(Debug)]
pub(super) struct Cascade {
    levels: Vec<Level>,
    /// Where the pointer is, which may differ from the highlight.
    hovered: Option<(usize, Spot)>,
    keyboard: bool,
    /// The level the keyboard acts on. It may have no highlight: its rows may
    /// all be inert, or the highlighted one may have become so.
    focus: usize,
}

impl Cascade {
    pub fn new(rows: Vec<RowRole>, rect: Rect) -> Self {
        let mut cascade = Self {
            levels: Vec::new(),
            hovered: None,
            keyboard: false,
            focus: 0,
        };
        cascade.opened(rows, rect, false);
        cascade
    }

    /// Adds the level an [`Effect::Open`] asked for.
    pub fn opened(&mut self, rows: Vec<RowRole>, rect: Rect, focus: bool) {
        self.levels.push(Level {
            rows,
            rect,
            highlight: None,
            expanded: None,
        });
        if focus {
            self.step(self.levels.len() - 1, true);
        }
    }

    pub fn depth(&self) -> usize {
        self.levels.len()
    }

    pub fn highlight(&self, level: usize) -> Option<Spot> {
        self.levels[level].highlight
    }

    /// The row of `level` whose submenu is open.
    pub fn expanded(&self, level: usize) -> Option<usize> {
        self.levels[level].expanded
    }

    /// The row or cell the pointer is on.
    pub fn hovered(&self) -> Option<(usize, Spot)> {
        self.hovered
    }

    /// Whether the last highlight came from the keyboard.
    pub fn is_keyboard(&self) -> bool {
        self.keyboard
    }

    /// Replaces what a level shows after its content changed, with the rows
    /// the highlight and the submenu moved to.
    pub fn replace(
        &mut self,
        level: usize,
        rows: Vec<RowRole>,
        rect: Rect,
        highlight: Option<Spot>,
        expanded: Option<usize>,
    ) {
        self.levels[level] = Level {
            rows,
            rect,
            highlight,
            expanded,
        };
        if self.hovered.is_some_and(|(hovered, _)| hovered == level) {
            self.hovered = None;
        }
    }

    /// Closes `level` and everything below it.
    pub fn close_from(&mut self, level: usize) {
        self.levels.truncate(level.max(1));
        if let Some(last) = self.levels.last_mut() {
            last.expanded = None;
        }
        self.focus = self.focus.min(self.levels.len() - 1);
        if self.hovered.is_some_and(|(hovered, _)| hovered >= level) {
            self.hovered = None;
        }
    }

    pub fn handle(&mut self, input: Input) -> Vec<Effect> {
        match input {
            Input::Hover {
                level,
                spot,
                from,
                to,
            } => self.hover(level, spot, from, to),
            Input::PointerMoved => {
                // The pointer takes the highlight back from the keyboard.
                if self.keyboard
                    && let Some((level, spot)) = self.hovered
                {
                    self.keyboard = false;
                    self.highlight_only(level, spot);
                    return self.settle_later(level, spot, OPEN_DELAY);
                }
                Vec::new()
            }
            Input::PointerLeft => self.left(),
            Input::Click { level, spot } => self.click(level, spot),
            Input::Key(key) => self.key(key),
            Input::TimerElapsed => match self.hovered {
                Some((level, spot)) => self.settle(level, spot),
                None => Vec::new(),
            },
        }
    }

    fn role(&self, level: usize, row: usize) -> RowRole {
        self.levels
            .get(level)
            .and_then(|level| level.rows.get(row))
            .copied()
            .unwrap_or(RowRole::Inert)
    }

    /// Highlights `spot`, and in the levels above it the rows that lead there.
    fn highlight_only(&mut self, level: usize, spot: Spot) {
        self.focus = level;
        for (index, parent) in self.levels.iter_mut().enumerate() {
            parent.highlight = if index == level {
                Some(spot)
            } else {
                parent.expanded.map(|row| Spot { row, cell: 0 })
            };
        }
    }

    fn hover(&mut self, level: usize, spot: Spot, from: Point, to: Point) -> Vec<Effect> {
        if level >= self.levels.len() || !self.role(level, spot.row).takes(spot.cell) {
            return Vec::new();
        }
        self.keyboard = false;
        self.hovered = Some((level, spot));
        let aims_at_submenu = self.levels[level]
            .expanded
            .is_some_and(|expanded| expanded != spot.row)
            && self
                .levels
                .get(level + 1)
                .is_some_and(|submenu| heads_for(from, to, submenu.rect));
        if aims_at_submenu {
            return vec![Effect::StartTimer(AIM_GRACE)];
        }
        self.highlight_only(level, spot);
        self.settle_later(level, spot, OPEN_DELAY)
    }

    /// Drops what resting on the row would have done.
    fn left(&mut self) -> Vec<Effect> {
        let Some((level, _)) = self.hovered.take() else {
            return Vec::new();
        };
        if !self.keyboard
            && let Some(row) = self.levels[level].expanded
        {
            self.highlight_only(level, Spot { row, cell: 0 });
        }
        vec![Effect::StopTimer]
    }

    /// Starts the timer if resting on `spot` opens or closes a submenu.
    fn settle_later(&self, level: usize, spot: Spot, delay: Duration) -> Vec<Effect> {
        let expanded = self.levels[level].expanded;
        let changes = expanded != Some(spot.row)
            && (expanded.is_some() || self.role(level, spot.row) == RowRole::Submenu);
        vec![if changes {
            Effect::StartTimer(delay)
        } else {
            Effect::StopTimer
        }]
    }

    fn settle(&mut self, level: usize, spot: Spot) -> Vec<Effect> {
        if level >= self.levels.len() {
            return Vec::new();
        }
        if self.role(level, spot.row) == RowRole::Submenu {
            return self.expand(level, spot, false);
        }
        self.close_from(level + 1);
        self.highlight_only(level, spot);
        Vec::new()
    }

    fn expand(&mut self, level: usize, spot: Spot, focus: bool) -> Vec<Effect> {
        if self.levels[level].expanded == Some(spot.row) {
            self.highlight_only(level, spot);
            if focus {
                let submenu = level + 1;
                self.keyboard = true;
                self.focus = submenu;
                // The row that leads to a deeper level keeps the highlight.
                if self.levels[submenu].highlight.is_none() {
                    self.step(submenu, true);
                }
            }
            return vec![Effect::StopTimer];
        }
        self.close_from(level + 1);
        self.highlight_only(level, spot);
        self.levels[level].expanded = Some(spot.row);
        vec![
            Effect::StopTimer,
            Effect::Open {
                level,
                row: spot.row,
                focus,
            },
        ]
    }

    fn click(&mut self, level: usize, spot: Spot) -> Vec<Effect> {
        if level >= self.levels.len() {
            return Vec::new();
        }
        match self.role(level, spot.row) {
            RowRole::Inert => Vec::new(),
            RowRole::Submenu => self.expand(level, spot, false),
            RowRole::Cells(_) | RowRole::Command => vec![Effect::Activate { level, spot }],
        }
    }

    /// Moves the highlight of `level` to the next row that takes it.
    fn step(&mut self, level: usize, down: bool) {
        self.keyboard = true;
        self.focus = level;
        let rows = &self.levels[level].rows;
        let count = rows.len();
        let current = self.levels[level].highlight.map(|spot| spot.row);
        let next = (1..=count)
            .map(|offset| match (current, down) {
                (Some(row), true) => (row + offset) % count,
                (Some(row), false) => (row + count - offset) % count,
                (None, true) => offset - 1,
                (None, false) => count - offset,
            })
            .find_map(|row| {
                Some(Spot {
                    row,
                    cell: rows[row].cell(0, true)?,
                })
            });
        if next.is_some() {
            self.levels[level].highlight = next;
        }
    }

    fn key(&mut self, key: Key) -> Vec<Effect> {
        self.keyboard = true;
        let level = self.focus;
        let highlight = self.levels[level].highlight;
        let role = highlight.map(|spot| self.role(level, spot.row));
        match key {
            Key::Up | Key::Down => {
                self.close_from(level + 1);
                self.step(level, key == Key::Down);
                vec![Effect::StopTimer]
            }
            Key::Left | Key::Right => {
                if let (Some(spot), Some(role @ RowRole::Cells(_))) = (highlight, role) {
                    let cell = match key {
                        Key::Left => spot
                            .cell
                            .checked_sub(1)
                            .and_then(|cell| role.cell(cell, false)),
                        _ => role.cell(spot.cell + 1, true),
                    };
                    if let Some(cell) = cell {
                        self.levels[level].highlight = Some(Spot { cell, ..spot });
                        return vec![Effect::StopTimer];
                    }
                }
                match (key, highlight, role) {
                    (Key::Right, Some(spot), Some(RowRole::Submenu)) => {
                        self.expand(level, spot, true)
                    }
                    (Key::Left, ..) if self.levels.len() > 1 => {
                        self.close_from(self.levels.len() - 1);
                        vec![Effect::StopTimer]
                    }
                    _ => Vec::new(),
                }
            }
            Key::Enter => match (highlight, role) {
                (Some(spot), Some(RowRole::Submenu)) => self.expand(level, spot, true),
                (Some(spot), Some(_)) => vec![Effect::Activate { level, spot }],
                _ => Vec::new(),
            },
            Key::Escape => {
                if self.levels.len() == 1 {
                    return vec![Effect::CloseMenu];
                }
                self.close_from(self.levels.len() - 1);
                vec![Effect::StopTimer]
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOT: Rect = Rect {
        x: 0,
        y: 0,
        width: 200,
        height: 240,
    };
    const SUBMENU: Rect = Rect {
        x: 202,
        y: 40,
        width: 200,
        height: 240,
    };

    /// Tiles, a separator, two submenus and a command.
    fn root() -> Cascade {
        Cascade::new(
            vec![
                RowRole::Cells(0b11),
                RowRole::Inert,
                RowRole::Submenu,
                RowRole::Submenu,
                RowRole::Command,
            ],
            ROOT,
        )
    }

    fn spot(row: usize) -> Spot {
        Spot { row, cell: 0 }
    }

    /// Enters a row from above, not on the way to a submenu.
    fn hover(level: usize, row: usize) -> Input {
        Input::Hover {
            level,
            spot: spot(row),
            from: Point { x: 100, y: 10 },
            to: Point { x: 100, y: 50 },
        }
    }

    fn open(cascade: &mut Cascade, row: usize) {
        assert!(
            cascade
                .handle(Input::Click {
                    level: 0,
                    spot: spot(row)
                })
                .contains(&Effect::Open {
                    level: 0,
                    row,
                    focus: false
                })
        );
        cascade.opened(vec![RowRole::Command, RowRole::Submenu], SUBMENU, false);
    }

    #[test]
    fn resting_on_a_row_opens_its_submenu() {
        let mut cascade = root();
        assert_eq!(
            cascade.handle(hover(0, 2)),
            [Effect::StartTimer(OPEN_DELAY)]
        );
        assert_eq!(cascade.highlight(0), Some(spot(2)));
        assert_eq!(
            cascade.handle(Input::TimerElapsed),
            [
                Effect::StopTimer,
                Effect::Open {
                    level: 0,
                    row: 2,
                    focus: false
                }
            ]
        );
    }

    #[test]
    fn a_plain_row_starts_no_timer() {
        let mut cascade = root();
        assert_eq!(cascade.handle(hover(0, 4)), [Effect::StopTimer]);
    }

    #[test]
    fn the_parent_row_stays_highlighted_while_the_pointer_is_in_the_submenu() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(hover(1, 0));
        assert_eq!(cascade.highlight(0), Some(spot(2)));
        assert_eq!(cascade.highlight(1), Some(spot(0)));
    }

    #[test]
    fn crossing_a_row_towards_the_submenu_keeps_it_open() {
        let mut cascade = root();
        open(&mut cascade, 2);
        let effects = cascade.handle(Input::Hover {
            level: 0,
            spot: spot(3),
            from: Point { x: 100, y: 100 },
            to: Point { x: 130, y: 120 },
        });
        assert_eq!(effects, [Effect::StartTimer(AIM_GRACE)]);
        assert_eq!(cascade.highlight(0), Some(spot(2)));

        // It arrives in time.
        assert_eq!(cascade.handle(hover(1, 0)), [Effect::StopTimer]);
        assert_eq!(cascade.depth(), 2);
    }

    #[test]
    fn staying_on_the_crossed_row_switches_to_it() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(Input::Hover {
            level: 0,
            spot: spot(3),
            from: Point { x: 100, y: 100 },
            to: Point { x: 130, y: 120 },
        });
        let effects = cascade.handle(Input::TimerElapsed);
        assert!(effects.contains(&Effect::Open {
            level: 0,
            row: 3,
            focus: false
        }));
        assert_eq!(cascade.depth(), 1, "the owner reports the new level");
    }

    #[test]
    fn resting_on_a_plain_row_closes_the_submenu() {
        let mut cascade = root();
        open(&mut cascade, 2);
        assert_eq!(
            cascade.handle(hover(0, 4)),
            [Effect::StartTimer(OPEN_DELAY)]
        );
        assert_eq!(cascade.depth(), 2);
        cascade.handle(Input::TimerElapsed);
        assert_eq!(cascade.depth(), 1);
        assert_eq!(cascade.highlight(0), Some(spot(4)));
    }

    #[test]
    fn arrows_skip_inert_rows_and_wrap() {
        let mut cascade = root();
        let down = |cascade: &mut Cascade| {
            cascade.handle(Input::Key(Key::Down));
            cascade.highlight(0).unwrap().row
        };
        assert_eq!(down(&mut cascade), 0);
        assert_eq!(down(&mut cascade), 2);
        assert_eq!(down(&mut cascade), 3);
        assert_eq!(down(&mut cascade), 4);
        assert_eq!(down(&mut cascade), 0);
        cascade.handle(Input::Key(Key::Up));
        assert_eq!(cascade.highlight(0), Some(spot(4)));
        assert!(cascade.is_keyboard());
    }

    #[test]
    fn right_and_left_move_through_cells_and_levels() {
        let mut cascade = root();
        cascade.handle(Input::Key(Key::Down));
        cascade.handle(Input::Key(Key::Right));
        assert_eq!(cascade.highlight(0), Some(Spot { row: 0, cell: 1 }));
        cascade.handle(Input::Key(Key::Down));
        assert!(
            cascade
                .handle(Input::Key(Key::Right))
                .contains(&Effect::Open {
                    level: 0,
                    row: 2,
                    focus: true
                })
        );
        cascade.opened(vec![RowRole::Inert, RowRole::Command], SUBMENU, true);
        assert_eq!(cascade.highlight(1), Some(spot(1)));
        cascade.handle(Input::Key(Key::Left));
        assert_eq!(cascade.depth(), 1);
        assert_eq!(cascade.highlight(0), Some(spot(2)));
    }

    #[test]
    fn disabled_cells_take_no_highlight() {
        let mut cascade = Cascade::new(vec![RowRole::Cells(0b1010)], ROOT);
        let press = |cascade: &mut Cascade, key| {
            cascade.handle(Input::Key(key));
            cascade.highlight(0).map(|spot| spot.cell)
        };
        cascade.handle(hover(0, 0));
        assert_eq!(cascade.highlight(0), None);
        assert_eq!(press(&mut cascade, Key::Down), Some(1));
        assert_eq!(press(&mut cascade, Key::Left), Some(1));
        assert_eq!(press(&mut cascade, Key::Right), Some(3));
        assert_eq!(press(&mut cascade, Key::Right), Some(3));
        assert_eq!(press(&mut cascade, Key::Left), Some(1));
    }

    #[test]
    fn right_enters_a_submenu_the_pointer_opened() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(Input::Key(Key::Right));
        assert_eq!(cascade.highlight(1), Some(spot(0)));
    }

    #[test]
    fn right_keeps_the_row_that_leads_to_a_deeper_level() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(Input::Click {
            level: 1,
            spot: spot(1),
        });
        cascade.opened(vec![RowRole::Command], SUBMENU, false);
        cascade.handle(hover(0, 2));
        cascade.handle(Input::Key(Key::Right));
        assert_eq!(cascade.depth(), 3);
        assert_eq!(cascade.highlight(1), Some(spot(1)));
        cascade.handle(Input::Key(Key::Down));
        assert_eq!(cascade.highlight(1), Some(spot(0)), "level 1 has the keys");
    }

    #[test]
    fn leaving_a_row_drops_what_it_was_about_to_do() {
        let mut cascade = root();
        cascade.handle(hover(0, 2));
        assert_eq!(cascade.handle(Input::PointerLeft), [Effect::StopTimer]);
        assert_eq!(cascade.handle(Input::TimerElapsed), []);

        // The keyboard keeps the highlight when the pointer moves elsewhere.
        cascade.handle(Input::Key(Key::Down));
        let highlight = cascade.highlight(0);
        assert_eq!(cascade.handle(Input::PointerMoved), []);
        assert_eq!(cascade.highlight(0), highlight);
    }

    #[test]
    fn leaving_a_row_returns_to_the_open_submenu() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(hover(0, 4));
        assert_eq!(cascade.highlight(0), Some(spot(4)));
        cascade.handle(Input::PointerLeft);
        assert_eq!(cascade.highlight(0), Some(spot(2)));
        assert_eq!(cascade.depth(), 2);
    }

    #[test]
    fn left_leaves_a_submenu_without_selectable_rows() {
        let mut cascade = root();
        cascade.handle(Input::Key(Key::Down));
        cascade.handle(Input::Key(Key::Down));
        cascade.handle(Input::Key(Key::Right));
        cascade.opened(vec![RowRole::Inert], SUBMENU, true);
        cascade.handle(Input::Key(Key::Down));
        assert_eq!(cascade.depth(), 2);
        cascade.handle(Input::Key(Key::Left));
        assert_eq!(cascade.depth(), 1);
        assert_eq!(cascade.highlight(0), Some(spot(2)));
    }

    #[test]
    fn left_closes_only_the_deepest_level() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(Input::Click {
            level: 1,
            spot: spot(1),
        });
        cascade.opened(vec![RowRole::Inert], SUBMENU, false);
        cascade.handle(Input::Key(Key::Left));
        assert_eq!(cascade.depth(), 2);
        assert_eq!(cascade.highlight(1), Some(spot(1)));
    }

    #[test]
    fn escape_closes_one_level_at_a_time() {
        let mut cascade = root();
        open(&mut cascade, 2);
        assert_eq!(cascade.handle(Input::Key(Key::Escape)), [Effect::StopTimer]);
        assert_eq!(cascade.depth(), 1);
        assert_eq!(cascade.handle(Input::Key(Key::Escape)), [Effect::CloseMenu]);
    }

    #[test]
    fn enter_activates_the_highlighted_row() {
        let mut cascade = root();
        assert_eq!(cascade.handle(Input::Key(Key::Enter)), []);
        cascade.handle(Input::Key(Key::Up));
        assert_eq!(
            cascade.handle(Input::Key(Key::Enter)),
            [Effect::Activate {
                level: 0,
                spot: spot(4)
            }]
        );
    }

    #[test]
    fn the_pointer_takes_the_highlight_back_from_the_keyboard() {
        let mut cascade = root();
        cascade.handle(hover(0, 4));
        cascade.handle(Input::Key(Key::Up));
        assert_eq!(cascade.highlight(0), Some(spot(3)));
        cascade.handle(Input::PointerMoved);
        assert_eq!(cascade.highlight(0), Some(spot(4)));
        assert!(!cascade.is_keyboard());
    }

    #[test]
    fn a_menu_without_selectable_rows_ignores_the_keyboard() {
        let mut cascade = Cascade::new(vec![RowRole::Inert], ROOT);
        cascade.handle(Input::Key(Key::Down));
        assert_eq!(cascade.highlight(0), None);
        let mut empty = Cascade::new(Vec::new(), ROOT);
        empty.handle(Input::Key(Key::Up));
        assert_eq!(empty.highlight(0), None);
    }
}
