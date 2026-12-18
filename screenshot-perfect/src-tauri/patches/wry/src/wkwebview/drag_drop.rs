// Copyright 2020-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

use std::{ffi::CStr, path::PathBuf};

use objc2::{
  runtime::{AnyObject, Bool, ProtocolObject},
  ClassType, DeclaredClass,
};
use objc2_app_kit::{
  NSDragOperation, NSDraggingInfo, NSPasteboardTypeFileURL, NSPasteboardURLReadingFileURLsOnlyKey,
};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSPoint, NSRect, NSString, NSURL};

use crate::DragDropEvent;

use super::WryWebView;

pub(crate) unsafe fn collect_paths(drag_info: &ProtocolObject<dyn NSDraggingInfo>) -> Vec<PathBuf> {
  let pb = drag_info.draggingPasteboard();
  let mut drag_drop_paths = Vec::new();

  // 1. Apple recommended API for macOS: readObjectsForClasses with NSPasteboardURLReadingFileURLsOnlyKey = true.
  // This explicitly instructs AppKit to extract file URLs and resolves file-id reference URLs without
  // searching for web URLs, avoiding the console warning:
  // "Couldn't get a copy of a URL-flavored data from the pasteboard. Looked for URLs on the pasteboard, but found none."
  let classes = NSArray::arrayWithObject(NSURL::class());
  let key = NSPasteboardURLReadingFileURLsOnlyKey;
  let val = NSNumber::numberWithBool(true);
  let options: Option<objc2::rc::Retained<NSDictionary<NSString, AnyObject>>> = unsafe {
    objc2::msg_send![objc2::class!(NSDictionary), dictionaryWithObject: &*val, forKey: key]
  };

  if let Some(options) = options {
    if let Some(objects) = pb.readObjectsForClasses_options(&classes, Some(&options)) {
      for obj in objects {
        if let Ok(url) = obj.downcast::<NSURL>() {
          if url.isFileURL() {
            if let Some(path) = url.path() {
              let path_str = CStr::from_ptr(path.UTF8String()).to_string_lossy();
              let p = PathBuf::from(path_str.into_owned());
              if !drag_drop_paths.contains(&p) {
                drag_drop_paths.push(p);
              }
            }
          }
        }
      }
    }
  }

  // 2. Direct inspection of pasteboard items for NSPasteboardTypeFileURL ("public.file-url").
  if drag_drop_paths.is_empty() {
    if let Some(items) = pb.pasteboardItems() {
      for item in items {
        if let Some(url_str) = item.stringForType(NSPasteboardTypeFileURL) {
          if let Some(url) = NSURL::URLWithString(&url_str) {
            if url.isFileURL() {
              if let Some(path) = url.path() {
                let path_str = CStr::from_ptr(path.UTF8String()).to_string_lossy();
                let p = PathBuf::from(path_str.into_owned());
                if !drag_drop_paths.contains(&p) {
                  drag_drop_paths.push(p);
                }
              }
            }
          }
        }
      }
    }
  }

  // 3. Fallback to top-level stringForType(NSPasteboardTypeFileURL)
  if drag_drop_paths.is_empty() {
    if let Some(url_str) = pb.stringForType(NSPasteboardTypeFileURL) {
      if let Some(url) = NSURL::URLWithString(&url_str) {
        if url.isFileURL() {
          if let Some(path) = url.path() {
            let path_str = CStr::from_ptr(path.UTF8String()).to_string_lossy();
            let p = PathBuf::from(path_str.into_owned());
            if !drag_drop_paths.contains(&p) {
              drag_drop_paths.push(p);
            }
          }
        }
      }
    }
  }

  drag_drop_paths
}


pub(crate) fn dragging_entered(
  this: &WryWebView,
  drag_info: &ProtocolObject<dyn NSDraggingInfo>,
) -> NSDragOperation {
  let paths = unsafe { collect_paths(drag_info) };
  let dl: NSPoint = drag_info.draggingLocation();
  let frame: NSRect = this.frame();
  let position = (dl.x as i32, (frame.size.height - dl.y) as i32);

  let listener = &this.ivars().drag_drop_handler;
  if !listener(DragDropEvent::Enter { paths, position }) {
    // Reject the Wry file drop (invoke the OS default behaviour)
    unsafe { objc2::msg_send![super(this), draggingEntered: drag_info] }
  } else {
    NSDragOperation::Copy
  }
}

pub(crate) fn dragging_updated(
  this: &WryWebView,
  drag_info: &ProtocolObject<dyn NSDraggingInfo>,
) -> NSDragOperation {
  let dl: NSPoint = drag_info.draggingLocation();
  let frame: NSRect = this.frame();
  let position = (dl.x as i32, (frame.size.height - dl.y) as i32);

  let listener = &this.ivars().drag_drop_handler;
  if !listener(DragDropEvent::Over { position }) {
    unsafe {
      let os_operation = objc2::msg_send![super(this), draggingUpdated: drag_info];
      if os_operation == NSDragOperation::None {
        // 0 will be returned for a drop on any arbitrary location on the webview.
        // We'll override that with NSDragOperationCopy.
        NSDragOperation::Copy
      } else {
        // A different NSDragOperation is returned when a file is hovered over something like
        // a <input type="file">, so we'll make sure to preserve that behaviour.
        os_operation
      }
    }
  } else {
    NSDragOperation::Copy
  }
}

pub(crate) fn perform_drag_operation(
  this: &WryWebView,
  drag_info: &ProtocolObject<dyn NSDraggingInfo>,
) -> Bool {
  let paths = unsafe { collect_paths(drag_info) };
  let dl: NSPoint = drag_info.draggingLocation();
  let frame: NSRect = this.frame();
  let position = (dl.x as i32, (frame.size.height - dl.y) as i32);

  let listener = &this.ivars().drag_drop_handler;
  if !listener(DragDropEvent::Drop { paths, position }) {
    // Reject the Wry drop (invoke the OS default behaviour)
    unsafe { objc2::msg_send![super(this), performDragOperation: drag_info] }
  } else {
    Bool::YES
  }
}

pub(crate) fn dragging_exited(this: &WryWebView, drag_info: &ProtocolObject<dyn NSDraggingInfo>) {
  let listener = &this.ivars().drag_drop_handler;
  if !listener(DragDropEvent::Leave) {
    // Reject the Wry drop (invoke the OS default behaviour)
    unsafe { objc2::msg_send![super(this), draggingExited: drag_info] }
  }
}
