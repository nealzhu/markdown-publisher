mod files;
mod titlebar;

use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Emitter, RunEvent, WindowEvent,
};

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let action = |id: &str, label: &str, key: &str| {
        MenuItemBuilder::with_id(id, label)
            .accelerator(key)
            .build(app)
    };
    let application = SubmenuBuilder::new(app, "Markdown Publisher")
        .about(None)
        .separator()
        .item(&action("settings", "写作设置…", "Cmd+,")?)
        .separator()
        .hide()
        .hide_others()
        .separator()
        .item(&action("quit", "退出 Markdown Publisher", "Cmd+Q")?)
        .build()?;
    let file = SubmenuBuilder::new(app, "文件")
        .item(&action("new", "新建文档", "Cmd+N")?)
        .item(&action("open", "打开文件…", "Cmd+O")?)
        .item(&action("folder", "打开文件夹…", "Cmd+Shift+O")?)
        .separator()
        .item(&action("save", "保存", "Cmd+S")?)
        .item(&action("copyAs", "另存为…", "Cmd+Shift+S")?)
        .separator()
        .close_window_with_text("关闭窗口")
        .build()?;
    let edit = SubmenuBuilder::new(app, "编辑")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "视图")
        .item(&action("source", "源码", "Cmd+1")?)
        .item(&action("split", "分栏", "Cmd+2")?)
        .item(&action("preview", "预览", "Cmd+3")?)
        .separator()
        .item(&action("focus", "切换专注模式", "Cmd+Shift+F")?)
        .item(&action("metadata", "文档属性", "Cmd+Shift+I")?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "窗口").minimize().build()?;
    MenuBuilder::new(app)
        .items(&[&application, &file, &edit, &view, &window])
        .build()
}

#[tauri::command]
fn finish(app: AppHandle) {
    app.exit(0);
}

fn main() {
    let mut stop_observing = None;
    tauri::Builder::default()
        .manage(files::Access::default())
        .menu(menu)
        .on_menu_event(|app, event| {
            let _ = app.emit_to("main", "action", event.id().as_ref());
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("action", "quit");
            }
        })
        .invoke_handler(tauri::generate_handler![
            files::choose,
            files::release,
            files::list,
            files::read,
            files::reveal,
            files::save,
            files::save_new,
            #[cfg(debug_assertions)]
            titlebar::titlebar_metrics,
            finish
        ])
        .build(tauri::generate_context!())
        .expect("cannot start Markdown Publisher")
        .run(move |app, event| {
            if let RunEvent::Ready = event {
                stop_observing = titlebar::observe(app);
            } else if let RunEvent::Exit = event {
                if let Some(stop) = stop_observing.take() {
                    stop();
                }
            }
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
                let _ = app.emit_to("main", "action", "quit");
            }
        });
}
