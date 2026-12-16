use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const MAX_RESKIN_TEXT_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_RESKIN_BINARY_BYTES: usize = 24 * 1024 * 1024;
const RESKIN_DIR_NAME: &str = ".tami-reskin";

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn err_escape(msg: impl std::fmt::Display) -> String {
    format!("TAMI_RESKIN_FS_PATH_ESCAPE: {msg}")
}

fn err_symlink(msg: impl std::fmt::Display) -> String {
    format!("TAMI_RESKIN_FS_SYMLINK_BLOCKED: {msg}")
}

fn err_size(msg: impl std::fmt::Display) -> String {
    format!("TAMI_RESKIN_FS_SIZE_LIMIT: {msg}")
}

fn err_base64(msg: impl std::fmt::Display) -> String {
    format!("TAMI_RESKIN_FS_INVALID_BASE64: {msg}")
}

fn err_io(msg: impl std::fmt::Display) -> String {
    format!("TAMI_RESKIN_FS_IO: {msg}")
}

fn validate_root_dir(root_dir: &str) -> Result<PathBuf, String> {
    let trimmed = root_dir.trim();
    if trimmed.is_empty() || root_dir.contains('\0') {
        return Err(err_escape("root_dir must be a non-empty valid path"));
    }
    let path = Path::new(trimmed);
    for comp in path.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(err_escape("root_dir must not contain '..'"));
        }
    }
    Ok(path.to_path_buf())
}

fn parse_rel_segments(rel_path: &str, allow_empty: bool) -> Result<Vec<String>, String> {
    if rel_path.contains('\0') {
        return Err(err_escape("rel_path must not contain NUL bytes"));
    }
    if rel_path.starts_with('/') || rel_path.starts_with('\\') {
        return Err(err_escape("rel_path must be relative"));
    }
    let path = Path::new(rel_path);
    for comp in path.components() {
        match comp {
            Component::RootDir | Component::Prefix(_) | Component::ParentDir => {
                return Err(err_escape(
                    "rel_path must not contain root, prefix, or '..' components",
                ));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }

    let mut segments = Vec::new();
    for raw in rel_path.split(['/', '\\']) {
        if raw.is_empty() || raw == "." {
            continue;
        }
        if raw == ".." {
            return Err(err_escape("rel_path must not contain '..'"));
        }
        segments.push(raw.to_string());
    }

    if segments.is_empty() && !allow_empty {
        return Err(err_escape("rel_path must specify a file path"));
    }

    Ok(segments)
}

fn ensure_not_symlink(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(err_symlink(format!(
                    "symlink not allowed at {}",
                    path.display()
                )));
            }
            Ok(Some(meta))
        }
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err_io(format!(
            "failed to inspect {}: {err}",
            path.display()
        ))),
    }
}

fn resolve_canonical_base(
    root_path: &Path,
    create_if_missing: bool,
) -> Result<Option<PathBuf>, String> {
    match ensure_not_symlink(root_path)? {
        Some(meta) => {
            if !meta.is_dir() {
                return Err(err_io(format!(
                    "root_dir is not a directory: {}",
                    root_path.display()
                )));
            }
        }
        None => {
            if !create_if_missing {
                return Ok(None);
            }
            // Walk up to the nearest existing ancestor, verify it is not a
            // symlink, canonicalize it, and create missing leaf segments one by one.
            let mut probe = root_path.to_path_buf();
            let mut missing_segments = Vec::new();
            let existing_ancestor = loop {
                if let Some(meta) = ensure_not_symlink(&probe)? {
                    if !meta.is_dir() {
                        return Err(err_io(format!(
                            "root_dir ancestor is not a directory: {}",
                            probe.display()
                        )));
                    }
                    break probe;
                }
                let Some(file_name) = probe.file_name() else {
                    return Err(err_io(format!(
                        "no existing ancestor for root_dir {}",
                        root_path.display()
                    )));
                };
                missing_segments.push(file_name.to_os_string());
                if !probe.pop() {
                    return Err(err_io(format!(
                        "no existing ancestor for root_dir {}",
                        root_path.display()
                    )));
                }
            };

            let mut cur = fs::canonicalize(&existing_ancestor).map_err(|e| {
                err_io(format!(
                    "failed to canonicalize root_dir ancestor {}: {e}",
                    existing_ancestor.display()
                ))
            })?;
            missing_segments.reverse();
            for seg in missing_segments {
                cur.push(seg);
                match ensure_not_symlink(&cur)? {
                    Some(meta) => {
                        if !meta.is_dir() {
                            return Err(err_io(format!(
                                "root_dir segment is not a directory: {}",
                                cur.display()
                            )));
                        }
                    }
                    None => {
                        fs::create_dir(&cur).map_err(|e| {
                            err_io(format!(
                                "failed to create root_dir segment {}: {e}",
                                cur.display()
                            ))
                        })?;
                    }
                }
            }
        }
    }

    let canonical_root = fs::canonicalize(root_path).map_err(|e| {
        err_io(format!(
            "failed to canonicalize root_dir {}: {e}",
            root_path.display()
        ))
    })?;

    let base = canonical_root.join(RESKIN_DIR_NAME);
    match ensure_not_symlink(&base)? {
        Some(meta) => {
            if !meta.is_dir() {
                return Err(err_io(format!(
                    ".tami-reskin exists and is not a directory: {}",
                    base.display()
                )));
            }
        }
        None => {
            if !create_if_missing {
                return Ok(None);
            }
            fs::create_dir(&base).map_err(|e| {
                err_io(format!(
                    "failed to create .tami-reskin directory {}: {e}",
                    base.display()
                ))
            })?;
        }
    }

    let canonical_base = fs::canonicalize(&base).map_err(|e| {
        err_io(format!(
            "failed to canonicalize .tami-reskin {}: {e}",
            base.display()
        ))
    })?;
    Ok(Some(canonical_base))
}

