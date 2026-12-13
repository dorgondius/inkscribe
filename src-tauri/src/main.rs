#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

const MAX_BACKUP_RETENTION: usize = 100;

#[derive(serde::Serialize)]
struct ProjectBackupList {
    backups: Vec<String>,
    missing: Vec<String>,
}

fn canonical_template_directory(directory: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(directory)
        .canonicalize()
        .map_err(|error| format!("Could not open the templates folder: {error}"))?;
    if !path.is_dir() {
        return Err("The selected templates path is not a folder.".to_string());
    }
    Ok(path)
}

fn is_final_draft_template(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("fdxt") || extension.eq_ignore_ascii_case("fdx")
        })
}

#[tauri::command]
fn list_final_draft_templates(directory: String) -> Result<Vec<String>, String> {
    let directory = canonical_template_directory(&directory)?;
    let mut files = Vec::new();
    for entry in fs::read_dir(&directory)
        .map_err(|error| format!("Could not scan the templates folder: {error}"))?
    {
        let entry =
            entry.map_err(|error| format!("Could not read the templates folder: {error}"))?;
        let path = entry.path();
        if path.is_file() && is_final_draft_template(&path) {
            if let Some(file_name) = path.file_name().and_then(|name| name.to_str()) {
                files.push(file_name.to_string());
            }
        }
    }
    files.sort_by_key(|file_name| file_name.to_lowercase());
    Ok(files)
}

#[tauri::command]
fn read_final_draft_template(directory: String, file_name: String) -> Result<String, String> {
    let directory = canonical_template_directory(&directory)?;
    let file_name_path = Path::new(&file_name);
    if file_name_path.components().count() != 1 || !is_final_draft_template(file_name_path) {
        return Err("The selected template file name is invalid.".to_string());
    }
    let file_path = directory
        .join(file_name_path)
        .canonicalize()
        .map_err(|error| format!("Could not open the template file: {error}"))?;
    if file_path.parent() != Some(directory.as_path()) || !file_path.is_file() {
        return Err(
            "The template file must be directly inside the selected templates folder.".to_string(),
        );
    }
    fs::read_to_string(file_path)
        .map_err(|error| format!("Could not read the Final Draft template: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_and_reads_only_direct_final_draft_template_files() {
        let directory = std::env::temp_dir().join(format!(
            "inkscribe-template-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock should be after the Unix epoch")
                .as_nanos()
        ));
        fs::create_dir_all(&directory).expect("test folder should be created");
        fs::write(directory.join("feature.FDXT"), "<FinalDraft />")
            .expect("template fixture should be written");
        fs::write(directory.join("sample.fdx"), "<FinalDraft />")
            .expect("script fixture should be written");
        fs::write(directory.join("ignore.txt"), "not a template")
            .expect("non-template fixture should be written");

        let directory_string = directory.to_string_lossy().into_owned();
        let listed = list_final_draft_templates(directory_string.clone());
        let template_contents =
            read_final_draft_template(directory_string, "feature.FDXT".to_string());
        let invalid_path = read_final_draft_template(
            directory.to_string_lossy().into_owned(),
            "..\\ignore.txt".to_string(),
        );
        fs::remove_dir_all(&directory).expect("test folder should be removed");

        assert_eq!(
            listed.expect("template scan should succeed"),
            vec!["feature.FDXT".to_string(), "sample.fdx".to_string()]
        );
        assert_eq!(
            template_contents.expect("template should be readable"),
            "<FinalDraft />"
        );
        assert!(invalid_path.is_err());
    }
}

fn backup_directory(
    app: &AppHandle,
    project_id: &str,
    project_name: &str,
    location: &str,
) -> Result<PathBuf, String> {
    let root = if location.is_empty() {
        app.path()
            .app_data_dir()
            .map_err(|error| format!("Could not find the app data directory: {error}"))?
            .join("backups")
    } else {
        PathBuf::from(location)
    };
    let mut hasher = DefaultHasher::new();
    project_id.hash(&mut hasher);
    let project_hash = format!("{:016x}", hasher.finish());
    let legacy_directory = root.join(&project_hash);
    let directory = root.join(format!(
        "{}-{project_hash}",
        readable_project_name(project_name)
    ));
    migrate_legacy_backups(&legacy_directory, &directory)?;
    migrate_named_backup_directories(&root, &project_hash, &directory)?;
    Ok(directory)
}

