//! Open HeyClicky on the screen. One clear window covers the main screen,
//! above everything, ignoring the mouse. Hold ⌃⌥: the layer comes up and
//! the cursor draws. Circle something and let go: the area is pictured,
//! and the question (spoken while holding, or typed in the box) is
//! explained over it by the layer page, which the heyclicky server
//! serves. This process only does what a web page cannot: the panel, the
//! key, the cursor, the picture of the screen, and letting clicks through.
//!
//! Ported from Smart Jelly's look.rs (the same hold, circle and picture).
//!
//! The key is Control and Option held together (owner, 2026-12-18). A
//! shortcut API binds a key plus modifiers, and this pair has no key, so
//! the modifier events are watched directly, as Smart Jelly does: that is
//! why the app asks for Accessibility (without it only its own window's
//! keys are seen).

use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine as _;
use objc2::runtime::AnyObject;
use objc2::ClassType;
use objc2_app_kit::{NSColor, NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSPanel, NSPopUpMenuWindowLevel, NSScreen, NSWindowCollectionBehavior, NSWindowStyleMask, NSWorkspace};
use objc2_core_graphics::CGColor;
use objc2_foundation::MainThreadMarker;
use tauri::{AppHandle, Emitter, Manager};

pub const LABEL: &str = "look";
/// How long ⌃⌥ is held before the layer comes up (a shorter press is a
/// tap: it puts an explanation away).
const HOLD_MS: u64 = 350;

static HOLD: AtomicBool = AtomicBool::new(false);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static CIRCLING: AtomicBool = AtomicBool::new(false);
static BOARD_UP: AtomicBool = AtomicBool::new(false);
static WATCHING: AtomicBool = AtomicBool::new(false);
static POINTER_IN_CARD: AtomicBool = AtomicBool::new(false);
static CARD_RECT: Mutex<Option<(f64, f64, f64, f64)>> = Mutex::new(None);
static PATH: Mutex<Vec<(f64, f64)>> = Mutex::new(Vec::new());
static PRIMARY_W: Mutex<f64> = Mutex::new(0.0);
static PRIMARY_H: Mutex<f64> = Mutex::new(0.0);

/// `~/.heyclicky`, or HEYCLICKY_HOME: the same folder the server uses.
fn home() -> PathBuf {
    if let Ok(h) = std::env::var("HEYCLICKY_HOME") {
        if !h.trim().is_empty() {
            return PathBuf::from(h.trim());
        }
    }
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into())).join(".heyclicky")
}

/// Where the server is (HEYCLICKY_URL, from the command that started it).
fn server_url() -> String {
    std::env::var("HEYCLICKY_URL").ok().filter(|u| !u.trim().is_empty()).unwrap_or_else(|| "http://localhost:4477".into())
}

/// One line for the terminal and for `<home>/layer.log`.
fn log(text: &str) {
    println!("[look] {text}");
    let _ = std::fs::create_dir_all(home());
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(home().join("layer.log")) {
        use std::io::Write;
        let _ = writeln!(f, "{} [look] {text}", chrono_like_now());
    }
}

fn chrono_like_now() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("{}", secs)
}

objc2::define_class!(
    /// An NSPanel that can be the key window without a title bar: the
    /// question box needs keystrokes. Never main, never activating.
    #[unsafe(super(NSPanel))]
    #[thread_kind = objc2::MainThreadOnly]
    #[name = "JellyLookPanel"]
    struct KeyablePanel;

    impl KeyablePanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key_window(&self) -> bool {
            true
        }

        #[unsafe(method(canBecomeMainWindow))]
        fn can_become_main_window(&self) -> bool {
            false
        }
    }
);

const PANEL_BEHAVIOR: NSWindowCollectionBehavior = NSWindowCollectionBehavior(
    NSWindowCollectionBehavior::CanJoinAllSpaces.0 | NSWindowCollectionBehavior::FullScreenAuxiliary.0 | NSWindowCollectionBehavior::Stationary.0 | NSWindowCollectionBehavior::IgnoresCycle.0,
);