fn resolve_dir_target(
    root_dir: &str,
    rel_path: &str,
    create_if_missing: bool,
) -> Result<Option<(PathBuf, PathBuf)>, String> {
    let root_path = validate_root_dir(root_dir)?;
    let segments = parse_rel_segments(rel_path, true)?;
    let Some(canonical_base) = resolve_canonical_base(&root_path, create_if_missing)? else {
        return Ok(None);
    };

    let mut cur = canonical_base.clone();
    for seg in &segments {
        cur = cur.join(seg);
        match ensure_not_symlink(&cur)? {
            Some(meta) => {
                if !meta.is_dir() {
                    return Err(err_io(format!(
                        "expected directory at {}",
                        cur.display()
                    )));
                }
            }
            None => {
                if !create_if_missing {
                    return Ok(None);
                }
                fs::create_dir(&cur).map_err(|e| {
                    err_io(format!("failed to create directory {}: {e}", cur.display()))
                })?;
            }
        }
    }

    let canonical_target = fs::canonicalize(&cur).map_err(|e| {
        err_io(format!(
            "failed to canonicalize directory {}: {e}",
            cur.display()
        ))
    })?;
    if !canonical_target.starts_with(&canonical_base) {
        return Err(err_escape("resolved directory escapes .tami-reskin"));
    }
    Ok(Some((canonical_base, canonical_target)))
}

fn resolve_file_target(
    root_dir: &str,
    rel_path: &str,
    create_parents: bool,
) -> Result<Option<(PathBuf, PathBuf)>, String> {
    let root_path = validate_root_dir(root_dir)?;
    let segments = parse_rel_segments(rel_path, false)?;
    let Some(canonical_base) = resolve_canonical_base(&root_path, create_parents)? else {
        return Ok(None);
    };

    let (parent_segs, file_seg) = segments.split_at(segments.len() - 1);
    let mut cur = canonical_base.clone();
    for seg in parent_segs {
        cur = cur.join(seg);
        match ensure_not_symlink(&cur)? {
            Some(meta) => {
                if !meta.is_dir() {
                    return Err(err_io(format!(
                        "expected directory at {}",
                        cur.display()
                    )));
                }
            }
            None => {
                if !create_parents {
                    return Ok(None);
                }
                fs::create_dir(&cur).map_err(|e| {
                    err_io(format!("failed to create directory {}: {e}", cur.display()))
                })?;
            }
        }
    }

    let canonical_parent = fs::canonicalize(&cur).map_err(|e| {
        err_io(format!(
            "failed to canonicalize parent {}: {e}",
            cur.display()
        ))
    })?;
    if !canonical_parent.starts_with(&canonical_base) {
        return Err(err_escape("resolved parent escapes .tami-reskin"));
    }

    let target = canonical_parent.join(&file_seg[0]);
    if let Some(meta) = ensure_not_symlink(&target)? {
        if meta.is_dir() {
            return Err(err_io(format!(
                "target path is a directory: {}",
                target.display()
            )));
        }
        let canonical_target = fs::canonicalize(&target).map_err(|e| {
            err_io(format!(
                "failed to canonicalize target {}: {e}",
                target.display()
            ))
        })?;
        if !canonical_target.starts_with(&canonical_base) {
            return Err(err_escape("resolved target escapes .tami-reskin"));
        }
    } else if !create_parents {
        return Ok(None);
    }

    Ok(Some((canonical_base, target)))
}

