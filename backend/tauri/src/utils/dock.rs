#[cfg(target_os = "macos")]
pub mod macos {
    use objc2::AnyThread as _;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSImage};
    use objc2_foundation::{MainThreadMarker, NSData};
    use std::cell::Cell;
    thread_local! {
        static MARK: Cell<MainThreadMarker> = Cell::new(MainThreadMarker::new().unwrap());
    }

    pub fn show_dock_icon() {
        let app = NSApplication::sharedApplication(MARK.get());
        app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
        unsafe {
            app.activate();
        }
    }

    pub fn hide_dock_icon() {
        let app = NSApplication::sharedApplication(MARK.get());
        app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
    }

    /// Shows the PNG `icon` as the application icon, in the Dock and the app
    /// switcher, or the bundled icon again when it is `None`. The previous
    /// icon stays when `icon` is not an image.
    ///
    /// Call it on the main thread, as AppKit requires.
    pub fn set_icon(icon: Option<&[u8]>) {
        let mtm = MainThreadMarker::new().expect("the application icon is set on the main thread");
        let image = match icon {
            Some(png) => {
                let Some(image) = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(png))
                else {
                    tracing::error!("cannot decode the application icon");
                    return;
                };
                Some(image)
            }
            None => None,
        };
        // SAFETY: `None` is what AppKit documents for restoring the bundled
        // icon, and the image outlives the call, which retains it.
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(image.as_deref()) };
    }
}