/// The Tauri window becomes a floating, non-activating, see-through panel
/// that can show above other apps without bringing this one forward.
fn convert_to_panel(window: &tauri::WebviewWindow) {
    let Ok(ptr) = window.ns_window() else {
        log("no NSWindow handle; the layer stays a plain window");
        return;
    };
    // SAFETY: the live NSWindow this Tauri window was just built with; the
    // subclass adds no instance variables, so the class swap is sound.
    let obj: &AnyObject = unsafe { &*ptr.cast::<AnyObject>() };
    unsafe { AnyObject::set_class(obj, KeyablePanel::class()) };
    let panel: &NSPanel = unsafe { &*ptr.cast::<NSPanel>() };
    panel.setStyleMask(panel.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    panel.setFloatingPanel(true);
    panel.setBecomesKeyOnlyIfNeeded(true);
    panel.setHidesOnDeactivate(false);
    panel.setWorksWhenModal(true);
    panel.setCollectionBehavior(PANEL_BEHAVIOR);
    panel.setLevel(NSPopUpMenuWindowLevel);
    panel.setHasShadow(false);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    if let Some(view) = panel.contentView() {
        view.setWantsLayer(true);
        if let Some(layer) = view.layer() {
            layer.setBackgroundColor(Some(&CGColor::new_generic_gray(0.0, 0.0)));
            layer.setOpaque(false);
        }
    }
    panel.setIgnoresMouseEvents(true);
}

fn panel(app: &AppHandle) -> Option<&'static NSPanel> {
    let w = app.get_webview_window(LABEL)?;
    let ptr = w.ns_window().ok()?;
    // SAFETY: the live panel backing the look window (converted at build).
    Some(unsafe { &*ptr.cast::<NSPanel>() })
}

/// Sizes the layer to the main (menu bar) screen.
fn install(app: &AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some(screen) = NSScreen::screens(mtm).firstObject() else { return };
    let f = screen.frame();
    *PRIMARY_W.lock().unwrap() = f.size.width;
    *PRIMARY_H.lock().unwrap() = f.size.height;
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.set_position(tauri::LogicalPosition::new(0.0, 0.0));
        let _ = w.set_size(tauri::LogicalSize::new(f.size.width, f.size.height));
    }
}

fn set_mouse(app: &AppHandle, takes: bool) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(p) = panel(&app2) {
            p.setIgnoresMouseEvents(!takes);
        }
    });
}

fn show(app: &AppHandle) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        install(&app2);
        if let Some(p) = panel(&app2) {
            p.orderFrontRegardless();
        }
    });
}

/// Puts the layer away and forgets the drawing.
fn clear(app: &AppHandle) {
    ACTIVE.store(false, Ordering::SeqCst);
    BOARD_UP.store(false, Ordering::SeqCst);
    CIRCLING.store(false, Ordering::SeqCst);
    *CARD_RECT.lock().unwrap() = None;
    let _ = app.emit("look-mode", serde_json::json!({ "mode": "idle" }));
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(p) = panel(&app2) {
            p.setIgnoresMouseEvents(true);
            p.orderOut(None);
        }
    });
}

/// The cursor, in layer points (top-left origin).
fn cursor() -> (f64, f64) {
    let loc = NSEvent::mouseLocation();
    let h = *PRIMARY_H.lock().unwrap();
    (loc.x, if h > 0.0 { h - loc.y } else { loc.y })
}

/// ⌃⌥ went down: after HOLD_MS still down, the layer comes up and the
/// cursor draws.
fn hold_started(app: &AppHandle) {
    if HOLD.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(HOLD_MS));
        if !HOLD.load(Ordering::SeqCst) {
            return;
        }
        ACTIVE.store(true, Ordering::SeqCst);
        CIRCLING.store(true, Ordering::SeqCst);
        *CARD_RECT.lock().unwrap() = None;
        PATH.lock().unwrap().clear();
        show(&app);
        // The layer never takes the mouse while circling: the cursor is
        // followed here, so the apps underneath keep every click.
        set_mouse(&app, false);
        let _ = app.emit("look-hold", serde_json::json!({}));
        log("circling");
        follow_cursor(app);
    });
}

/// While ⌃⌥ is held the cursor draws, button down or not. Each new point
/// goes to the layer.
fn follow_cursor(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = (f64::NAN, f64::NAN);
        while CIRCLING.load(Ordering::SeqCst) {
            let (x, y) = cursor();
            if last.0.is_nan() || (x - last.0).abs() + (y - last.1).abs() >= 2.0 {
                last = (x, y);
                PATH.lock().unwrap().push((x, y));
                let _ = app.emit("look-path", serde_json::json!({ "x": x, "y": y }));
            }
            std::thread::sleep(Duration::from_millis(16));
        }
    });
}

/// How far round its own middle a path goes, in radians.
fn swept(path: &[(f64, f64)], cx: f64, cy: f64) -> f64 {
    let mut total = 0.0;
    let mut last: Option<f64> = None;
    for &(x, y) in path {
        if (x - cx).hypot(y - cy) < 3.0 {
            continue;
        }
        let a = (y - cy).atan2(x - cx);
        if let Some(l) = last {
            let mut d = a - l;
            while d > std::f64::consts::PI {
                d -= 2.0 * std::f64::consts::PI;
            }
            while d < -std::f64::consts::PI {
                d += 2.0 * std::f64::consts::PI;
            }
            total += d;
        }
        last = Some(a);
    }
    total.abs()
}

