use std::fmt::Write as _;
use std::path::Path;

const SETS: [(&str, &str); 3] = [("hugeicons", ""), ("logos", "LOGO_"), ("ui", "UI_")];

fn ident(prefix: &str, stem: &str) -> String {
    let mut out = String::from(prefix);
    for c in stem.chars() {
        out.push(if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' });
    }
    out
}

fn main() {
    let root = Path::new(&std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR")).join("assets");
    let mut table = String::new();
    let mut all = String::from("pub static ALL: &[(&str, &Icon)] = &[\n");
    for (dir, prefix) in SETS {
        let folder = root.join(dir);
        println!("cargo:rerun-if-changed={}", folder.display());
        let mut files: Vec<_> = std::fs::read_dir(&folder)
            .unwrap_or_else(|e| panic!("assets/{dir}: {e}"))
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "svg"))
            .collect();
        files.sort();
        for path in files {
            let stem = path.file_stem().and_then(|s| s.to_str()).expect("an SVG file name is UTF-8");
            let name = ident(prefix, stem);
            let id = format!("{dir}/{stem}");
            writeln!(
                table,
                "pub static {name}: Icon = Icon::svg(\"{id}\", include_str!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/assets/{id}.svg\")));"
            )
            .expect("writing to a String");
            writeln!(all, "    (\"{id}\", &{name}),").expect("writing to a String");
        }
    }
    all.push_str("];\n");
    let out = Path::new(&std::env::var("OUT_DIR").expect("cargo sets OUT_DIR")).join("icons.rs");
    std::fs::write(out, table + &all).expect("writing OUT_DIR/icons.rs");
}
