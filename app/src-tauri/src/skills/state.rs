use super::catalog::{FoundSkill, Root};
use super::service::{hash, read_package, Snapshot};
use super::types::SkillOrigin;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::time::Duration;

const CURRENT_SCHEMA_VERSION: i64 = 1;

const SCHEMA_MIGRATION_V1_SQL: &str = "
    CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, origin TEXT NOT NULL, skill_id TEXT NOT NULL, file_path TEXT NOT NULL, revision TEXT NOT NULL, hash TEXT NOT NULL, full_read INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS metadata(skill_id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage_events(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, origin TEXT NOT NULL, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_receipts_lookup ON receipts(origin, skill_id, file_path, revision, full_read);
    CREATE INDEX IF NOT EXISTS idx_batches_origin ON batches(origin);
    PRAGMA user_version = 1;
";

fn read_user_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

fn ensure_schema(conn: &Connection) -> Result<(), String> {
    let version = read_user_version(conn)?;
    if version == CURRENT_SCHEMA_VERSION {
        return Ok(());
    }
    if version > CURRENT_SCHEMA_VERSION {
        return Err(format!(
            "unsupported skills index schema version: {version}"
        ));
    }

    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| e.to_string())?;
    let res = (|| -> Result<(), String> {
        let locked_version = read_user_version(conn)?;
        if locked_version == CURRENT_SCHEMA_VERSION {
            return Ok(());
        }
        if locked_version > CURRENT_SCHEMA_VERSION {
            return Err(format!(
                "unsupported skills index schema version: {locked_version}"
            ));
        }
        conn.execute_batch(SCHEMA_MIGRATION_V1_SQL)
            .map_err(|e| e.to_string())?;
        Ok(())
    })();

    match res {
        Ok(()) => conn.execute_batch("COMMIT;").map_err(|e| e.to_string()),
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK;");
            Err(e)
        }
    }
}

fn is_sqlite_busy_or_locked(err: &rusqlite::Error) -> bool {
    matches!(
        err,
        rusqlite::Error::SqliteFailure(e, _)
            if matches!(
                e.code,
                rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked
            )
    )
}

fn ensure_wal_mode(conn: &Connection) -> Result<(), String> {
    const MAX_ATTEMPTS: u32 = 20;
    let mut backoff_ms: u64 = 5;
    let mut last_mode: Option<String> = None;

    for attempt in 0..MAX_ATTEMPTS {
        match conn.query_row("PRAGMA journal_mode", [], |r| r.get::<_, String>(0)) {
            Ok(mode) if mode.eq_ignore_ascii_case("wal") => return Ok(()),
            Ok(mode) => last_mode = Some(mode),
            Err(e) if is_sqlite_busy_or_locked(&e) && attempt + 1 < MAX_ATTEMPTS => {}
            Err(e) => return Err(e.to_string()),
        }

        match conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get::<_, String>(0)) {
            Ok(mode) if mode.eq_ignore_ascii_case("wal") => return Ok(()),
            Ok(mode) => last_mode = Some(mode),
            Err(e) if is_sqlite_busy_or_locked(&e) && attempt + 1 < MAX_ATTEMPTS => {}
            Err(e) => return Err(e.to_string()),
        }

        if attempt + 1 < MAX_ATTEMPTS {
            let jitter = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| (d.subsec_nanos() as u64).wrapping_add((attempt as u64) * 7) % 7)
                .unwrap_or((attempt as u64) % 7);
            std::thread::sleep(Duration::from_millis(backoff_ms + jitter));
            backoff_ms = (backoff_ms * 2).min(80);
        }
    }

    Err(format!(
        "failed to enable SQLite WAL mode after {MAX_ATTEMPTS} attempts: got {}",
        last_mode.unwrap_or_else(|| "unknown".to_string())
    ))
}

/// An IMMEDIATE transaction is the single root's cross-process read/write gate.
/// Filesystem intents (not uncommitted SQLite rows) survive a killed process.
pub(super) struct RootGuard {
    pub root: Root,
    pub conn: Connection,
}

impl RootGuard {
    pub fn open(root: &Root) -> Result<Self, String> {
        super::validation::safe_chain(&root.path)?;
        let state = root.path.join(".state");
        super::validation::safe_chain(&state)?;
        std::fs::create_dir_all(&state).map_err(|e| e.to_string())?;
        let db = state.join("index.sqlite");
        let wal = state.join("index.sqlite-wal");
        let shm = state.join("index.sqlite-shm");
        super::validation::safe_chain(&db)?;
        super::validation::safe_chain(&wal)?;
        super::validation::safe_chain(&shm)?;
        let conn = Connection::open(&db).map_err(|e| e.to_string())?;
        conn.busy_timeout(Duration::from_secs(30))
            .map_err(|e| e.to_string())?;
        // WAL and synchronous pragmas must run outside any transaction.
        ensure_wal_mode(&conn)?;
        conn.execute_batch("PRAGMA synchronous=FULL;")
            .map_err(|e| e.to_string())?;
        ensure_schema(&conn)?;
        conn.execute_batch("BEGIN IMMEDIATE;")
            .map_err(|e| e.to_string())?;
        let guard = Self {
            root: root.clone(),
            conn,
        };
        super::transactions::recover(&guard)?;
        Ok(guard)
    }