/// A circle goes most of the way round; a move or an L does not.
const CIRCLE_SWEEP: f64 = 1.6 * std::f64::consts::PI;

/// The area the cursor went round, padded; None for a cursor that barely
/// moved or only moved somewhere without going round.
fn path_area(path: &[(f64, f64)]) -> Option<(f64, f64, f64, f64)> {
    if path.len() < 4 {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for &(x, y) in path {
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    if x1 - x0 < 24.0 || y1 - y0 < 24.0 {
        return None;
    }
    if swept(path, (x0 + x1) / 2.0, (y0 + y1) / 2.0) < CIRCLE_SWEEP {
        return None;
    }
    let pad = 8.0;
    let (x, y) = ((x0 - pad).max(0.0), (y0 - pad).max(0.0));
    Some((x, y, x1 + pad - x, y1 + pad - y))
}

/// ⌃⌥ came up. A tap puts an explanation away. A hold without a circle
/// leaves a board that is up, or hides the layer. A circle is handed to
/// the page, which pictures it and asks.
fn hold_ended(app: &AppHandle) {
    let was_held = HOLD.swap(false, Ordering::SeqCst);
    if !was_held {
        return;
    }
    if !CIRCLING.swap(false, Ordering::SeqCst) {
        // A tap (shorter than the hold): the drawing goes away.
        if ACTIVE.load(Ordering::SeqCst) {
            log("tap: the drawing is put away");
            clear(app);
        }
        return;
    }
    let path = PATH.lock().unwrap().clone();
    let area = path_area(&path);
    log(&format!("let go: {} point(s), {}", path.len(), if area.is_some() { "a circle" } else { "not a circle" }));
    match area {
        Some((x, y, w, h)) => {
            let _ = app.emit("look-release", serde_json::json!({ "area": { "x": x, "y": y, "w": w, "h": h } }));
            start_pointer_watch(app.clone());
        }
        None => {
            let _ = app.emit("look-release", serde_json::json!({ "area": null }));
            if BOARD_UP.load(Ordering::SeqCst) {
                start_pointer_watch(app.clone());
            } else {
                clear(app);
            }
        }
    }
}

/// The mouse goes through the layer everywhere except over the board and
/// the question box, so the apps underneath keep every other click.
fn start_pointer_watch(app: AppHandle) {
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        while ACTIVE.load(Ordering::SeqCst) && !CIRCLING.load(Ordering::SeqCst) {
            let rect = *CARD_RECT.lock().unwrap();
            let inside = rect.is_some_and(|(x, y, w, h)| {
                let (cx, cy) = cursor();
                cx >= x && cx <= x + w && cy >= y && cy <= y + h
            });
            if POINTER_IN_CARD.swap(inside, Ordering::SeqCst) != inside {
                set_mouse(&app, inside);
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        WATCHING.store(false, Ordering::SeqCst);
    });
}

fn front_app() -> String {
    objc2::rc::autoreleasepool(|_| NSWorkspace::sharedWorkspace().frontmostApplication().and_then(|a| a.localizedName()).map(|n| n.to_string())).unwrap_or_default()
}

#[derive(serde::Serialize)]
pub struct Picture {
    #[serde(rename = "jpegBase64")]
    jpeg_base64: String,
    width: u32,
    height: u32,
    app: String,
}

/// A picture of one area of the screen, JPEG, no wider than 1,600 pixels.
/// The page has already hidden its own drawing (mode "picturing").
#[tauri::command(async)]
fn look_picture(x: f64, y: f64, w: f64, h: f64) -> Result<Picture, String> {
    if w < 16.0 || h < 16.0 {
        return Err("too small".into());
    }
    if !objc2_core_graphics::CGPreflightScreenCaptureAccess() {
        objc2_core_graphics::CGRequestScreenCaptureAccess();
        return Err("Open HeyClicky needs Screen Recording to see that area: System Settings, Privacy & Security, Screen Recording. Then try again.".into());
    }
    let app = front_app();
    std::thread::sleep(Duration::from_millis(160));
    let dir = std::env::temp_dir().join(format!("heyclicky-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("area.jpg");
    let rect = format!("-R{},{},{},{}", x.round(), y.round(), w.round().max(8.0), h.round().max(8.0));
    let ok = Command::new("/usr/sbin/screencapture").args(["-x", "-t", "jpg", &rect]).arg(&path).status().map(|s| s.success()).unwrap_or(false);
    if !ok || !path.exists() {
        return Err("The picture could not be taken.".into());
    }
    let _ = Command::new("/usr/bin/sips").args(["-Z", "1600", "-s", "formatOptions", "75"]).arg(&path).output();
    let dims = Command::new("/usr/bin/sips").args(["-g", "pixelWidth", "-g", "pixelHeight"]).arg(&path).output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    let num = |key: &str| dims.lines().find(|l| l.contains(key)).and_then(|l| l.split(':').nth(1)).and_then(|v| v.trim().parse::<u32>().ok()).unwrap_or(0);
    let (width, height) = (num("pixelWidth"), num("pixelHeight"));
    let bytes = std::fs::read(&path).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&path);
    let bytes = bytes?;
    if bytes.len() < 1_000 || width == 0 || height == 0 {
        return Err("The picture came out empty.".into());
    }
    log(&format!("circled {w:.0}x{h:.0} in {app} ({} KB, {width}x{height})", bytes.len() / 1024));
    Ok(Picture { jpeg_base64: base64::engine::general_purpose::STANDARD.encode(bytes), width, height, app })
}

/// Where the board (or the question box) sits, so it can take the mouse.
#[tauri::command]
fn look_card_rect(x: f64, y: f64, w: f64, h: f64) {
    *CARD_RECT.lock().unwrap() = if w > 0.0 && h > 0.0 { Some((x, y, w, h)) } else { None };
}

/// A drawing is on the screen (true) or was closed (false).
#[tauri::command]
fn look_board(app: AppHandle, up: bool) {
    BOARD_UP.store(up, Ordering::SeqCst);
    if up {
        ACTIVE.store(true, Ordering::SeqCst);
        show(&app);
        start_pointer_watch(app.clone());
    }
}

/// The question box needs the keyboard (on), or is done with it (off).
#[tauri::command]
fn look_keys(app: AppHandle, on: bool) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(p) = panel(&app2) {
            if on {
                p.setIgnoresMouseEvents(false);
                p.makeKeyAndOrderFront(None);
            } else {
                p.setIgnoresMouseEvents(true);
            }
        }
    });
}

