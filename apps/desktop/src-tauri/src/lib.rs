//! Clausto desktop: the web app in a native window, plus two small commands the page calls through
//! `window.__TAURI__`: files the app was opened with (double-click in Explorer/Finder), and saving to Downloads.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::Manager;

/// Files waiting to be opened by the page (from the command line, or from Finder on macOS).
#[derive(Default)]
struct Opened(Mutex<Vec<PathBuf>>);

#[derive(serde::Serialize)]
struct OpenedFile {
    name: String,
    text: String,
}

const EXTENSIONS: &[&str] = &["gjf", "com", "log", "out", "xyz", "mol", "sdf", "mdl"];

fn is_chemistry_file(p: &Path) -> bool {
    p.is_file()
        && p.extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Hand the page every file it hasn't opened yet (and forget them).
#[tauri::command]
fn take_opened_files(state: tauri::State<'_, Opened>) -> Vec<OpenedFile> {
    let paths: Vec<PathBuf> = state.0.lock().map(|mut v| v.drain(..).collect()).unwrap_or_default();
    paths
        .into_iter()
        .filter_map(|p| {
            let text = std::fs::read_to_string(&p).ok()?;
            Some(OpenedFile { name: p.file_name()?.to_string_lossy().into_owned(), text })
        })
        .collect()
}

/// A file name that is safe on every platform; never empty, never a path.
fn safe_name(name: &str) -> String {
    let base = Path::new(name).file_name().and_then(|n| n.to_str()).unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_alphanumeric() || "._- ()+".contains(c) { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if trimmed.is_empty() { "clausto".into() } else { trimmed.chars().take(120).collect() }
}

/// The first free path for `name` in `dir`: "a.glb", then "a (1).glb", "a (2).glb", ...
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let p = Path::new(name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(name);
    let ext = p.extension().and_then(|e| e.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
    (1..)
        .map(|k| dir.join(format!("{stem} ({k}){ext}")))
        .find(|c| !c.exists())
        .expect("a free file name")
}

/// Save bytes to the user's Downloads folder without overwriting anything; returns the full path.
#[tauri::command]
fn save_file(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| format!("No Downloads folder: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = free_path(&dir, &safe_name(&name));
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Windows and Linux pass double-clicked files as arguments
    let from_args: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).filter(|p| is_chemistry_file(p)).collect();
    tauri::Builder::default()
        .manage(Opened(Mutex::new(from_args)))
        .invoke_handler(tauri::generate_handler![take_opened_files, save_file])
        .build(tauri::generate_context!())
        .expect("error while starting Clausto")
        .run(|_app, _event| {
            // macOS passes them as an "opened" event instead, also while the app is already running
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                use tauri::Emitter;
                let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).filter(|p| is_chemistry_file(p));
                if let Ok(mut v) = _app.state::<Opened>().0.lock() {
                    v.extend(paths);
                }
                let _ = _app.emit("files-opened", ());
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_made_safe() {
        assert_eq!(safe_name("water-mode1.glb"), "water-mode1.glb");
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name("a<b>:c?.gjf"), "a_b__c_.gjf");
        assert_eq!(safe_name("..."), "clausto");
        assert_eq!(safe_name(""), "clausto");
    }

    #[test]
    fn never_overwrites() {
        let dir = std::env::temp_dir().join(format!("clausto-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.glb"), b"x").unwrap();
        std::fs::write(dir.join("a (1).glb"), b"x").unwrap();
        assert_eq!(free_path(&dir, "a.glb"), dir.join("a (2).glb"));
        assert_eq!(free_path(&dir, "b.glb"), dir.join("b.glb"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
