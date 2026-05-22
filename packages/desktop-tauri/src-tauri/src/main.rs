use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;
use tauri::{AppHandle, Manager};

const RESOURCE_CLI_CANDIDATES: [&str; 8] = [
    "node-runtime/node_modules/@ai-platform-manager/cli/dist/index.js",
    "runtime/node-runtime/node_modules/@ai-platform-manager/cli/dist/index.js",
    "cli/index.js",
    "dist/index.js",
    "cli/dist/index.js",
    "resources/cli/index.js",
    "resources/dist/index.js",
    "resources/cli/dist/index.js",
];

fn resolve_workspace_root() -> Result<PathBuf, String> {
    if let Ok(value) = env::var("AIPM_WORKSPACE_ROOT") {
        return Ok(PathBuf::from(value));
    }

    let default_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");

    default_root.canonicalize().map_err(|error| {
        format!(
            "Unable to resolve workspace root from {}: {}",
            default_root.display(),
            error
        )
    })
}

fn normalize_path_for_match(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_lowercase()
}

fn resolve_execution_root_from_cli_script(cli_script: &Path) -> Option<PathBuf> {
    let normalized = normalize_path_for_match(cli_script);

    if normalized.contains("node_modules/@ai-platform-manager/cli/dist/index.js") {
        return cli_script.ancestors().nth(5).map(Path::to_path_buf);
    }

    let dist_dir = cli_script.parent()?;
    let cli_dir = dist_dir.parent()?;
    let packages_dir = cli_dir.parent()?;
    let root = packages_dir.parent()?;
    Some(root.to_path_buf())
}

fn discover_cli_script_from_resources(resource_dir: &Path) -> Option<PathBuf> {
    let mut queue = vec![(resource_dir.to_path_buf(), 0usize)];
    let mut visited = HashSet::<String>::new();
    let mut cursor = 0usize;

    while cursor < queue.len() {
        let (current_dir, depth) = {
            let (dir, depth) = &queue[cursor];
            (dir.clone(), *depth)
        };
        cursor += 1;

        if depth > 8 {
            continue;
        }

        let visit_key = normalize_path_for_match(&current_dir);
        if visited.contains(&visit_key) {
            continue;
        }
        visited.insert(visit_key);

        let entries = match fs::read_dir(&current_dir) {
            Ok(value) => value,
            Err(_) => continue,
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if entry.file_name() != "index.js" {
                    continue;
                }

                let normalized = normalize_path_for_match(&path);
                if normalized.contains("node_modules/@ai-platform-manager/cli/dist/index.js")
                    || normalized.ends_with("/cli/dist/index.js")
                    || normalized.ends_with("/dist/index.js")
                {
                    return Some(path);
                }

                continue;
            }

            if path.is_dir() && depth < 8 {
                queue.push((path, depth + 1));
            }
        }
    }

    None
}

fn resolve_cli_script(app: &AppHandle) -> Result<PathBuf, String> {
    let mut attempted = Vec::<PathBuf>::new();

    if let Ok(explicit) = env::var("AIPM_CLI_SCRIPT") {
        let explicit_path = PathBuf::from(explicit);
        attempted.push(explicit_path.clone());

        if explicit_path.exists() {
            return Ok(explicit_path);
        }
    }

    if let Ok(resource_dir) = app.path().resource_dir() {
        for relative_path in RESOURCE_CLI_CANDIDATES {
            let candidate = resource_dir.join(relative_path);
            attempted.push(candidate.clone());

            if candidate.exists() {
                return Ok(candidate);
            }
        }

        if let Some(discovered) = discover_cli_script_from_resources(&resource_dir) {
            return Ok(discovered);
        }
    }

    if let Ok(workspace_root) = resolve_workspace_root() {
        let workspace_candidate = workspace_root.join("packages/cli/dist/index.js");
        attempted.push(workspace_candidate.clone());

        if workspace_candidate.exists() {
            return Ok(workspace_candidate);
        }
    }

    Err(format!(
        "CLI build output not found. Please run `pnpm build:tauri-runtime` before Tauri build. Tried:\n{}",
        attempted
            .iter()
            .map(|path| format!("- {}", path.display()))
            .collect::<Vec<_>>()
            .join("\n")
    ))
}

fn collect_nvm_node_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::<PathBuf>::new();
    let home = match env::var("HOME") {
        Ok(value) => value,
        Err(_) => return candidates,
    };
    let versions_dir = PathBuf::from(home).join(".nvm/versions/node");
    let entries = match fs::read_dir(versions_dir) {
        Ok(items) => items,
        Err(_) => return candidates,
    };

    let mut version_directories = entries
        .filter_map(|entry| entry.ok().map(|item| item.path()))
        .filter(|path| path.is_dir())
        .collect::<Vec<_>>();

    version_directories.sort_by(|left, right| right.cmp(left));

    for version_dir in version_directories {
        let node_path = version_dir.join("bin/node");
        if node_path.exists() {
            candidates.push(node_path);
        }
    }

    candidates
}

