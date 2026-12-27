//! A picture of the Board leaves Lotus: into Downloads, or onto the clipboard. The picture itself is drawn in the UI
//! (`board-export-paint.ts`).

use base64::Engine;
use std::io::Write;
use std::path::{Path, PathBuf};

fn bytes_of(data_base64: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(data_base64).map_err(|e| format!("The picture could not be read: {e}"))
}

/// The name of a drawing as a file name: nothing that walks out of the folder, or hides the file.
fn file_stem(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { ' ' } else { c }).collect();
    let words = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = words.trim_start_matches('.').chars().take(80).collect();
    let short = short.trim_matches([' ', '.']);
    if short.is_empty() { "Board".into() } else { short.into() }
}

/// Never over a file that is there: "Login form (1).png".
fn save_in(folder: &Path, name: &str, kind: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let kind = match kind {
        "png" | "svg" => kind,
        _ => return Err("Only PNG and SVG can be saved.".into()),
    };
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let stem = file_stem(name);
    for i in 0..1000 {
        let path = folder.join(if i == 0 { format!("{stem}.{kind}") } else { format!("{stem} ({i}).{kind}") });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(bytes) {
                    drop(file);
                    let _ = std::fs::remove_file(&path);
                    return Err(format!("The picture could not be saved: {e}"));
                }
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("The picture could not be saved: {e}")),
        }
    }
    Err("Downloads has too many files with this name.".into())
}

fn downloads() -> Result<PathBuf, String> {
    dirs::download_dir().ok_or_else(|| "This computer has no Downloads folder.".to_string())
}

/// Into Downloads. Answers with where it is.
pub fn save(name: &str, kind: &str, data_base64: &str) -> Result<String, String> {
    save_in(&downloads()?, name, kind, &bytes_of(data_base64)?).map(|path| path.to_string_lossy().into_owned())
}

/// The saved picture, selected in Finder. Only what is in Downloads.
pub fn show(path: &str) -> Result<(), String> {
    let path = Path::new(path);
    if path.parent() != Some(downloads()?.as_path()) {
        return Err("That is not a saved picture.".into());
    }
    if !path.exists() {
        return Err("The picture is no longer in Downloads.".into());
    }
    crate::codecanvas_note_assets::reveal_path(path, true)
}

/// A PNG onto the clipboard, as a picture.
pub fn copy(app: &tauri::AppHandle, data_base64: &str) -> Result<(), String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let bytes = bytes_of(data_base64)?;
    let image = tauri::image::Image::from_bytes(&bytes).map_err(|e| format!("The picture could not be read: {e}"))?;
    app.clipboard().write_image(&image).map_err(|e| format!("The picture could not be copied: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_stays_in_its_folder() {
        assert_eq!(file_stem("Login form, tablet"), "Login form, tablet");
        assert_eq!(file_stem("../../etc/passwd"), "etc passwd");
        assert_eq!(file_stem(".hidden\n"), "hidden");
        assert_eq!(file_stem("  /  "), "Board");
    }

    #[test]
    fn a_file_that_is_there_is_kept() {
        let folder = std::env::temp_dir().join(format!("lotus-board-export-{}", uuid::Uuid::new_v4()));
        let first = save_in(&folder, "Flow", "png", b"one").unwrap();
        let second = save_in(&folder, "Flow", "png", b"two").unwrap();
        assert_eq!(second.file_name().unwrap(), "Flow (1).png");
        assert_eq!((std::fs::read(first).unwrap(), std::fs::read(second).unwrap()), (b"one".to_vec(), b"two".to_vec()));
        assert!(save_in(&folder, "Flow", "sh", b"x").is_err());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_a_picture_in_downloads_is_shown() {
        assert!(show("/etc/hosts").is_err());
    }
}