fn readable_project_name(project_id: &str) -> String {
    let name = if let Some(title) = project_id.strip_prefix("untitled:") {
        title
    } else {
        Path::new(project_id)
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("Project")
    };
    let mut readable = String::new();
    for character in name.chars() {
        if character.is_control()
            || matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            )
        {
            readable.push('_');
        } else {
            readable.push(character);
        }
        if readable.chars().count() >= 60 {
            break;
        }
    }
    let readable = readable.trim_matches([' ', '.']);
    if readable.is_empty() {
        "Project".to_string()
    } else {
        readable.to_string()
    }
}

fn readable_backup_name(timestamp_ms: u128) -> Option<String> {
    let days = i64::try_from(timestamp_ms / 86_400_000).ok()?;
    let millis_in_day = timestamp_ms % 86_400_000;

    let shifted_days = days.checked_add(719_468)?;
    let era = shifted_days / 146_097;
    let day_of_era = shifted_days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_part = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_part + 2) / 5 + 1;
    let month = month_part + if month_part < 10 { 3 } else { -9 };
    year += if month <= 2 { 1 } else { 0 };

    let hour = millis_in_day / 3_600_000;
    let minute = millis_in_day / 60_000 % 60;
    let second = millis_in_day / 1_000 % 60;
    let millisecond = millis_in_day % 1_000;
    Some(format!(
        "{year:04}-{month:02}-{day:02}_{hour:02}-{minute:02}-{second:02}.{millisecond:03}Z.json"
    ))
}

fn validate_backup_retention(value: usize) -> Result<usize, String> {
    if !(1..=MAX_BACKUP_RETENTION).contains(&value) {
        return Err(format!(
            "Backup retention must be between 1 and {MAX_BACKUP_RETENTION}."
        ));
    }
    Ok(value)
}

fn is_readable_backup_name(file_name: &str) -> bool {
    let Some(stem) = file_name.strip_suffix(".json") else {
        return false;
    };
    let bytes = stem.as_bytes();
    bytes.len() == 24
        && [4, 7, 13, 16].iter().all(|index| bytes[*index] == b'-')
        && bytes[10] == b'_'
        && bytes[19] == b'.'
        && bytes[23] == b'Z'
        && bytes.iter().enumerate().all(|(index, byte)| {
            [4, 7, 10, 13, 16, 19, 23].contains(&index) || byte.is_ascii_digit()
        })
}

fn is_backup_file_name(file_name: &str) -> bool {
    file_name
        .strip_suffix(".json")
        .is_some_and(|timestamp| timestamp.parse::<u128>().is_ok())
        || is_readable_backup_name(file_name)
}

