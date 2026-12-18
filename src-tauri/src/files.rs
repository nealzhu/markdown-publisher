// Each capability is created by a native picker. A file grant can never list its parent.
use rustix::fs::{
    open, openat, renameat_with, unlinkat, AtFlags, Dir, FileType, Mode, OFlags, RenameFlags,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
const LIMIT: u64 = 16 * 1024 * 1024;
const CONFLICT: &str = "磁盘文件已被修改或移走。当前编辑已保留，可另存为新文件或重新打开磁盘版本。";
const DENIED: &str = "文件不在已选择的范围内。";
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Default)]
pub struct Access(Mutex<HashMap<String, Arc<Grant>>>);

struct Grant {
    root: File,
    path: PathBuf,
    only: Option<String>,
}

#[derive(Serialize)]
pub struct Scope {
    id: String,
    name: String,
    file: Option<String>,
}
#[derive(Serialize)]
pub struct Entry {
    name: String,
    folder: bool,
}
#[derive(Serialize)]
pub struct Document {
    content: String,
    version: String,
}

fn markdown(name: &str) -> bool {
    matches!(
        name.rsplit_once('.')
            .map(|(_, ext)| ext.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "markdown" | "mdown")
    )
}

impl Access {
    fn grant(&self, path: &Path, folder: bool) -> Result<Scope> {
        let (root, only) = if folder {
            (path, None)
        } else {
            let name = path
                .file_name()
                .and_then(|v| v.to_str())
                .filter(|n| markdown(n))
                .ok_or("请选择 .md、.markdown 或 .mdown 文件。")?;
            (path.parent().ok_or(DENIED)?, Some(name.to_owned()))
        };
        let path = root.canonicalize().map_err(error)?;
        let root = open(
            &path,
            OFlags::DIRECTORY | OFlags::RDONLY | OFlags::NOFOLLOW_ANY | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .map_err(error)?;
        let id = Uuid::new_v4().to_string();
        let name = path
            .file_name()
            .unwrap_or(path.as_os_str())
            .to_string_lossy()
            .into_owned();
        let grant = Grant {
            root: root.into(),
            path,
            only: only.clone(),
        };
        self.0
            .lock()
            .map_err(error)?
            .insert(id.clone(), Arc::new(grant));
        Ok(Scope {
            id,
            name,
            file: only,
        })
    }
    // A file picked inside the active workspace should have one identity in the list,
    // whether selected through the system dialog or through the sidebar.
    fn selected_file(&self, path: &Path, workspace: Option<&str>) -> Result<Scope> {
        // macOS can return both /var and /private/var. Normalize the parent,
        // never the selected leaf (which may be new or a symbolic link).
        let canonical = path
            .parent()
            .ok_or(DENIED)?
            .canonicalize()
            .map_err(error)?
            .join(path.file_name().ok_or(DENIED)?);
        if let Some(id) = workspace {
            let grant = self.get(id)?;
            if grant.only.is_none() {
                if let Ok(relative) = canonical.strip_prefix(&grant.path) {
                    let name = relative.to_str().ok_or(DENIED)?;
                    let (dir, _) = grant.target(name)?;
                    let selected = path.parent().ok_or(DENIED)?.metadata().map_err(error)?;
                    let authorized = dir.metadata().map_err(error)?;
                    if (selected.dev(), selected.ino()) != (authorized.dev(), authorized.ino()) {
                        return Err("工作区路径已变化，请重新选择文件夹。".into());
                    }
                    return Ok(Scope {
                        id: id.to_owned(),
                        name: grant
                            .path
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                        file: Some(name.to_owned()),
                    });
                }
            }
        }
        self.grant(path, false)
    }

    fn get(&self, id: &str) -> Result<Arc<Grant>> {
        self.0
            .lock()
            .map_err(error)?
            .get(id)
            .cloned()
            .ok_or_else(|| DENIED.into())
    }
}

impl Grant {
    fn directory(&self, path: &Path) -> Result<File> {
        if !path.components().all(|p| matches!(p, Component::Normal(_))) {
            return Err(DENIED.into());
        }
        if path.as_os_str().is_empty() {
            return self.root.try_clone().map_err(error);
        }
        // macOS O_NOFOLLOW_ANY excludes symbolic links in intermediate components as well.
        openat(
            &self.root,
            path,
            OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW_ANY | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .map(File::from)
        .map_err(error)
    }
    fn list(&self, relative: &str) -> Result<Vec<Entry>> {
        if self.only.is_some() {
            return Err(DENIED.into());
        }
        let dir = self.directory(Path::new(relative))?;
        let mut items = vec![];
        for entry in Dir::read_from(&dir).map_err(error)? {
            let entry = entry.map_err(error)?;
            let Ok(name) = entry.file_name().to_str() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let folder = entry.file_type() == FileType::Directory;
            if folder || (entry.file_type() == FileType::RegularFile && markdown(name)) {
                items.push(Entry {
                    name: name.into(),
                    folder,
                });
            }
        }
        Ok(items)
    }
    fn target<'a>(&self, relative: &'a str) -> Result<(File, &'a str)> {
        if self.only.as_deref().is_some_and(|file| file != relative) {
            return Err(DENIED.into());
        }
        let path = Path::new(relative);
        let name = path
            .file_name()
            .and_then(|v| v.to_str())
            .filter(|n| markdown(n))
            .ok_or(DENIED)?;
        Ok((self.directory(path.parent().ok_or(DENIED)?)?, name))
    }
    fn read(&self, relative: &str) -> Result<Document> {
        let (dir, name) = self.target(relative)?;
        snapshot(&dir, name).map(|(doc, _)| doc)
    }
    fn reveal_path(&self, relative: &str, folder: bool) -> Result<PathBuf> {
        let selected = if folder {
            if self.only.is_some() {
                return Err(DENIED.into());
            }
            self.directory(Path::new(relative))?
        } else {
            let (dir, name) = self.target(relative)?;
            regular(&dir, name, OFlags::RDONLY)?
        };
        // The original pathname may have been replaced since the picker granted access.
        let path = self.path.join(relative);
        let current = std::fs::symlink_metadata(&path).map_err(error)?;
        let expected = selected.metadata().map_err(error)?;
        if (current.dev(), current.ino()) != (expected.dev(), expected.ino()) {
            return Err(DENIED.into());
        }
        Ok(path)
    }
    fn save(&self, relative: &str, content: &str, version: Option<&str>) -> Result<String> {
        if content.len() as u64 > LIMIT || content.contains('\0') {
            return Err("仅支持 16 MiB 以内的 UTF-8 文本。".into());
        }
        let (dir, name) = self.target(relative)?;
        let mut temp = Pending::create(&dir)?;
        temp.file.write_all(content.as_bytes()).map_err(error)?;
        if let Some(expected) = version {
            let (disk, mode) = snapshot(&dir, name).map_err(|_| CONFLICT.to_owned())?;
            if disk.version != expected {
                return Err(CONFLICT.into());
            }
            if mode & 0o222 == 0 {
                return Err("文件为只读，请另存为新文件。".into());
            }
            // Check actual write access, even if replacing the directory entry would succeed.
            regular(&dir, name, OFlags::WRONLY)?;
            temp.file
                .set_permissions(std::fs::Permissions::from_mode(mode & 0o777))
                .map_err(error)?;
        }
        temp.file.sync_all().map_err(error)?;
        temp.commit(name, version)?;
        Ok(digest(content.as_bytes()))
    }
}

fn regular(dir: &File, name: &str, access: OFlags) -> Result<File> {
    let fd = openat(
        dir,
        name,
        access | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK,
        Mode::empty(),
    )
    .map_err(error)?;
    let file = File::from(fd);
    if !file.metadata().map_err(error)?.is_file() {
        return Err(DENIED.into());
    }
    Ok(file)
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn snapshot(dir: &File, name: &str) -> Result<(Document, u32)> {
    let file = regular(dir, name, OFlags::RDONLY)?;
    let mode = file.metadata().map_err(error)?.mode();
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() as u64 > LIMIT || bytes.contains(&0) {
        return Err("仅支持 16 MiB 以内的 UTF-8 文本。".into());
    }
    let version = digest(&bytes);
    let content = String::from_utf8(bytes).map_err(|_| "文件不是 UTF-8，已停止打开。")?;
    Ok((Document { content, version }, mode))
}

struct Pending<'a> {
    dir: &'a File,
    name: String,
    file: File,
    cleanup: bool,
}

impl<'a> Pending<'a> {
    fn create(dir: &'a File) -> Result<Self> {
        let name = format!(".markdown-{}.tmp", Uuid::new_v4());
        let file = openat(
            dir,
            name.as_str(),
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC,
            Mode::RUSR | Mode::WUSR,
        )
        .map_err(error)?;
        Ok(Self {
            dir,
            name,
            file: file.into(),
            cleanup: true,
        })
    }
    fn commit(&mut self, name: &str, expected: Option<&str>) -> Result<()> {
        let source = self.name.as_str();
        let swap = || renameat_with(self.dir, source, self.dir, name, RenameFlags::EXCHANGE);
        if let Some(version) = expected {
            // Keep the displaced inode until we know it was the version the editor opened.
            swap().map_err(error)?;
            self.cleanup = false;
            if !snapshot(self.dir, source).is_ok_and(|(old, _)| old.version == version) {
                let same = |file: &File| -> io::Result<bool> {
                    Ok(file.metadata()?.ino() == self.file.metadata()?.ino())
                };
                if regular(self.dir, name, OFlags::RDONLY).is_ok_and(|f| same(&f).unwrap_or(false))
                    && swap().is_ok()
                {
                    self.cleanup = true;
                    return Err(CONFLICT.into());
                }
                return Err(format!(
                    "并发写入，无法自动恢复。原文件保留在同目录 {source}，请核对两个版本。"
                ));
            }
            self.cleanup = true;
        } else {
            renameat_with(self.dir, source, self.dir, name, RenameFlags::NOREPLACE).map_err(
                |e| {
                    if e == rustix::io::Errno::EXIST {
                        "同名文件已存在，请使用新文件名。".into()
                    } else {
                        error(e)
                    }
                },
            )?;
            self.cleanup = false;
        }
        Ok(())
    }
}
impl Drop for Pending<'_> {
    fn drop(&mut self) {
        if self.cleanup {
            let _ = unlinkat(self.dir, self.name.as_str(), AtFlags::empty());
        }
    }
}

