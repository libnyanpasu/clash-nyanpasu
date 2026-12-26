//! Shows the network statistic widget for the application that started it.

// Hide the console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> Result<(), nyanpasu_widget::WidgetError> {
    nyanpasu_widget::start_statistic_widget()
}