fn write_atomic_bytes(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| err_io("target path has no parent directory"))?;
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp_name = format!(".ugs-tmp-{pid}-{seq}");
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp_path, target)?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err_io(format!(
            "failed to atomically write {}: {err}",
            target.display()
        )));
    }
    Ok(())
}

pub fn mkdir_sync(root_dir: &str, rel_path: &str) -> Result<(), String> {
    resolve_dir_target(root_dir, rel_path, true)?;
    Ok(())
}

fn read_bounded_bytes(target: &Path, max_bytes: usize, kind: &str) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(target)
        .map_err(|e| err_io(format!("failed to stat {}: {e}", target.display())))?;
    if meta.file_type().is_symlink() {
        return Err(err_symlink(format!(
            "symlink not allowed at {}",
            target.display()
        )));
    }
    if meta.len() > max_bytes as u64 {
        return Err(err_size(format!(
            "{kind} file exceeds {max_bytes} byte limit ({} bytes)",
            meta.len()
        )));
    }
    let file = fs::File::open(target)
        .map_err(|e| err_io(format!("failed to open {kind} {}: {e}", target.display())))?;
    let mut buf = Vec::with_capacity(meta.len().min(max_bytes as u64) as usize);
    file.take((max_bytes + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|e| err_io(format!("failed to read {kind} {}: {e}", target.display())))?;
    if buf.len() > max_bytes {
        return Err(err_size(format!(
            "{kind} content exceeds {max_bytes} byte limit"
        )));
    }
    Ok(buf)
}

pub fn read_text_sync(root_dir: &str, rel_path: &str) -> Result<Option<String>, String> {
    let Some((_base, target)) = resolve_file_target(root_dir, rel_path, false)? else {
        return Ok(None);
    };
    let bytes = read_bounded_bytes(&target, MAX_RESKIN_TEXT_BYTES, "text")?;
    let content = String::from_utf8(bytes)
        .map_err(|e| err_io(format!("failed to decode text {}: {e}", target.display())))?;
    Ok(Some(content))
}

pub fn write_text_sync(root_dir: &str, rel_path: &str, content: &str) -> Result<(), String> {
    if content.len() > MAX_RESKIN_TEXT_BYTES {
        return Err(err_size(format!(
            "text payload exceeds {MAX_RESKIN_TEXT_BYTES} byte limit ({} bytes)",
            content.len()
        )));
    }
    let (_base, target) = resolve_file_target(root_dir, rel_path, true)?
        .ok_or_else(|| err_io("failed to resolve target path"))?;
    write_atomic_bytes(&target, content.as_bytes())
}

pub fn read_binary_sync(root_dir: &str, rel_path: &str) -> Result<Option<String>, String> {
    let Some((_base, target)) = resolve_file_target(root_dir, rel_path, false)? else {
        return Ok(None);
    };
    let bytes = read_bounded_bytes(&target, MAX_RESKIN_BINARY_BYTES, "binary")?;
    Ok(Some(BASE64_STANDARD.encode(&bytes)))
}

pub fn write_binary_sync(
    root_dir: &str,
    rel_path: &str,
    bytes_base64: &str,
) -> Result<usize, String> {
    let trimmed = bytes_base64.trim();
    let max_b64_len = ((MAX_RESKIN_BINARY_BYTES + 2) / 3) * 4;
    if trimmed.len() > max_b64_len {
        return Err(err_size(format!(
            "base64 payload exceeds {MAX_RESKIN_BINARY_BYTES} byte binary limit"
        )));
    }
    let decoded = BASE64_STANDARD
        .decode(trimmed)
        .map_err(|e| err_base64(format!("invalid base64 payload: {e}")))?;
    if decoded.len() > MAX_RESKIN_BINARY_BYTES {
        return Err(err_size(format!(
            "decoded binary exceeds {MAX_RESKIN_BINARY_BYTES} byte limit ({} bytes)",
            decoded.len()
        )));
    }
    let (_base, target) = resolve_file_target(root_dir, rel_path, true)?
        .ok_or_else(|| err_io("failed to resolve target path"))?;
    write_atomic_bytes(&target, &decoded)?;
    Ok(decoded.len())
}

