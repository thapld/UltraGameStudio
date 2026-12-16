use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const LIST: &str = "list_project_files";
const SEARCH: &str = "search_project";
const READ: &str = "read_project_file";
const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone)]
pub(super) struct Project {
    root: PathBuf,
    engine: Option<PathBuf>,
}

impl Project {
    pub(super) fn new(root: PathBuf) -> Self {
        let engine = if root.join("Engine").exists() {
            None
        } else {
            crate::project_first_root_file_with_ext(&root, "uproject")
                .and_then(|project| crate::project_run::source_engine(&root, &project))
                .and_then(|path| path.canonicalize().ok())
        };
        Self { root, engine }
    }

    pub(super) fn root(&self) -> &Path {
        &self.root
    }

    pub(super) fn has_linked_engine(&self) -> bool {
        self.engine.is_some()
    }

    pub(super) fn linked_engine(&self) -> Option<&Path> {
        self.engine.as_deref()
    }

    fn resolve(&self, input: &str) -> Result<(&Path, PathBuf), String> {
        let input = crate::project_path_display(Path::new(input)).replace('\\', "/");
        let path = Path::new(&input);
        if path.is_absolute() {
            for root in self.engine.iter().chain(std::iter::once(&self.root)) {
                let display = crate::project_path_display(root);
                let mut components = path.components();
                if Path::new(&display).components().all(|base| {
                    components.next().is_some_and(|component| {
                        if cfg!(windows) {
                            component.as_os_str().eq_ignore_ascii_case(base.as_os_str())
                        } else {
                            component == base
                        }
                    })
                }) {
                    return resolve(root, &components.as_path().to_string_lossy())
                        .map(|path| (root.as_path(), path));
                }
            }
            return Err("Path is outside the allowed project read scope".into());
        }
        let mut components = path.components();
        let first = components.find(|part| *part != Component::CurDir);
        if let Some(engine) = self.engine.as_deref() {
            if matches!(first, Some(Component::Normal(name)) if name.eq_ignore_ascii_case("Engine")) {
                return resolve(engine, &components.as_path().to_string_lossy())
                    .map(|path| (engine, path));
            }
        }
        resolve(&self.root, &input).map(|path| (self.root.as_path(), path))
    }

    fn marker(&self, root: &Path, path: &Path) -> String {
        let relative = crate::project_relative_marker(root, path);
        if self.engine.as_deref() != Some(root) {
            relative
        } else if relative.is_empty() {
            "Engine".into()
        } else {
            format!("Engine/{relative}")
        }
    }
}