fn resolve_node_runtime(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::<PathBuf>::new();
    let mut attempted = Vec::<String>::new();

    if let Ok(explicit) = env::var("AIPM_NODE_BIN") {
        candidates.push(PathBuf::from(explicit));
    }

    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("bin/node"));
        candidates.push(resource_dir.join("resources/bin/node"));
    }

    candidates.push(PathBuf::from("node"));
    candidates.push(PathBuf::from("/opt/homebrew/bin/node"));
    candidates.push(PathBuf::from("/usr/local/bin/node"));
    candidates.push(PathBuf::from("/usr/bin/node"));

    if let Ok(home) = env::var("HOME") {
        candidates.push(PathBuf::from(&home).join(".volta/bin/node"));
        candidates.push(PathBuf::from(home).join(".fnm/current/bin/node"));
    }

    candidates.extend(collect_nvm_node_candidates());

    for candidate in candidates {
        let display_path = candidate.display().to_string();
        let output = Command::new(&candidate).arg("--version").output();
        attempted.push(display_path);

        if let Ok(result) = output {
            if result.status.success() {
                return Ok(candidate);
            }
        }
    }

    Err(format!(
        "Unable to locate a usable Node.js runtime for Tauri bridge. Tried:\n{}",
        attempted
            .iter()
            .map(|item| format!("- {}", item))
            .collect::<Vec<_>>()
            .join("\n")
    ))
}

fn run_cli_json(app: &AppHandle, args: &[&str]) -> Result<Value, String> {
    let cli_script = resolve_cli_script(app)?;
    let node_bin = resolve_node_runtime(app)?;
    let workspace_root = resolve_execution_root_from_cli_script(&cli_script)
        .or_else(|| resolve_workspace_root().ok())
        .ok_or_else(|| "Unable to resolve workspace root for CLI execution.".to_string())?;

    let output = Command::new(&node_bin)
        .current_dir(&workspace_root)
        .arg(&cli_script)
        .args(args)
        .arg("--json")
        .output()
        .map_err(|error| {
            format!(
                "Failed to launch node CLI via {}: {}",
                node_bin.display(),
                error
            )
        })?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let details = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("CLI command failed: {}", details));
    }

    serde_json::from_str(&stdout).map_err(|error| {
        format!(
            "Invalid JSON output from CLI: {} | stdout: {}",
            error, stdout
        )
    })
}

#[tauri::command]
fn get_platforms(app: AppHandle) -> Result<Value, String> {
    run_cli_json(&app, &["platforms"])
}

#[tauri::command]
fn get_items(app: AppHandle, platform: String, kind: String) -> Result<Value, String> {
    run_cli_json(
        &app,
        &[
            "items",
            "--platform",
            platform.as_str(),
            "--kind",
            kind.as_str(),
        ],
    )
}

#[tauri::command]
fn get_config(app: AppHandle, platform: String) -> Result<Value, String> {
    run_cli_json(&app, &["config", "--platform", platform.as_str()])
}

#[tauri::command]
fn reveal_config(
    app: AppHandle,
    platform: String,
    key: String,
    origin_file: String,
) -> Result<Value, String> {
    run_cli_json(
        &app,
        &[
            "config-reveal",
            "--platform",
            platform.as_str(),
            "--key",
            key.as_str(),
            "--origin-file",
            origin_file.as_str(),
        ],
    )
}

#[tauri::command]
fn get_resource_stats(app: AppHandle, platform: String) -> Result<Value, String> {
    run_cli_json(&app, &["stats", "--platform", platform.as_str()])
}

#[tauri::command]
fn get_platform_snapshot(app: AppHandle, platform: String) -> Result<Value, String> {
    run_cli_json(&app, &["snapshot", "--platform", platform.as_str()])
}

#[tauri::command]
fn get_platform_health(app: AppHandle, platform: String) -> Result<Value, String> {
    run_cli_json(&app, &["health", "--platform", platform.as_str()])
}

#[tauri::command]
fn get_resource_graph(app: AppHandle, platform_id: String) -> Result<Value, String> {
    run_cli_json(&app, &["graph", "--platform", platform_id.as_str()])
}

#[tauri::command]
fn migration_plan(
    app: AppHandle,
    source_platform: String,
    target_platform: String,
    kind: String,
    item_id: String,
) -> Result<Value, String> {
    run_cli_json(
        &app,
        &[
            "migration-plan",
            "--source",
            source_platform.as_str(),
            "--target",
            target_platform.as_str(),
            "--kind",
            kind.as_str(),
            "--item",
            item_id.as_str(),
        ],
    )
}

#[tauri::command]
fn migration_apply(
    app: AppHandle,
    source_platform: String,
    target_platform: String,
    kind: String,
    item_id: String,
) -> Result<Value, String> {
    run_cli_json(
        &app,
        &[
            "migration-apply",
            "--source",
            source_platform.as_str(),
            "--target",
            target_platform.as_str(),
            "--kind",
            kind.as_str(),
            "--item",
            item_id.as_str(),
        ],
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_platforms,
            get_items,
            get_config,
            reveal_config,
            get_resource_stats,
            get_platform_snapshot,
            get_platform_health,
            get_resource_graph,
            migration_plan,
            migration_apply
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn main() {
    run();
}
