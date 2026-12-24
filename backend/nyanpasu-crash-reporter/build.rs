use std::{collections::HashMap, path::PathBuf};

fn main() {
    // The build scripts of these crates export the project files of their
    // `.slint` libraries.
    let library = |name: &str, variable: &str| {
        let project = std::env::var_os(variable).expect("the library exports its project file");
        (name.to_owned(), PathBuf::from(project))
    };
    let config = slint_build::CompilerConfiguration::new()
        .with_style("fluent".into())
        .with_edition((1, 19))
        .with_library_paths(HashMap::from([
            library("nyanpasu-slint", "DEP_NYANPASU_SLINT_PROJECT"),
            library("nyanpasu-material", "DEP_NYANPASU_MATERIAL_PROJECT"),
        ]));
    slint_build::compile_with_config("ui/reporter.slint", config)
        .expect("the crash reporter UI compiles");
}