#[tauri::command]
pub async fn tami_reskin_fs_mkdir(root_dir: String, rel_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || mkdir_sync(&root_dir, &rel_path))
        .await
        .map_err(|e| err_io(format!("blocking task failed: {e}")))?
}

#[tauri::command]
pub async fn tami_reskin_fs_read_text(
    root_dir: String,
    rel_path: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read_text_sync(&root_dir, &rel_path))
        .await
        .map_err(|e| err_io(format!("blocking task failed: {e}")))?
}

#[tauri::command]
pub async fn tami_reskin_fs_write_text(
    root_dir: String,
    rel_path: String,
    content: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_text_sync(&root_dir, &rel_path, &content))
        .await
        .map_err(|e| err_io(format!("blocking task failed: {e}")))?
}

#[tauri::command]
pub async fn tami_reskin_fs_read_binary(
    root_dir: String,
    rel_path: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read_binary_sync(&root_dir, &rel_path))
        .await
        .map_err(|e| err_io(format!("blocking task failed: {e}")))?
}

#[tauri::command]
pub async fn tami_reskin_fs_write_binary(
    root_dir: String,
    rel_path: String,
    bytes_base64: String,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_binary_sync(&root_dir, &rel_path, &bytes_base64)
    })
    .await
    .map_err(|e| err_io(format!("blocking task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ugs-tami-reskin-fs-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn happy_path_mkdir_text_and_binary_atomic_overwrite() {
        let root = make_temp_dir("happy");
        let root_str = root.to_str().unwrap();

        mkdir_sync(root_str, "").expect("mkdir root .tami-reskin");
        mkdir_sync(root_str, "originals/set-1").expect("mkdir nested");

        assert_eq!(
            read_text_sync(root_str, "manifest.json").expect("read missing text"),
            None
        );
        assert_eq!(
            read_binary_sync(root_str, "originals/set-1/icon.png").expect("read missing bin"),
            None
        );

        write_text_sync(root_str, "manifest.json", r#"{"version":1}"#).expect("write text");
        assert_eq!(
            read_text_sync(root_str, "manifest.json").expect("read text"),
            Some(r#"{"version":1}"#.to_string())
        );

        // Overwrite atomically
        write_text_sync(root_str, "manifest.json", r#"{"version":2}"#).expect("overwrite text");
        assert_eq!(
            read_text_sync(root_str, "manifest.json").expect("read overwritten text"),
            Some(r#"{"version":2}"#.to_string())
        );

        let raw_bytes: Vec<u8> = (0..255u8).collect();
        let b64 = BASE64_STANDARD.encode(&raw_bytes);
        let written =
            write_binary_sync(root_str, "originals/set-1/icon.png", &b64).expect("write binary");
        assert_eq!(written, raw_bytes.len());

        let read_b64 = read_binary_sync(root_str, "originals/set-1/icon.png")
            .expect("read binary")
            .expect("some binary");
        assert_eq!(read_b64, b64);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_path_traversal_absolute_and_nul() {
        let root = make_temp_dir("traversal");
        let root_str = root.to_str().unwrap();

        let cases = [
            "../secret.txt",
            "a/../../secret.txt",
            "/etc/passwd",
            "\\Windows\\System32\\cmd.exe",
            "foo\0bar.txt",
            "",
        ];
        for rel in cases {
            let err = read_text_sync(root_str, rel).unwrap_err();
            assert!(
                err.starts_with("TAMI_RESKIN_FS_PATH_ESCAPE:"),
                "expected PATH_ESCAPE for {rel:?}, got {err}"
            );
        }

        let err_root_parent = mkdir_sync("/tmp/../etc", "").unwrap_err();
        assert!(err_root_parent.starts_with("TAMI_RESKIN_FS_PATH_ESCAPE:"));

        let err_empty_root = mkdir_sync("   ", "").unwrap_err();
        assert!(err_empty_root.starts_with("TAMI_RESKIN_FS_PATH_ESCAPE:"));

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlink_escape_at_base_and_child_segments() {
        use std::os::unix::fs::symlink;

        let outside = make_temp_dir("outside");
        fs::write(outside.join("secret.txt"), "top-secret").expect("write outside");

        // Case 1: .tami-reskin itself is a symlink
        let root1 = make_temp_dir("sym-base");
        symlink(&outside, root1.join(".tami-reskin")).expect("symlink base");
        let err1 = read_text_sync(root1.to_str().unwrap(), "secret.txt").unwrap_err();
        assert!(
            err1.starts_with("TAMI_RESKIN_FS_SYMLINK_BLOCKED:"),
            "got: {err1}"
        );

        // Case 2: child segment inside .tami-reskin is a symlink
        let root2 = make_temp_dir("sym-child");
        mkdir_sync(root2.to_str().unwrap(), "").expect("mkdir base");
        symlink(&outside, root2.join(".tami-reskin").join("escape")).expect("symlink child");
        let err2 = write_text_sync(root2.to_str().unwrap(), "escape/pwn.txt", "x").unwrap_err();
        assert!(
            err2.starts_with("TAMI_RESKIN_FS_SYMLINK_BLOCKED:"),
            "got: {err2}"
        );

        // Case 3: non-existent root_dir has a symlinked ancestor (e.g. workspace/tami-reskin -> outside)
        let root3 = make_temp_dir("sym-ancestor");
        symlink(&outside, root3.join("tami-reskin")).expect("symlink ancestor");
        let nested_root = root3.join("tami-reskin").join("hero-clash");
        let err3 = mkdir_sync(nested_root.to_str().unwrap(), "").unwrap_err();
        assert!(
            err3.starts_with("TAMI_RESKIN_FS_SYMLINK_BLOCKED:"),
            "got: {err3}"
        );
        let err3_write =
            write_text_sync(nested_root.to_str().unwrap(), "manifest.json", "{}").unwrap_err();
        assert!(
            err3_write.starts_with("TAMI_RESKIN_FS_SYMLINK_BLOCKED:"),
            "got: {err3_write}"
        );
        assert!(
            !outside.join("hero-clash").exists(),
            "symlinked ancestor must not be traversed to create dirs outside"
        );

        // Case 4: symlinked target file inside .tami-reskin
        let root4 = make_temp_dir("sym-file");
        mkdir_sync(root4.to_str().unwrap(), "").expect("mkdir base");
        symlink(
            outside.join("secret.txt"),
            root4.join(".tami-reskin").join("leak.txt"),
        )
        .expect("symlink file");
        let err4_text = read_text_sync(root4.to_str().unwrap(), "leak.txt").unwrap_err();
        assert!(
            err4_text.starts_with("TAMI_RESKIN_FS_SYMLINK_BLOCKED:"),
            "got: {err4_text}"
        );
        let err4_bin = read_binary_sync(root4.to_str().unwrap(), "leak.txt").unwrap_err();
        assert!(
            err4_bin.starts_with("TAMI_RESKIN_FS_SYMLINK_BLOCKED:"),
            "got: {err4_bin}"
        );

        let _ = fs::remove_dir_all(&outside);
        let _ = fs::remove_dir_all(&root1);
        let _ = fs::remove_dir_all(&root2);
        let _ = fs::remove_dir_all(&root3);
        let _ = fs::remove_dir_all(&root4);
    }

    #[test]
    fn enforces_size_limits_and_invalid_base64() {
        let root = make_temp_dir("limits");
        let root_str = root.to_str().unwrap();

        let too_big_text = "a".repeat(MAX_RESKIN_TEXT_BYTES + 1);
        let err_text = write_text_sync(root_str, "big.json", &too_big_text).unwrap_err();
        assert!(err_text.starts_with("TAMI_RESKIN_FS_SIZE_LIMIT:"));

        let too_big_bin = vec![0u8; MAX_RESKIN_BINARY_BYTES + 1];
        let too_big_b64 = BASE64_STANDARD.encode(&too_big_bin);
        let err_bin = write_binary_sync(root_str, "big.png", &too_big_b64).unwrap_err();
        assert!(err_bin.starts_with("TAMI_RESKIN_FS_SIZE_LIMIT:"));

        let err_b64 = write_binary_sync(root_str, "bad.png", "not!valid!base64===").unwrap_err();
        assert!(err_b64.starts_with("TAMI_RESKIN_FS_INVALID_BASE64:"));

        // Read-side size limits
        mkdir_sync(root_str, "").expect("mkdir base");
        fs::write(root.join(".tami-reskin").join("oversize.json"), &too_big_text)
            .expect("write oversize text");
        let err_read_text = read_text_sync(root_str, "oversize.json").unwrap_err();
        assert!(err_read_text.starts_with("TAMI_RESKIN_FS_SIZE_LIMIT:"));

        fs::write(root.join(".tami-reskin").join("oversize.bin"), &too_big_bin)
            .expect("write oversize bin");
        let err_read_bin = read_binary_sync(root_str, "oversize.bin").unwrap_err();
        assert!(err_read_bin.starts_with("TAMI_RESKIN_FS_SIZE_LIMIT:"));

        let _ = fs::remove_dir_all(&root);
    }
}
