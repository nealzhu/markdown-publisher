// AppKit sometimes restores its default button positions after a sheet, a
// sharing session or a style change, without a resize event for the web view.
use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2_app_kit::{
    NSViewFrameDidChangeNotification, NSWindow, NSWindowButton, NSWindowStyleMask,
};
use objc2_foundation::{NSNotification, NSNotificationCenter};
use std::ptr::NonNull;
use tauri::{AppHandle, Manager};

#[cfg(debug_assertions)]
fn zoom_center(window: &NSWindow) -> Option<(f64, f64)> {
    let button = window.standardWindowButton(NSWindowButton::ZoomButton)?;
    let rect = button.convertRect_toView(button.bounds(), None);
    Some((
        rect.origin.x + rect.size.width / 2.,
        window.frame().size.height - rect.origin.y - rect.size.height / 2.,
    ))
}

#[cfg(debug_assertions)]
#[tauri::command]
pub fn titlebar_metrics(
    window: tauri::Window,
    simulate_reset: Option<bool>,
) -> Result<(f64, f64, f64), String> {
    let ptr = window.ns_window().map_err(|e| e.to_string())?;
    // SAFETY: synchronous macOS command on the main thread, window retained by Tauri.
    let native = unsafe { &*ptr.cast::<NSWindow>() };
    let close = native
        .standardWindowButton(NSWindowButton::CloseButton)
        .ok_or("无法获取关闭按钮")?;
    if simulate_reset == Some(true) {
        // Exercise repeated AppKit frame resets in the isolated probe only.
        let dx = 9. - close.frame().origin.x;
        for id in [
            NSWindowButton::CloseButton,
            NSWindowButton::MiniaturizeButton,
            NSWindowButton::ZoomButton,
        ] {
            if let Some(button) = native.standardWindowButton(id) {
                let mut origin = button.frame().origin;
                origin.x += dx;
                button.setFrameOrigin(origin);
            }
        }
    }
    let (x, y) = zoom_center(native).ok_or("无法获取窗口按钮位置")?;
    Ok((x, y, close.frame().origin.x))
}

pub fn observe(app: &AppHandle) -> Option<impl FnOnce()> {
    let window = app.get_webview_window("main")?;
    let ptr = window.ns_window().ok()?;
    // SAFETY: the app's run callback runs on the main thread and owns this window.
    let native = unsafe { &*ptr.cast::<NSWindow>() };
    let inset = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == window.label())?
        .traffic_light_position
        .as_ref()?
        .x;
    let close = native.standardWindowButton(NSWindowButton::CloseButton)?;
    let previously_posted = close.postsFrameChangedNotifications();
    close.setPostsFrameChangedNotifications(true);
    let block = RcBlock::new(move |_: NonNull<NSNotification>| {
        // AppKit may move the button several times during layout. Check the final
        // position on the next main queue turn to avoid a recursive title change.
        let window = window.clone();
        DispatchQueue::main().exec_async(move || {
            let Ok(ptr) = window.ns_window() else { return };
            // SAFETY: the window is live and this runs on AppKit's main thread.
            let native = unsafe { &*ptr.cast::<NSWindow>() };
            if native.styleMask().contains(NSWindowStyleMask::FullScreen) || native.inLiveResize() {
                return;
            }
            let Some(button) = native.standardWindowButton(NSWindowButton::CloseButton) else {
                return;
            };
            // Tao reapplies trafficLightPosition when setting the title.
            if (button.frame().origin.x - inset).abs() > 0.5 {
                let _ = window.set_title(&native.title().to_string());
            }
        });
    });
    let center = NSNotificationCenter::defaultCenter();
    // SAFETY: AppKit delivers the matching window notification on the main thread.
    // The block captures only thread-safe values. Remove it when the app exits.
    let token = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSViewFrameDidChangeNotification),
            Some(&close),
            None,
            &block,
        )
    };
    Some(move || {
        // SAFETY: this token came from the same center above.
        unsafe { center.removeObserver(token.as_ref()) };
        close.setPostsFrameChangedNotifications(previously_posted);
    })
}