fn migrate_named_backup_directories(
    root: &Path,
    project_hash: &str,
    destination: &Path,
) -> Result<(), String> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Could not scan the backup folder: {error}")),
    };
    let suffix = format!("-{project_hash}");
    for entry in entries {
        let entry = entry.map_err(|error| format!("Could not scan the backup folder: {error}"))?;
        let source = entry.path();
        if source != destination
            && source.is_dir()
            && entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.ends_with(&suffix))
        {
            migrate_legacy_backups(&source, destination)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod backup_tests {
    use super::*;

    #[test]
    fn validates_configurable_backup_retention() {
        assert_eq!(validate_backup_retention(1), Ok(1));
        assert_eq!(validate_backup_retention(MAX_BACKUP_RETENTION), Ok(MAX_BACKUP_RETENTION));
        assert!(validate_backup_retention(0).is_err());
        assert!(validate_backup_retention(MAX_BACKUP_RETENTION + 1).is_err());
    }

    #[test]
    fn backup_names_are_readable_and_path_safe() {
        assert_eq!(
            readable_backup_name(0).as_deref(),
            Some("1970-01-01_00-00-00.000Z.json")
        );
        assert_eq!(
            readable_project_name(r"C:\Scripts\My: Screenplay.fdx"),
            "My_ Screenplay"
        );
        assert_eq!(readable_project_name("untitled:A New Draft"), "A New Draft");
        assert!(is_readable_backup_name("2026-11-03_22-08-29.123Z.json"));
        assert!(!is_readable_backup_name("../2026-11-03_22-08-29.123Z.json"));
    }

    #[test]
    fn migrates_legacy_timestamp_files_into_readable_folder() {
        let root = std::env::temp_dir().join(format!(
            "inkscribe-backup-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock should be after the Unix epoch")
                .as_nanos()
        ));
        let legacy = root.join("0123456789abcdef");
        let readable = root.join("Draft-0123456789abcdef");
        fs::create_dir_all(&legacy).expect("legacy backup folder should be created");
        fs::write(legacy.join("0.json"), "snapshot")
            .expect("legacy backup fixture should be written");

        migrate_legacy_backups(&legacy, &readable).expect("backup migration should succeed");

        assert_eq!(
            fs::read_to_string(readable.join("1970-01-01_00-00-00.000Z.json"))
                .expect("migrated backup should be readable"),
            "snapshot"
        );
        assert!(!legacy.exists());
        fs::remove_dir_all(&root).expect("test folder should be removed");
    }

    #[test]
    fn migrates_backups_when_the_project_title_changes() {
        let root = std::env::temp_dir().join(format!(
            "inkscribe-backup-rename-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock should be after the Unix epoch")
                .as_nanos()
        ));
        let old_folder = root.join("Old Title-0123456789abcdef");
        let new_folder = root.join("New Title-0123456789abcdef");
        fs::create_dir_all(&old_folder).expect("old backup folder should be created");
        fs::write(old_folder.join("2026-11-03_22-08-29.123Z.json"), "snapshot")
            .expect("backup fixture should be written");

        migrate_named_backup_directories(&root, "0123456789abcdef", &new_folder)
            .expect("old project backup folder should migrate");

        assert_eq!(
            fs::read_to_string(new_folder.join("2026-11-03_22-08-29.123Z.json"))
                .expect("migrated backup should be readable"),
            "snapshot"
        );
        assert!(!old_folder.exists());
        fs::remove_dir_all(&root).expect("test folder should be removed");
    }
}

fn migrate_legacy_backups(legacy: &Path, readable: &Path) -> Result<(), String> {
    if legacy == readable || !legacy.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(readable)
        .map_err(|error| format!("Could not create the readable backup directory: {error}"))?;
    for entry in fs::read_dir(legacy)
        .map_err(|error| format!("Could not read the previous backup directory: {error}"))?
    {
        let entry =
            entry.map_err(|error| format!("Could not read a previous project backup: {error}"))?;
        if !entry
            .file_type()
            .map_err(|error| format!("Could not inspect a previous project backup: {error}"))?
            .is_file()
        {
            continue;
        }
        let Some(original_name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if !is_backup_file_name(&original_name) {
            continue;
        }
        let file_name = if original_name
            .strip_suffix(".json")
            .is_some_and(|timestamp| timestamp.parse::<u128>().is_ok())
        {
            readable_backup_name(
                original_name
                    .strip_suffix(".json")
                    .expect("backup extension was checked")
                    .parse::<u128>()
                    .expect("backup timestamp was checked"),
            )
            .ok_or_else(|| "Could not name a migrated project backup.".to_string())?
        } else {
            original_name
        };
        let mut destination = readable.join(&file_name);
        if destination.exists() {
            let mut timestamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|error| format!("Could not determine backup time: {error}"))?
                .as_millis();
            loop {
                let unique_name = readable_backup_name(timestamp)
                    .ok_or_else(|| "Could not name a migrated project backup.".to_string())?;
                destination = readable.join(unique_name);
                if !destination.exists() {
                    break;
                }
                timestamp += 1;
            }
        }
        fs::rename(entry.path(), destination)
            .map_err(|error| format!("Could not migrate a previous project backup: {error}"))?;
    }
    let _ = fs::remove_dir(legacy);
    Ok(())
}