    pub fn save_receipt(
        &self,
        id: &str,
        origin: &SkillOrigin,
        skill_id: &str,
        file_path: &str,
        revision: &str,
        file_hash: &str,
    ) -> Result<(), String> {
        self.conn.execute("INSERT INTO receipts(id,origin,skill_id,file_path,revision,hash,full_read) VALUES(?1,?2,?3,?4,?5,?6,1)", params![id, serde_json::to_string(origin).map_err(|e| e.to_string())?, skill_id, file_path, revision, file_hash]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn check_receipt(
        &self,
        origin: &SkillOrigin,
        skill_id: &str,
        file_path: &str,
        expected_hash: &str,
        id: &str,
        snapshot: &Snapshot,
    ) -> Result<(), String> {
        let row: Option<(String,String,String,String,String,bool)> = self.conn.query_row("SELECT origin,skill_id,file_path,revision,hash,full_read FROM receipts WHERE id=?1", [id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).optional().map_err(|e| e.to_string())?;
        let (saved_origin, saved_id, saved_path, revision, saved_hash, full_read) =
            row.ok_or("unknown complete read receipt")?;
        let original: SkillOrigin =
            serde_json::from_str(&saved_origin).map_err(|e| e.to_string())?;
        if &original != origin
            || saved_id != skill_id
            || saved_path != file_path
            || saved_hash != expected_hash
            || !full_read
        {
            return Err("complete read receipt does not match exact origin/target/hash".into());
        }
        let bytes = snapshot.get(file_path).ok_or("CAS target absent")?;
        if hash(bytes) != expected_hash || super::service::package_hash(snapshot) != revision {
            return Err("CAS conflict: content changed since complete read".into());
        }
        Ok(())
    }

    pub fn usage(
        &self,
        origin: &SkillOrigin,
        id: &str,
        revision: &str,
        kind: &str,
        evidence_ids: &[String],
    ) -> Result<SkillMetadata, String> {
        let key = super::catalog::identity(&[
            &serde_json::to_string(origin).map_err(|e| e.to_string())?,
            id,
            revision,
            kind,
            &serde_json::to_string(evidence_ids).map_err(|e| e.to_string())?,
        ]);
        let inserted = self
            .conn
            .execute("INSERT OR IGNORE INTO usage_events(id) VALUES(?1)", [key])
            .map_err(|e| e.to_string())?;
        let mut meta = self.metadata(id)?;
        if inserted > 0 {
            match kind {
                "viewed" => meta.usage.viewed += 1,
                "delivered" => meta.usage.delivered += 1,
                "used-with-evidence" => meta.usage.used_with_evidence += 1,
                _ => return Err("unknown usage kind".into()),
            }
            meta.usage.last_activity_at = Some(super::transactions::now());
            self.save_metadata(id, &meta)?;
        }
        Ok(meta)
    }

    pub fn metadata(&self, id: &str) -> Result<SkillMetadata, String> {
        let value: Option<String> = self
            .conn
            .query_row("SELECT value FROM metadata WHERE skill_id=?1", [id], |r| {
                r.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())?;
        value
            .map(|v| serde_json::from_str(&v).map_err(|e| e.to_string()))
            .unwrap_or_else(|| Ok(SkillMetadata::default()))
    }

    pub fn save_metadata(&self, id: &str, value: &SkillMetadata) -> Result<(), String> {
        self.conn.execute("INSERT INTO metadata(skill_id,value) VALUES(?1,?2) ON CONFLICT(skill_id) DO UPDATE SET value=excluded.value", params![id, serde_json::to_string(value).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn save_result(&self, value: &super::types::SkillMutationResult) -> Result<(), String> {
        self.conn.execute("INSERT INTO batches(id,origin,value) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET value=excluded.value", params![value.batch_id, serde_json::to_string(&value.origin).map_err(|e| e.to_string())?, serde_json::to_string(value).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn commit(&self) -> Result<(), String> {
        self.conn.execute_batch("COMMIT").map_err(|e| e.to_string())
    }
}

impl Drop for RootGuard {
    fn drop(&mut self) {
        let _ = self.conn.execute_batch("ROLLBACK");
    }
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub(super) struct SkillMetadata {
    pub auto_editable: bool,
    pub content_locked: bool,
    pub pinned: bool,
    pub usage: super::types::SkillUsage,
    pub archived: bool,
    pub entry: Option<super::types::SkillEntry>,
    pub imported_from: Option<String>,
    #[serde(default)]
    pub archive_batch_id: Option<String>,
}

pub(super) fn target_snapshot(found: &FoundSkill) -> Result<Snapshot, String> {
    read_package(&found.root.path.join(&found.relative_path))
}

pub(super) fn write_synced(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    super::validation::safe_chain(path)?;
    if let Some(parent) = path.parent() {
        super::validation::safe_chain(parent)?;
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEST_ID: AtomicU64 = AtomicU64::new(0);

    struct TempRoot {
        dir: PathBuf,
        root: Root,
    }

    impl TempRoot {
        fn new(label: &str) -> Self {
            let base = std::fs::canonicalize(std::env::temp_dir())
                .unwrap_or_else(|_| std::env::temp_dir());
            let unique = format!(
                "ugs-state-test-{label}-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed)
            );
            let dir = base.join(unique);
            std::fs::create_dir_all(&dir).unwrap();
            let root = Root {
                path: dir.clone(),
                scope: "project".into(),
                source: "ugs-project".into(),
                root_id: format!("root-{label}"),
            };
            Self { dir, root }
        }
    }

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn wal_mode_and_synchronous_full_are_enabled() {
        let temp = TempRoot::new("wal-sync");
        let guard = RootGuard::open(&temp.root).unwrap();

        let journal_mode: String = guard
            .conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_lowercase(), "wal");

        let synchronous: i64 = guard
            .conn
            .query_row("PRAGMA synchronous", [], |r| r.get(0))
            .unwrap();
        assert_eq!(synchronous, 2, "PRAGMA synchronous must be FULL (2)");

        let user_version: i64 = guard
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(user_version, CURRENT_SCHEMA_VERSION);

        guard.commit().unwrap();
    }

    #[test]
    fn explain_query_plan_uses_receipts_and_batches_indexes() {
        let temp = TempRoot::new("eqp-indexes");
        let guard = RootGuard::open(&temp.root).unwrap();

        guard
            .conn
            .execute(
                "INSERT INTO receipts(id, origin, skill_id, file_path, revision, hash, full_read) VALUES('r1', '{\"host_id\":\"local\"}', 's1', 'SKILL.md', 'rev1', 'h1', 1)",
                [],
            )
            .unwrap();
        guard
            .conn
            .execute(
                "INSERT INTO batches(id, origin, value) VALUES('b1', '{\"host_id\":\"local\"}', '{}')",
                [],
            )
            .unwrap();

        let mut receipts_stmt = guard
            .conn
            .prepare("EXPLAIN QUERY PLAN SELECT EXISTS(SELECT 1 FROM receipts WHERE origin=?1 AND skill_id=?2 AND file_path='SKILL.md' AND revision=?3 AND full_read=1)")
            .unwrap();
        let receipts_plan: Vec<String> = receipts_stmt
            .query_map(["{\"host_id\":\"local\"}", "s1", "rev1"], |r| r.get::<_, String>(3))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert!(
            receipts_plan
                .iter()
                .any(|d| d.contains("SEARCH") && d.contains("idx_receipts_lookup") && d.contains("INDEX")),
            "expected SEARCH with idx_receipts_lookup in query plan, got: {receipts_plan:?}"
        );
        drop(receipts_stmt);

        let mut batches_stmt = guard
            .conn
            .prepare("EXPLAIN QUERY PLAN SELECT value FROM batches WHERE origin=?1")
            .unwrap();
        let batches_plan: Vec<String> = batches_stmt
            .query_map(["{\"host_id\":\"local\"}"], |r| r.get::<_, String>(3))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert!(
            batches_plan
                .iter()
                .any(|d| d.contains("SEARCH") && d.contains("idx_batches_origin") && d.contains("INDEX")),
            "expected SEARCH with idx_batches_origin in query plan, got: {batches_plan:?}"
        );
        drop(batches_stmt);

        guard.commit().unwrap();
    }

    #[test]
    fn legacy_v0_schema_migrates_idempotently_and_preserves_data() {
        let temp = TempRoot::new("legacy-v0");
        let state_dir = temp.dir.join(".state");
        std::fs::create_dir_all(&state_dir).unwrap();
        let db_path = state_dir.join("index.sqlite");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE receipts(id TEXT PRIMARY KEY, origin TEXT NOT NULL, skill_id TEXT NOT NULL, file_path TEXT NOT NULL, revision TEXT NOT NULL, hash TEXT NOT NULL, full_read INTEGER NOT NULL);
                 CREATE TABLE metadata(skill_id TEXT PRIMARY KEY, value TEXT NOT NULL);
                 CREATE TABLE usage_events(id TEXT PRIMARY KEY);
                 CREATE TABLE batches(id TEXT PRIMARY KEY, origin TEXT NOT NULL, value TEXT NOT NULL);
                 INSERT INTO receipts(id, origin, skill_id, file_path, revision, hash, full_read) VALUES('legacy-r1', 'orig', 'sk1', 'SKILL.md', 'rev0', 'hash0', 1);
                 INSERT INTO batches(id, origin, value) VALUES('legacy-b1', 'orig', '{\"ok\":true}');",
            )
            .unwrap();
            let v: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(v, 0);
        }

        // First open migrates v0 -> v1
        {
            let guard = RootGuard::open(&temp.root).unwrap();
            let v: i64 = guard
                .conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(v, 1);

            let receipt_count: i64 = guard
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM receipts WHERE id='legacy-r1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(receipt_count, 1);

            let batch_count: i64 = guard
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM batches WHERE id='legacy-b1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(batch_count, 1);

            let idx_count: i64 = guard
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name IN ('idx_receipts_lookup', 'idx_batches_origin')",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(idx_count, 2);

            guard.commit().unwrap();
        }

        // Second open is idempotent (fast-path version == 1)
        {
            let guard = RootGuard::open(&temp.root).unwrap();
            let v: i64 = guard
                .conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(v, 1);
            let receipt_count: i64 = guard
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM receipts WHERE id='legacy-r1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(receipt_count, 1);
            guard.commit().unwrap();
        }
    }

    #[test]
    fn future_schema_version_fails_closed() {
        let temp = TempRoot::new("future-v2");
        let state_dir = temp.dir.join(".state");
        std::fs::create_dir_all(&state_dir).unwrap();
        let db_path = state_dir.join("index.sqlite");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch("PRAGMA user_version = 2;").unwrap();
        }

        let err = match RootGuard::open(&temp.root) {
            Ok(_) => panic!("expected RootGuard::open to fail on user_version = 2"),
            Err(e) => e,
        };
        assert!(
            err.contains("unsupported skills index schema version: 2"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn concurrent_root_guard_opens_succeed_without_lock_errors() {
        const ROUNDS: usize = 5;
        const THREADS: usize = 4;

        for round in 0..ROUNDS {
            let temp = TempRoot::new(&format!("concurrent-open-{round}"));
            let root = std::sync::Arc::new(temp.root.clone());
            let barrier = std::sync::Arc::new(std::sync::Barrier::new(THREADS));

            let handles: Vec<_> = (0..THREADS)
                .map(|i| {
                    let r = std::sync::Arc::clone(&root);
                    let b = std::sync::Arc::clone(&barrier);
                    std::thread::spawn(move || -> Result<(), String> {
                        b.wait();
                        let guard = RootGuard::open(&r)?;
                        guard
                            .conn
                            .execute(
                                "INSERT OR IGNORE INTO usage_events(id) VALUES(?1)",
                                [format!("ev-{round}-{i}")],
                            )
                            .map_err(|e| e.to_string())?;
                        guard.commit()?;
                        Ok(())
                    })
                })
                .collect();

            let results: Vec<_> = handles
                .into_iter()
                .map(|h| {
                    h.join()
                        .map_err(|_| "thread panicked".to_string())
                        .and_then(|r| r)
                })
                .collect();
            for res in results {
                res.unwrap();
            }

            let guard = RootGuard::open(&temp.root).unwrap();
            let count: i64 = guard
                .conn
                .query_row("SELECT COUNT(*) FROM usage_events", [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, THREADS as i64);
            guard.commit().unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn wal_and_shm_symlinks_are_rejected() {
        for sidecar in ["index.sqlite-wal", "index.sqlite-shm"] {
            let temp = TempRoot::new(&format!("symlink-{sidecar}"));
            let state_dir = temp.dir.join(".state");
            std::fs::create_dir_all(&state_dir).unwrap();
            let target = temp.dir.join("outside.txt");
            std::fs::write(&target, "dummy").unwrap();
            std::os::unix::fs::symlink(&target, state_dir.join(sidecar)).unwrap();

            let err = match RootGuard::open(&temp.root) {
                Ok(_) => panic!("expected symlinked {sidecar} to be rejected"),
                Err(e) => e,
            };
            assert!(
                err.contains("symlink/junction/reparse path rejected"),
                "unexpected error for {sidecar}: {err}"
            );
        }
    }
}
