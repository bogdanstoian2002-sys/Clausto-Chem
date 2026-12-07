//! Clausto desktop: the web app in a native window, plus a few commands the page calls through
//! `window.__TAURI__`: files the app was opened with (double-click in Explorer/Finder), saving to Downloads,
//! opening a real folder, running ClaustoAPI Python scripts over it with the user's own Python, and
//! installing the Clausto connector in the Claude desktop app. It also asks before closing a window
//! whose molecule has unsaved edits, and reopens the window where it was left.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// The page has edits that are not saved to a file yet.
#[derive(Default)]
struct Unsaved(AtomicBool);

/// The page reports its title (the open file) and whether it has unsaved edits.
#[tauri::command]
fn set_document(window: tauri::WebviewWindow, state: tauri::State<'_, Unsaved>, title: String, unsaved: bool) {
    state.0.store(unsaved, Ordering::Relaxed);
    let _ = window.set_title(&title);
}

/// Files waiting to be opened by the page (from the command line, or from Finder on macOS).
#[derive(Default)]
struct Opened(Mutex<Vec<PathBuf>>);

#[derive(serde::Serialize)]
struct OpenedFile {
    name: String,
    text: String,
}

const EXTENSIONS: &[&str] = &["gjf", "com", "log", "out", "xyz", "mol", "sdf", "mdl", "cube", "cub", "fchk", "fch"];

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

#[derive(serde::Serialize)]
struct Installed {
    path: String,
    /// false when no app opened it (the Claude desktop app is not installed)
    opened: bool,
}

/// Save the Clausto connector for Claude (clausto.mcpb) to Downloads and open it: the Claude desktop app
/// installs .mcpb extensions it is given. Only this one file name is ever opened, so the page cannot use
/// this to run anything else.
#[tauri::command]
fn install_claude_connector(app: tauri::AppHandle, data: Vec<u8>) -> Result<Installed, String> {
    let path = save_file(app, "clausto.mcpb".into(), data)?;
    let opened = open_with_default_app(&path);
    Ok(Installed { path, opened })
}

/// Open a new chat in the Claude desktop app with a request written in (`claude://claude.ai/new?q=...`), for
/// File › Retrosynthesis. Only that one link, with an encoded prompt and nothing else, so the page cannot use this
/// to open anything else. false when no app took it (the Claude desktop app is not installed).
#[tauri::command]
fn open_claude_link(url: String) -> bool {
    const PREFIX: &str = "claude://claude.ai/new?q=";
    let Some(q) = url.strip_prefix(PREFIX) else { return false };
    // encodeURIComponent's alphabet: anything else (a space, &, ", a newline) is refused
    let safe = |c: char| c.is_ascii_alphanumeric() || "-_.!~*'()%".contains(c);
    if q.is_empty() || url.len() > 20_000 || !q.chars().all(safe) {
        return false;
    }
    open_with_default_app(std::ffi::OsStr::new(&url))
}

/// Show a file Clausto saved in the system file manager (Explorer, Finder, ...), selected where possible.
/// Only files directly in the Downloads folder, so the page cannot use this to open anything else.
#[tauri::command]
fn show_in_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let dir = app.path().download_dir().map_err(|e| format!("No Downloads folder: {e}"))?;
    let dir = dir.canonicalize().map_err(|e| e.to_string())?;
    let file = Path::new(&path).canonicalize().map_err(|_| format!("{path} is not there any more"))?;
    if !file.is_file() || file.parent() != Some(dir.as_path()) {
        return Err("Only files saved in Downloads can be shown".into());
    }
    #[cfg(target_os = "windows")]
    let started = {
        use std::os::windows::process::CommandExt;
        // explorer wants /select,"C:\path" as one raw argument
        let shown = file.to_string_lossy().trim_start_matches(r"\\?\").to_string();
        command("explorer").raw_arg(format!("/select,\"{shown}\"")).spawn().is_ok()
    };
    #[cfg(target_os = "macos")]
    let started = command("open").arg("-R").arg(&file).spawn().is_ok();
    #[cfg(all(unix, not(target_os = "macos")))]
    let started = command("xdg-open").arg(&dir).spawn().is_ok();
    if started {
        Ok(())
    } else {
        Err("Could not open the file manager".into())
    }
}

