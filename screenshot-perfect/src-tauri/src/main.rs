// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "macos")]
    unsafe {
        let pi: *mut objc2::runtime::AnyObject = objc2::msg_send![objc2::class!(NSProcessInfo), processInfo];
        if !pi.is_null() {
            let name: *mut objc2::runtime::AnyObject = objc2::msg_send![
                objc2::class!(NSString),
                stringWithUTF8String: b"Timetable Scheduler\0".as_ptr()
            ];
            let () = objc2::msg_send![pi, setProcessName: name];
        }
    }

    app_lib::run();
}