/// The close button, Esc, or nothing to show.
#[tauri::command]
fn look_close(app: AppHandle) {
    log("closed");
    clear(&app);
}

#[tauri::command]
fn look_log(text: String) {
    log(&text);
}

/// A self-test for the developer: a file `look-demo.txt` in the home
/// folder ("topic" or "x,y,w,h", then the question) runs one look a few
/// seconds after launch, with screenshots of the screen while it plays
/// (`look-demo/NN.jpg`). The file is removed as it is read.
fn demo_if_asked(app: &AppHandle) {
    let path = home().join("look-demo.txt");
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    let _ = std::fs::remove_file(&path);
    let mut lines = text.lines();
    let first = lines.next().unwrap_or("").trim().to_string();
    let question = lines.collect::<Vec<_>>().join(" ").trim().to_string();
    let nums: Vec<f64> = first.split(',').filter_map(|n| n.trim().parse().ok()).collect();
    // "sample board" or "sample 3d": a ready-made answer, no AI (the page
    // was opened with that sample, see run()).
    let topic = first == "topic" || first.starts_with("sample ");
    if (nums.len() != 4 && !topic) || question.is_empty() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8));
        log(&format!("self-test: {first} {question}"));
        // The pictures of the screen need Screen Recording; asked for here
        // so the system shows its prompt for this app.
        if !objc2_core_graphics::CGPreflightScreenCaptureAccess() {
            log("Screen Recording is not allowed for Open HeyClicky yet: the self-test pictures will be empty. Allow it in System Settings, Privacy & Security, Screen Recording.");
            objc2_core_graphics::CGRequestScreenCaptureAccess();
        }
        std::thread::spawn(|| {
            let dir = home().join("look-demo");
            let _ = std::fs::create_dir_all(&dir);
            for n in 0..70 {
                std::thread::sleep(Duration::from_millis(1_500));
                let _ = Command::new("/usr/sbin/screencapture").args(["-x", "-t", "jpg"]).arg(dir.join(format!("{n:02}.jpg"))).status();
            }
        });
        ACTIVE.store(true, Ordering::SeqCst);
        show(&app);
        let area = if topic { serde_json::Value::Null } else { serde_json::json!({ "x": nums[0], "y": nums[1], "w": nums[2], "h": nums[3] }) };
        let _ = app.emit("look-demo", serde_json::json!({ "question": question, "area": area }));
        start_pointer_watch(app.clone());
    });
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