#[tauri::command]
pub async fn choose(
    access: tauri::State<'_, Access>,
    folder: bool,
    workspace: Option<String>,
) -> Result<Option<Scope>> {
    let picker = rfd::AsyncFileDialog::new();
    let selected = if folder {
        picker.pick_folder().await
    } else {
        picker
            .add_filter("Markdown", &["md", "markdown", "mdown"])
            .pick_file()
            .await
    };
    selected
        .map(|f| {
            if folder {
                access.grant(f.path(), true)
            } else {
                access.selected_file(f.path(), workspace.as_deref())
            }
        })
        .transpose()
}
#[tauri::command]
pub fn release(access: tauri::State<Access>, id: String) -> Result<()> {
    access.0.lock().map_err(error)?.remove(&id);
    Ok(())
}
#[tauri::command]
pub async fn list(
    access: tauri::State<'_, Access>,
    id: String,
    path: String,
) -> Result<Vec<Entry>> {
    access.get(&id)?.list(&path)
}
#[tauri::command]
pub async fn read(access: tauri::State<'_, Access>, id: String, path: String) -> Result<Document> {
    access.get(&id)?.read(&path)
}
#[tauri::command]
pub async fn reveal(
    access: tauri::State<'_, Access>,
    id: String,
    path: String,
    folder: bool,
) -> Result<()> {
    let target = access.get(&id)?.reveal_path(&path, folder)?;
    let status = std::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(target)
        .status()
        .map_err(error)?;
    if !status.success() {
        return Err("无法在访达中显示该项目。".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn save(
    access: tauri::State<'_, Access>,
    id: String,
    path: String,
    content: String,
    version: String,
) -> Result<String> {
    access.get(&id)?.save(&path, &content, Some(&version))
}
#[tauri::command]
pub async fn save_new(
    access: tauri::State<'_, Access>,
    directory: Option<(String, String)>,
    name: String,
    content: String,
) -> Result<Option<(Scope, String)>> {
    let mut picker = rfd::AsyncFileDialog::new()
        .set_title("存储为新 Markdown 文件")
        .add_filter("Markdown", &["md", "markdown", "mdown"])
        .set_file_name(format!("{}.md", name.replace(['/', ':', '\0'], "-")));
    if let Some((id, path)) = &directory {
        let grant = access.get(id)?;
        if grant.only.is_none() && grant.directory(Path::new(path)).is_ok() {
            picker = picker.set_directory(grant.path.join(path));
        }
    }
    let Some(file) = picker.save_file().await else {
        return Ok(None);
    };
    let workspace = directory.as_ref().map(|(id, _)| id.as_str());
    let scope = access.selected_file(file.path(), workspace)?;
    let result = access
        .get(&scope.id)?
        .save(scope.file.as_deref().unwrap(), &content, None);
    if result.is_err() && workspace != Some(scope.id.as_str()) {
        access.0.lock().map_err(error)?.remove(&scope.id);
    }
    result.map(|version| Some((scope, version)))
}

#[cfg(test)]
#[path = "files_tests.rs"]
mod tests;