#[tauri::command]
fn save_project_backup(
    app: AppHandle,
    project_id: String,
    project_name: String,
    location: String,
    contents: String,
    max_backups: usize,
) -> Result<(), String> {
    let max_backups = validate_backup_retention(max_backups)?;
    let directory = backup_directory(&app, &project_id, &project_name, &location)?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Could not create the backup directory: {error}"))?;
    let mut timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Could not determine backup time: {error}"))?
        .as_millis();
    let mut file_name = readable_backup_name(timestamp)
        .ok_or_else(|| "Could not name the project backup.".to_string())?;
    while directory.join(&file_name).exists() {
        timestamp += 1;
        file_name = readable_backup_name(timestamp)
            .ok_or_else(|| "Could not name the project backup.".to_string())?;
    }
    let path = directory.join(&file_name);
    let temporary_path = directory.join(format!(".{file_name}.tmp"));
    fs::write(&temporary_path, contents)
        .map_err(|error| format!("Could not write project backup: {error}"))?;
    fs::rename(&temporary_path, &path)
        .map_err(|error| format!("Could not finish saving project backup: {error}"))?;

    let mut backups = Vec::new();
    for entry in fs::read_dir(&directory)
        .map_err(|error| format!("Could not list project backups: {error}"))?
    {
        let entry =
            entry.map_err(|error| format!("Could not read the backup directory: {error}"))?;
        if entry
            .file_type()
            .map_err(|error| format!("Could not inspect a project backup: {error}"))?
            .is_file()
            && entry.file_name().to_str().is_some_and(is_backup_file_name)
        {
            backups.push(entry);
        }
    }
    backups.sort_by_key(|entry| entry.file_name());
    let remove_count = backups.len().saturating_sub(max_backups);
    for backup in backups.into_iter().take(remove_count) {
        fs::remove_file(backup.path())
            .map_err(|error| format!("Could not prune old project backup: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
fn list_project_backups(
    app: AppHandle,
    project_id: String,
    project_name: String,
    location: String,
) -> Result<ProjectBackupList, String> {
    let directory = backup_directory(&app, &project_id, &project_name, &location)?;
    let mut backups = Vec::new();
    let mut missing = Vec::new();
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ProjectBackupList { backups, missing });
        }
        Err(error) => return Err(format!("Could not list project backups: {error}")),
    };
    for entry in entries {
        let entry =
            entry.map_err(|error| format!("Could not read the backup directory: {error}"))?;
        let is_file = match entry.file_type() {
            Ok(file_type) => file_type.is_file(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let file_name = entry.file_name();
                if file_name.to_str().is_some_and(is_backup_file_name) {
                    missing.push(file_name.to_string_lossy().into_owned());
                }
                continue;
            }
            Err(error) => return Err(format!("Could not inspect a project backup: {error}")),
        };
        if is_file && entry.file_name().to_str().is_some_and(is_backup_file_name) {
            backups.push(entry.file_name().to_string_lossy().into_owned());
        }
    }
    backups.sort();
    backups.reverse();
    missing.sort();
    missing.dedup();
    Ok(ProjectBackupList { backups, missing })
}

#[tauri::command]
fn restore_project_backup(
    app: AppHandle,
    project_id: String,
    project_name: String,
    location: String,
    file_name: String,
) -> Result<String, String> {
    if !is_backup_file_name(&file_name) {
        return Err("The selected backup name is invalid.".to_string());
    }
    let directory = backup_directory(&app, &project_id, &project_name, &location)?;
    fs::read_to_string(directory.join(file_name)).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "The selected backup could not be found at this location.".to_string()
        } else {
            format!("Could not read the selected project backup: {error}")
        }
    })
}

#[tauri::command]
fn print_webview(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "Could not find the main window to print.".to_string())?;
        window
            .print()
            .map_err(|error| format!("Could not open the print dialog: {error}"))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Native webview printing is only available on macOS.".to_string())
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let window = app
                .get_webview_window("main")
                .expect("main window is configured");
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png"))
                .expect("application icon must be a valid PNG");
            window
                .set_icon(icon)
                .expect("could not set the main window icon");
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            save_project_backup,
            list_project_backups,
            restore_project_backup,
            list_final_draft_templates,
            read_final_draft_template,
            print_webview
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkscribe");
}