/// Whether the chord is down right now (both, and nothing else).
static CHORD: AtomicBool = AtomicBool::new(false);

/// Control and Option, exactly: no Shift, no Command, no other key.
fn chord_in(event: &NSEvent) -> bool {
    let f = event.modifierFlags();
    f.contains(NSEventModifierFlags::Control) && f.contains(NSEventModifierFlags::Option) && !f.contains(NSEventModifierFlags::Shift) && !f.contains(NSEventModifierFlags::Command) && !f.contains(NSEventModifierFlags::Function)
}

fn on_key_event(event: &NSEvent, app: &AppHandle) {
    let kind = event.r#type();
    match kind {
        NSEventType::FlagsChanged => {
            let down = chord_in(event);
            if down && !CHORD.swap(true, Ordering::SeqCst) {
                hold_started(app);
            } else if !down && CHORD.swap(false, Ordering::SeqCst) {
                hold_ended(app);
            }
        }
        // A key with the chord (⌃⌥→ is somebody's shortcut): not a hold,
        // unless circling has already begun.
        NSEventType::KeyDown => {
            if CHORD.load(Ordering::SeqCst) && HOLD.load(Ordering::SeqCst) && !CIRCLING.load(Ordering::SeqCst) {
                HOLD.store(false, Ordering::SeqCst);
                CHORD.store(false, Ordering::SeqCst);
            }
        }
        _ => {}
    }
}

/// Watches the modifiers in every app (the global monitor, which needs
/// Accessibility) and in this app's own window (the local one, which the
/// global one is not allowed to see). Main thread only.
fn watch_chord(app: &AppHandle) {
    let mask = NSEventMask::FlagsChanged | NSEventMask::KeyDown;
    let global_app = app.clone();
    let global = block2::RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| {
        on_key_event(unsafe { event.as_ref() }, &global_app);
    });
    let global_token = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &global);
    let local_app = app.clone();
    let local = block2::RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| -> *mut NSEvent {
        on_key_event(unsafe { event.as_ref() }, &local_app);
        event.as_ptr()
    });
    let local_token = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &local) };
    let trusted = unsafe { AXIsProcessTrusted() };
    log(&format!("⌃⌥ is the key: hold it and circle (other apps watched: {}, own window: {}, Accessibility: {})", global_token.is_some(), local_token.is_some(), if trusted { "allowed" } else { "not allowed yet" }));
    if !trusted {
        // The system's own pane, so the person can switch it on; macOS only
        // delivers other apps' key events to a trusted app.
        log("Accessibility is needed to see the key being held in other apps: System Settings, Privacy & Security, Accessibility, then start again.");
        let _ = Command::new("/usr/bin/open").arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility").status();
    }
    // The monitors live for the life of the app.
    std::mem::forget(global_token);
    std::mem::forget(local_token);
    std::mem::forget(global);
    std::mem::forget(local);
}

pub fn run() {
    let started = Instant::now();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![look_picture, look_card_rect, look_board, look_keys, look_close, look_log])
        .setup(move |app| {
            // A background app: no Dock icon, never the active app.
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            // A self-test asking for a ready-made sample opens the page with it.
            let sample = std::fs::read_to_string(home().join("look-demo.txt")).ok().and_then(|t| t.lines().next().and_then(|l| l.trim().strip_prefix("sample ")).map(|k| k.trim().to_string()));
            let url = match sample {
                Some(k) if k == "board" || k == "3d" => format!("{}/layer.html?sample={k}", server_url().trim_end_matches('/')),
                _ => format!("{}/layer.html", server_url().trim_end_matches('/')),
            };
            let window = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::External(url.parse().expect("the server address is a URL")))
                .title("Open HeyClicky")
                .accept_first_mouse(true)
                .inner_size(1440.0, 900.0)
                .position(0.0, 0.0)
                .resizable(false)
                .decorations(false)
                .transparent(true)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .skip_taskbar(true)
                .focused(false)
                .visible(false)
                .build()?;
            convert_to_panel(&window);
            install(app.handle());
            watch_chord(app.handle());
            log(&format!("ready in {} ms: {url}; hold ⌃⌥ and circle", started.elapsed().as_millis()));
            // Whether the page reached the app (its IPC), said through the
            // server's log so a developer can see it from the terminal.
            let probe = window.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                let _ = probe.eval("fetch('/api/log',{method:'POST',headers:{'content-type':'application/json','x-heyclicky':'1'},body:JSON.stringify({text:'[layer] page up, ipc '+(window.__TAURI_INTERNALS__?'yes':'no')+', '+document.querySelectorAll('*').length+' elements'})})");
            });
            demo_if_asked(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Open HeyClicky could not start");
}
