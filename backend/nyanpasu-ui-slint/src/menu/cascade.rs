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
    /// Side by side cells, each clickable.
    Cells(usize),
    Command,
    Submenu,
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
}

impl Cascade {
    pub fn new(rows: Vec<RowRole>, rect: Rect) -> Self {
        let mut cascade = Self {
            levels: Vec::new(),
            hovered: None,
            keyboard: false,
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
        for (index, parent) in self.levels.iter_mut().enumerate() {
            parent.highlight = if index == level {
                Some(spot)
            } else {
                parent.expanded.map(|row| Spot { row, cell: 0 })
            };
        }
    }

    fn hover(&mut self, level: usize, spot: Spot, from: Point, to: Point) -> Vec<Effect> {
        if level >= self.levels.len() || self.role(level, spot.row) == RowRole::Inert {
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
                self.step(level + 1, true);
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

    /// The level the keyboard acts on: the deepest one with a highlight.
    fn active(&self) -> usize {
        self.levels
            .iter()
            .rposition(|level| level.highlight.is_some())
            .unwrap_or(0)
    }

    /// Moves the highlight of `level` to the next row that takes it.
    fn step(&mut self, level: usize, down: bool) {
        self.keyboard = true;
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
            .find(|&row| rows[row] != RowRole::Inert);
        if let Some(row) = next {
            self.levels[level].highlight = Some(Spot { row, cell: 0 });
        }
    }

    fn key(&mut self, key: Key) -> Vec<Effect> {
        self.keyboard = true;
        let level = self.active();
        let highlight = self.levels[level].highlight;
        let role = highlight.map(|spot| self.role(level, spot.row));
        match key {
            Key::Up | Key::Down => {
                self.close_from(level + 1);
                self.step(level, key == Key::Down);
                vec![Effect::StopTimer]
            }
            Key::Left | Key::Right => {
                if let (Some(spot), Some(RowRole::Cells(cells))) = (highlight, role) {
                    let cell = match key {
                        Key::Left => spot.cell.checked_sub(1),
                        _ => Some(spot.cell + 1).filter(|&cell| cell < cells),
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
                    (Key::Left, ..) if level > 0 => {
                        self.close_from(level);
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
                RowRole::Cells(2),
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
    fn right_enters_a_submenu_the_pointer_opened() {
        let mut cascade = root();
        open(&mut cascade, 2);
        cascade.handle(Input::Key(Key::Right));
        assert_eq!(cascade.highlight(1), Some(spot(0)));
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