/// Hand a file (or a link) to the app the system uses for its type.
fn open_with_default_app(p: impl AsRef<std::ffi::OsStr>) -> bool {
    let p = p.as_ref();
    #[cfg(target_os = "windows")]
    let mut c = {
        let mut c = command("explorer");
        c.arg(p);
        c
    };
    #[cfg(target_os = "macos")]
    let mut c = {
        let mut c = command("open");
        c.arg(p);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut c = {
        let mut c = command("xdg-open");
        c.arg(p);
        c
    };
    // explorer.exe reports 1 even when it worked, so there only "could it start" counts
    if cfg!(target_os = "windows") {
        c.spawn().is_ok()
    } else {
        c.status().map(|s| s.success()).unwrap_or(false)
    }
}

#[derive(serde::Serialize)]
struct FolderFile {
    /// path relative to the chosen folder, with `/` separators
    path: String,
    text: String,
}

#[derive(serde::Serialize)]
struct Folder {
    dir: String,
    name: String,
    files: Vec<FolderFile>,
}

/// Every chemistry file under `dir` (subfolders up to 4 deep), skipping hidden folders and files over 200 MB.
fn chemistry_files(dir: &Path) -> Vec<FolderFile> {
    fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<FolderFile>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        let mut items: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
        items.sort();
        for p in items {
            let hidden = p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.'));
            if hidden {
                continue;
            }
            if p.is_dir() {
                if depth < 4 {
                    walk(root, &p, depth + 1, out);
                }
            } else if is_chemistry_file(&p) && std::fs::metadata(&p).map(|m| m.len() <= 200 << 20).unwrap_or(false) {
                let Ok(bytes) = std::fs::read(&p) else { continue };
                let rel = p.strip_prefix(root).unwrap_or(&p).components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
                out.push(FolderFile { path: rel, text: String::from_utf8_lossy(&bytes).into_owned() });
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, 0, &mut out);
    out
}

fn folder_at(dir: PathBuf) -> Folder {
    let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Folder".into());
    let files = chemistry_files(&dir);
    Folder { dir: dir.to_string_lossy().into_owned(), name, files }
}

/// Ask for a folder and read its chemistry files. None if the user cancels.
#[tauri::command]
async fn open_folder(app: tauri::AppHandle) -> Option<Folder> {
    let picked = app.dialog().file().set_title("Open a folder of Gaussian files").blocking_pick_folder()?;
    let dir = picked.into_path().ok()?;
    tauri::async_runtime::spawn_blocking(move || folder_at(dir)).await.ok()
}

/// Read a folder again (after a script has written into it).
#[tauri::command]
async fn reread_folder(dir: String) -> Option<Folder> {
    tauri::async_runtime::spawn_blocking(move || folder_at(PathBuf::from(dir))).await.ok()
}

/// Ask for a Python script. None if the user cancels.
#[tauri::command]
async fn pick_script(app: tauri::AppHandle) -> Option<String> {
    let picked = app.dialog().file().set_title("Choose a ClaustoAPI script").add_filter("Python script", &["py"]).blocking_pick_file()?;
    Some(picked.into_path().ok()?.to_string_lossy().into_owned())
}

fn command(program: &str) -> std::process::Command {
    #[allow(unused_mut)]
    let mut c = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window flashing up
    }
    c
}

/// The user's Python 3: $CLAUSTO_PYTHON, else `py -3` (Windows launcher), `python3`, `python`.
fn find_python() -> Option<(Vec<String>, String)> {
    let mut candidates: Vec<Vec<String>> = Vec::new();
    if let Ok(p) = std::env::var("CLAUSTO_PYTHON") {
        candidates.push(vec![p]);
    }
    if cfg!(windows) {
        candidates.push(vec!["py".into(), "-3".into()]);
    }
    candidates.push(vec!["python3".into()]);
    candidates.push(vec!["python".into()]);
    candidates.into_iter().find_map(|argv| {
        let out = command(&argv[0]).args(&argv[1..]).arg("--version").output().ok()?;
        let v = String::from_utf8_lossy(if out.stdout.is_empty() { &out.stderr } else { &out.stdout }).trim().to_string();
        (out.status.success() && v.starts_with("Python 3")).then_some((argv, v))
    })
}

/// Where the bundled clausto_api package lives (its parent goes on PYTHONPATH).
fn python_lib(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app.path().resource_dir().ok()?.join("python");
    dir.join("clausto_api").join("__init__.py").is_file().then_some(dir)
}

#[derive(serde::Serialize)]
struct PythonInfo {
    version: Option<String>,
    templates: Vec<String>,
}

/// Which Python Clausto will use, and the built-in script templates.
#[tauri::command]
async fn python_info(app: tauri::AppHandle) -> PythonInfo {
    let templates = python_lib(&app)
        .and_then(|d| std::fs::read_dir(d.join("clausto_api").join("templates")).ok())
        .map(|rd| {
            let mut t: Vec<String> = rd
                .filter_map(|e| e.ok()?.path().file_stem()?.to_str().map(String::from))
                .filter(|n| !n.starts_with('_'))
                .collect();
            t.sort();
            t.dedup();
            t
        })
        .unwrap_or_default();
    let version = tauri::async_runtime::spawn_blocking(|| find_python().map(|(_, v)| v)).await.ok().flatten();
    PythonInfo { version, templates }
}

#[derive(serde::Serialize)]
struct ScriptRun {
    ok: bool,
    stdout: String,
    stderr: String,
}

/// Run `python -m clausto_api run <script> <folder>` with the package in `lib` on PYTHONPATH.
fn run_clausto(lib: &Path, script: &str, folder: &str) -> Result<ScriptRun, String> {
    let (argv, _) = find_python().ok_or("No Python 3 found. Install it from python.org (tick \"Add python.exe to PATH\"), then try again.")?;
    let sep = if cfg!(windows) { ";" } else { ":" };
    let path = match std::env::var("PYTHONPATH") {
        Ok(p) if !p.is_empty() => format!("{}{sep}{p}", lib.display()),
        _ => lib.display().to_string(),
    };
    let out = command(&argv[0])
        .args(&argv[1..])
        .args(["-m", "clausto_api", "run", script, folder])
        .env("PYTHONPATH", path)
        .env("PYTHONIOENCODING", "utf-8")
        .current_dir(folder)
        .output()
        .map_err(|e| format!("Could not start Python: {e}"))?;
    Ok(ScriptRun {
        ok: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

/// Run a ClaustoAPI script (a built-in template name or a .py path) over a folder, with the bundled package.
#[tauri::command]
async fn run_script(app: tauri::AppHandle, script: String, folder: String) -> Result<ScriptRun, String> {
    let lib = python_lib(&app).ok_or("The ClaustoAPI package is missing from this install.")?;
    tauri::async_runtime::spawn_blocking(move || run_clausto(&lib, &script, &folder)).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Windows and Linux pass double-clicked files as arguments
    let from_args: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).filter(|p| is_chemistry_file(p)).collect();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // reopen the window where it was, at the same size (or maximized)
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .manage(Opened(Mutex::new(from_args)))
        .manage(Unsaved::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !window.state::<Unsaved>().0.load(Ordering::Relaxed) {
                    return;
                }
                api.prevent_close();
                let w = window.clone();
                window
                    .dialog()
                    .message("Some open molecules have changes that are not saved. Close Clausto anyway?")
                    .title("Unsaved changes")
                    .kind(MessageDialogKind::Warning)
                    .buttons(MessageDialogButtons::OkCancelCustom("Close without saving".into(), "Cancel".into()))
                    .parent(window)
                    .show(move |close| {
                        if close {
                            let _ = w.destroy();
                        }
                    });
            }
        })
        .invoke_handler(tauri::generate_handler![set_document, show_in_folder, take_opened_files, save_file, install_claude_connector, open_claude_link, open_folder, reread_folder, pick_script, python_info, run_script])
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
    fn reads_chemistry_files_recursively() {
        let dir = std::env::temp_dir().join(format!("clausto-folder-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::create_dir_all(dir.join(".hidden")).unwrap();
        std::fs::write(dir.join("a.log"), "x").unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        std::fs::write(dir.join("sub").join("b.gjf"), "y").unwrap();
        std::fs::write(dir.join(".hidden").join("c.log"), "z").unwrap();
        let f: Vec<String> = chemistry_files(&dir).into_iter().map(|f| f.path).collect();
        assert_eq!(f, vec!["a.log", "sub/b.gjf"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn runs_a_template_over_a_folder() {
        if find_python().is_none() {
            eprintln!("no Python 3 here; skipping");
            return;
        }
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let dir = std::env::temp_dir().join(format!("clausto-run-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::copy(repo.join("packages/io/fixtures/water-opt-freq.log"), dir.join("water.log")).unwrap();
        let r = run_clausto(&repo.join("python"), "energies", dir.to_str().unwrap()).unwrap();
        assert!(r.ok, "{}", r.stderr);
        assert!(r.stdout.contains("RB3LYP") && r.stdout.contains("1 rows"), "{}", r.stdout);
        assert!(std::fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("energies-report")));
        std::fs::remove_dir_all(&dir).unwrap();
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