pub(super) fn definitions(protocol: super::ChatProtocol) -> Value {
    use super::ChatProtocol;
    let directory = json!({"type":"string", "description":"Relative or absolute directory inside the project; omit or use '.' for project root"});
    let tools = [
        (
            LIST,
            "List files and subdirectories under a project directory.",
            json!({"directory":directory, "offset":{"type":"integer","minimum":0}}),
            json!([]),
        ),
        (
            SEARCH,
            "Case-insensitive literal keyword search in the project, returning relative paths and line numbers.",
            json!({"directory":directory, "query":{"type":"string"}, "mode":{"type":"string","enum":["filename","content","both"],"description":"Search by filename, file contents, or both (default: both)"}}),
            json!(["query"]),
        ),
        (
            READ,
            "Read a project file by line range with line numbers. Supports relative or project-local absolute paths.",
            json!({"path":{"type":"string"}, "start_line":{"type":"integer","minimum":1}, "end_line":{"type":"integer","minimum":1}}),
            json!(["path"]),
        ),
    ];
    let declarations: Vec<_> = tools.into_iter().map(|(name, description, properties, required)| {
        let schema = json!({"type":"object", "properties":properties, "required":required, "additionalProperties":false});
        match protocol {
            ChatProtocol::Anthropic => json!({"name":name,"description":description,"input_schema":schema}),
            ChatProtocol::OpenAi => json!({"type":"function","function":{"name":name,"description":description,"parameters":schema}}),
            ChatProtocol::Gemini => json!({"name":name,"description":description,"parametersJsonSchema":schema}),
        }
    }).collect();
    if protocol == ChatProtocol::Gemini {
        json!([{"functionDeclarations":declarations}])
    } else {
        Value::Array(declarations)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListArgs {
    directory: Option<String>,
    offset: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SearchArgs {
    directory: Option<String>,
    query: String,
    #[serde(default)]
    mode: SearchMode,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum SearchMode {
    Filename,
    Content,
    #[default]
    Both,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadArgs {
    path: String,
    start_line: Option<usize>,
    end_line: Option<usize>,
}

pub(super) fn run(project: &Project, name: &str, args: Value) -> Result<Value, String> {
    fn parse<T: serde::de::DeserializeOwned>(args: Value) -> Result<T, String> {
        serde_json::from_value(args).map_err(|_| "Invalid tool arguments".into())
    }
    match name {
        LIST => list(project, parse(args)?),
        SEARCH => search(project, parse(args)?),
        READ => read(project, parse(args)?),
        _ => Err("Quick Chat only allows listing directories, searching the project, and reading files".into()),
    }
}

fn private_name(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".git" | ".svn" | ".hg"
    )
}

fn generated_directory(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "node_modules"
            | "target"
            | "binaries"
            | "deriveddatacache"
            | "intermediate"
            | "saved"
            | "library"
            | ".godot"
    )
}

fn redirected(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    metadata.is_symlink()
}

fn resolve(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let relative = relative.replace('\\', "/");
    if relative.len() > 4096 || relative.contains([':', '\0']) {
        return Err("Please use a relative path inside the project".into());
    }
    let mut path = root.to_path_buf();
    for component in Path::new(&relative).components() {
        if component == Component::CurDir {
            continue;
        }
        let Component::Normal(name) = component else {
            return Err("Please use a relative path inside the project".into());
        };
        let name_text = name.to_string_lossy();
        if private_name(&name_text) || name_text.ends_with(['.', ' ']) {
            return Err("Path is outside the allowed project read scope".into());
        }
        path.push(name);
        let metadata = fs::symlink_metadata(&path).map_err(|_| "Project path does not exist or is unreadable")?;
        if redirected(&metadata) {
            return Err("Project tools do not follow symlinks or directory junctions".into());
        }
    }
    let path = path.canonicalize().map_err(|_| "Project path does not exist or is unreadable")?;
    if !path.strip_prefix(root).ok().is_some_and(|relative| {
        relative
            .components()
            .all(|component| !private_name(&component.as_os_str().to_string_lossy()))
    }) {
        return Err("Path is outside the allowed project read scope".into());
    }
    Ok(path)
}

fn open_file(root: &Path, path: &Path) -> Option<File> {
    let before = fs::symlink_metadata(path).ok()?;
    if redirected(&before) || !before.is_file() {
        return None;
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || redirected(&metadata) {
        return None;
    }
    #[cfg(windows)]
    {
        use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, GetFinalPathNameByHandleW,
        };
        let handle = file.as_raw_handle();
        let mut info = std::mem::MaybeUninit::uninit();
        // SAFETY: the handle is live and both APIs receive writable output buffers.
        if unsafe { GetFileInformationByHandle(handle, info.as_mut_ptr()) } == 0
            || unsafe { info.assume_init() }.nNumberOfLinks != 1
        {
            return None;
        }
        let mut target = vec![0; 32768];
        let size = unsafe {
            GetFinalPathNameByHandleW(handle, target.as_mut_ptr(), target.len() as u32, 0)
        } as usize;
        if size == 0 || size >= target.len() {
            return None;
        }
        let opened = PathBuf::from(std::ffi::OsString::from_wide(&target[..size]));
        if opened != path || !opened.starts_with(root) {
            return None;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let resolved = path.canonicalize().ok()?;
        let current = fs::metadata(&resolved).ok()?;
        if resolved != path
            || !resolved.starts_with(root)
            || metadata.nlink() != 1
            || current.dev() != metadata.dev()
            || current.ino() != metadata.ino()
        {
            return None;
        }
    }
    Some(file)
}

fn text_sample(root: &Path, path: &Path, limit: usize) -> Option<(Option<String>, bool, usize)> {
    let mut bytes = Vec::new();
    open_file(root, path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    let truncated = bytes.len() > limit;
    bytes.truncate(limit);
    let size = bytes.len();
    let text = (crate::has_utf16_bom(&bytes) || !crate::probably_binary(&bytes))
        .then(|| crate::decode_preview_text(bytes))
        .flatten();
    Some((text, truncated, size))
}

fn entries(path: &Path) -> Result<impl Iterator<Item = (PathBuf, bool)>, String> {
    Ok(fs::read_dir(path)
        .map_err(|_| "Project directory does not exist or is unreadable")?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name();
            if private_name(name.to_str()?) {
                return None;
            }
            let metadata = fs::symlink_metadata(entry.path()).ok()?;
            (!redirected(&metadata) && (metadata.is_dir() || metadata.is_file()))
                .then(|| (entry.path(), metadata.is_dir()))
        }))
}

fn list(project: &Project, args: ListArgs) -> Result<Value, String> {
    let (root, dir) = project.resolve(args.directory.as_deref().unwrap_or("."))?;
    let offset = args.offset.unwrap_or(0);
    let engine = (dir == project.root && project.has_linked_engine()).then(|| ("Engine".into(), true));
    let files = entries(&dir)?.map(|(path, directory)| (project.marker(root, &path), directory));
    let mut items: Vec<_> = engine.into_iter().chain(files).take(25001).collect();
    let capped = items.len() > 25000;
    items.truncate(25000);
    items.sort_unstable();
    let page: Vec<_> = items.iter().skip(offset).take(100).map(|(path, directory)| {
        json!({"path":path, "directory":directory})
    }).collect();
    let next = offset.saturating_add(page.len());
    Ok(
        json!({"entries":page, "next_offset":(next < items.len()).then_some(next), "scan_truncated":capped}),
    )
}

fn read(project: &Project, args: ReadArgs) -> Result<Value, String> {
    let (root, path) = project.resolve(&args.path)?;
    let start = args.start_line.unwrap_or(1);
    let end = args.end_line.unwrap_or(start.saturating_add(199));
    if start == 0 || end < start {
        return Err("Invalid line number range".into());
    }
    let (Some(text), capped, _) = text_sample(root, &path, MAX_FILE_BYTES).ok_or("File is not readable")?
    else {
        return Err("File is not readable text".into());
    };
    let lines = text.lines().enumerate().skip(start - 1);
    let mut output = String::new();
    let mut next = None;
    let mut clipped_line = false;
    for (index, line) in lines {
        let number = index + 1;
        if number > end || number - start >= 200 || output.len() + 40 >= 12000 {
            next = Some(number);
            break;
        }
        let max = 12000 - output.len() - 40;
        clipped_line |= line.len() > max;
        output.push_str(&format!("{number}: {}\n", clip(line, max)));
    }
    Ok(
        json!({"path":project.marker(root, &path), "text":output,
        "next_line":next, "file_prefix_only":capped, "line_clipped":clipped_line}),
    )
}

fn clip(text: &str, max: usize) -> &str {
    let mut end = text.len().min(max);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn search(project: &Project, args: SearchArgs) -> Result<Value, String> {
    let query = args.query.trim().to_lowercase();
    if query.is_empty() || query.len() > 256 {
        return Err("Enter a search query between 1 and 256 bytes".into());
    }
    let (root, dir) = project.resolve(args.directory.as_deref().unwrap_or("."))?;
    let mut folders = VecDeque::new();
    if dir == project.root {
        if let Some(engine) = project.engine.as_deref() {
            folders.push_back((engine, engine.to_owned()));
        }
    }
    folders.push_front((root, dir));
    let mut hits = Vec::new();
    let mut visited = 0;
    let mut remaining = 32 * 1024 * 1024;
    let mut truncated = false;
    'search: while let Some((root, dir)) = folders.pop_front() {
        let relative = crate::project_relative_marker(root, &dir);
        let Ok(dir) = resolve(root, &relative) else {
            continue;
        };
        let Ok(entries) = entries(&dir) else { continue };
        for (path, directory) in entries {
            visited += 1;
            if visited > 25000 || remaining == 0 || hits.len() >= 40 {
                truncated = true;
                break 'search;
            }
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            if directory {
                if !generated_directory(&name) {
                    folders.push_back((root, path));
                }
                continue;
            }
            let relative = crate::project_relative_marker(root, &path);
            let marker = project.marker(root, &path);
            if !matches!(args.mode, SearchMode::Content) && name.to_lowercase().contains(&query) {
                hits.push(json!({"path":marker}));
            }
            if matches!(args.mode, SearchMode::Filename) {
                continue;
            }
            let Ok(path) = resolve(root, &relative) else {
                continue;
            };
            let Some((text, capped, size)) = text_sample(root, &path, remaining.min(256 * 1024))
            else {
                continue;
            };
            remaining -= size;
            let Some(text) = text else { continue };
            truncated |= capped;
            for (index, line) in text.lines().enumerate() {
                if hits.len() >= 40 {
                    truncated = true;
                    break 'search;
                }
                if line.to_lowercase().contains(&query) {
                    hits.push(json!({"path":marker, "line":index + 1, "text":clip(line, 240)}));
                }
            }
        }
    }
    Ok(json!({"matches":hits, "truncated":truncated}))
}
