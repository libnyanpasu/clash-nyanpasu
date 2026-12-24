use std::{collections::HashMap, path::PathBuf};

fn main() {
    // Exported by nyanpasu-ui-slint's build script.
    let project = PathBuf::from(std::env::var_os("DEP_NYANPASU_UI_SLINT_PROJECT").unwrap());
    let config = slint_build::CompilerConfiguration::new()
        .with_style("fluent".into())
        .with_edition((1, 19))
        .with_library_paths(HashMap::from([("nyanpasu-ui".to_owned(), project)]));
    slint_build::compile_with_config("ui/widget.slint", config).expect("the widget UI compiles");
}
