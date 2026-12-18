use super::*;
use std::{fs, os::unix::fs::symlink};
use tempfile::tempdir;

fn granted(path: &Path, folder: bool) -> Arc<Grant> {
    let access = Access::default();
    let scope = access.grant(path, folder).unwrap();
    access.get(&scope.id).unwrap()
}

#[test]
fn utf8_roundtrip_and_mode() {
    let dir = tempdir().unwrap();
    let grant = granted(dir.path(), true);
    let name = "笔记.md";
    let original = "\u{feff}---\r\ntitle: hello # note\r\n---\r\n中文";
    let version = grant.save(name, original, None).unwrap();
    assert_eq!(grant.read(name).unwrap().content, original);
    let file = dir.path().join(name);
    fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
    let next = grant.save(name, "更新", Some(&version)).unwrap();
    assert_eq!(grant.read(name).unwrap().version, next);
    assert_eq!(fs::read_to_string(&file).unwrap(), "更新");
    assert_eq!(fs::metadata(&file).unwrap().mode() & 0o777, 0o640);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn scope_rejects_traversal_symlinks_and_unselected_siblings() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("root");
    fs::create_dir(&root).unwrap();
    fs::write(dir.path().join("outer.md"), "outside").unwrap();
    fs::write(root.join("a.md"), "inside").unwrap();
    fs::write(root.join("b.md"), "sibling").unwrap();
    symlink(dir.path(), root.join("link")).unwrap();
    symlink(dir.path().join("outer.md"), root.join("link.md")).unwrap();
    let grant = granted(&root, true);
    assert_eq!(grant.list("").unwrap().len(), 2);
    for path in [
        "../outer.md",
        "/outer.md",
        "link/outer.md",
        "link.md",
        "x.txt",
    ] {
        assert!(grant.read(path).is_err());
        assert!(grant.save(path, "bad", Some(&digest(b"outside"))).is_err());
    }
    let single = granted(&root.join("a.md"), false);
    assert!(single.list("").is_err());
    assert!(single.read("b.md").is_err());
    assert!(single.save("b.md", "bad", None).is_err());
    assert_eq!(
        fs::read_to_string(dir.path().join("outer.md")).unwrap(),
        "outside"
    );
}

#[test]
fn finder_targets_remain_inside_the_grant() {
    let root = tempdir().unwrap();
    let doc = root.path().join("one.md");
    fs::write(&doc, "one").unwrap();
    fs::create_dir(root.path().join("notes")).unwrap();
    symlink(&doc, root.path().join("alias.md")).unwrap();
    let group = granted(root.path(), true);
    assert_eq!(
        group.reveal_path("one.md", false).unwrap(),
        doc.canonicalize().unwrap()
    );
    assert!(group.reveal_path("", true).is_ok());
    assert!(group.reveal_path("notes", true).is_ok());
    assert!(group.reveal_path("..", true).is_err());
    assert!(group.reveal_path("alias.md", false).is_err());
    let single = granted(&doc, false);
    assert!(single.reveal_path("one.md", false).is_ok());
    assert!(single.reveal_path("", true).is_err());
    assert!(single.reveal_path("notes", true).is_err());
    assert!(single.reveal_path("other.md", false).is_err());
}

#[test]
fn no_overwrite_on_conflict_deletion_or_readonly() {
    let dir = tempdir().unwrap();
    let grant = granted(dir.path(), true);
    let path = dir.path().join("a.md");
    let version = grant.save("a.md", "old", None).unwrap();
    fs::write(&path, "new").unwrap();
    assert!(grant.save("a.md", "mine", None).is_err());
    assert!(grant.save("a.md", "mine", Some(&version)).is_err());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
    assert!(grant.save("a.md", "mine", Some(&digest(b"new"))).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    fs::remove_file(&path).unwrap();
    assert!(grant.save("a.md", "mine", Some(&version)).is_err());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn late_write_between_check_and_swap_is_restored() {
    let dir = tempdir().unwrap();
    let grant = granted(dir.path(), true);
    let version = grant.save("a.md", "old", None).unwrap();
    let mut pending = Pending::create(&grant.root).unwrap();
    pending.file.write_all(b"mine").unwrap();
    fs::write(dir.path().join("a.md"), "external").unwrap();
    assert!(pending.commit("a.md", Some(&version)).is_err());
    drop(pending);
    assert_eq!(grant.read("a.md").unwrap().content, "external");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn binary_and_invalid_utf8_stay_untouched() {
    let dir = tempdir().unwrap();
    let grant = granted(dir.path(), true);
    for bytes in [[0, 1], [0xff, 0xfe]] {
        fs::write(dir.path().join("test.md"), bytes).unwrap();
        assert!(grant.read("test.md").is_err());
    }
}

#[test]
fn file_picker_reuses_only_the_current_directory_grant() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("root");
    fs::create_dir_all(root.join("notes")).unwrap();
    let access = Access::default();
    let workspace = access.grant(&root, true).unwrap();
    let id = Some(workspace.id.as_str());
    let child = access
        .selected_file(&root.join("notes/new.md"), id)
        .unwrap();
    assert_eq!(child.id, workspace.id);
    assert_eq!(child.file.as_deref(), Some("notes/new.md"));
    let other = access
        .selected_file(&dir.path().join("private.md"), id)
        .unwrap();
    assert_ne!(other.id, workspace.id);
    assert!(access.get(&other.id).unwrap().list("").is_err());
    fs::rename(&root, dir.path().join("moved")).unwrap();
    fs::create_dir(&root).unwrap();
    assert!(access.selected_file(&root.join("new.md"), id).is_err());
}
