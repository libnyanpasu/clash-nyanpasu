use std::path::PathBuf;

fn main() {
    let ui = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("ui");
    // Dependents' build scripts read this as `DEP_NYANPASU_UI_SLINT_PROJECT`
    // and map a library path to it.
    println!(
        "cargo::metadata=project={}",
        ui.join("slint-project.json").display()
    );

    let config = slint_build::CompilerConfiguration::new()
        .with_style("fluent".into())
        .with_edition((1, 19));
    slint_build::compile_with_config("ui/windows.slint", config)
        .expect("the component library compiles");
}
