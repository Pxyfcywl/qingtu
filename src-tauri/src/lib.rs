mod store;
mod documents;
mod assets;
mod migration;
mod projects;
mod png;
#[cfg(test)]
mod tests;
#[cfg(all(test,windows))]
mod fault_tests;

use std::{path::PathBuf,sync::{atomic::{AtomicBool,Ordering},Mutex}};
use serde_json::{json,Value};
use store::{err,Result,Store};
use tauri::{Emitter,Manager};

pub struct AppState(pub Mutex<Store>,pub Mutex<Option<String>>,pub AtomicBool);
pub struct WidgetRegistry(pub Mutex<Vec<(String,String)>>);
const WIDGET_CSP:&str="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://www.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdn.tailwindcss.com https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; img-src data: blob: https:; font-src data: https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; connect-src 'none';";

#[cfg(windows)]
mod win_clipboard {
    use crate::store::{err, Result};
    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd: *mut core::ffi::c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn GetClipboardData(format: u32) -> *mut core::ffi::c_void;
        fn SetClipboardData(format: u32, mem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut core::ffi::c_void;
        fn GlobalFree(mem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
        fn GlobalLock(mem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
        fn GlobalUnlock(mem: *mut core::ffi::c_void) -> i32;
    }
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;
    pub fn read_text() -> Result<String> {
        unsafe {
            if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 { return Ok(String::new()); }
            if OpenClipboard(core::ptr::null_mut()) == 0 { return Err(err(std::io::Error::last_os_error())); }
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() { CloseClipboard(); return Ok(String::new()); }
            let ptr = GlobalLock(handle) as *const u16;
            if ptr.is_null() { CloseClipboard(); return Ok(String::new()); }
            let mut len = 0usize;
            while *ptr.add(len) != 0 { len += 1; }
            let text = String::from_utf16_lossy(core::slice::from_raw_parts(ptr, len));
            GlobalUnlock(handle);
            CloseClipboard();
            Ok(text)
        }
    }
    pub fn write_text(text: &str) -> Result<()> {
        let wide: Vec<u16> = text.encode_utf16().chain(core::iter::once(0)).collect();
        let bytes = wide.len() * 2;
        unsafe {
            if OpenClipboard(core::ptr::null_mut()) == 0 { return Err(err(std::io::Error::last_os_error())); }
            EmptyClipboard();
            let mem = GlobalAlloc(GMEM_MOVEABLE, bytes);
            if mem.is_null() { CloseClipboard(); return Err("剪贴板内存分配失败".into()); }
            let ptr = GlobalLock(mem) as *mut u16;
            if ptr.is_null() { GlobalFree(mem); CloseClipboard(); return Err("剪贴板锁定失败".into()); }
            core::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
            GlobalUnlock(mem);
            if SetClipboardData(CF_UNICODETEXT, mem).is_null() {
                GlobalFree(mem);
                CloseClipboard();
                return Err(err(std::io::Error::last_os_error()));
            }
            CloseClipboard();
            Ok(())
        }
    }
    const CF_DIB: u32 = 8;
    pub fn write_image(img: &image::DynamicImage) -> Result<()> {
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width(), rgba.height());
        if w == 0 || h == 0 { return Err("图片尺寸无效".into()); }
        let pixel_bytes = (w as usize) * (h as usize) * 4;
        let total = 40 + pixel_bytes;
        let mut dib = Vec::with_capacity(total);
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&(w as i32).to_le_bytes());
        dib.extend_from_slice(&(h as i32).to_le_bytes()); // bottom-up DIB
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&32u16.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
        dib.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
        dib.extend_from_slice(&0i32.to_le_bytes());
        dib.extend_from_slice(&0i32.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        let raw = rgba.as_raw();
        for y in (0..h as usize).rev() {
            let row = &raw[y * (w as usize) * 4..(y + 1) * (w as usize) * 4];
            for px in row.chunks_exact(4) {
                dib.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
            }
        }
        unsafe {
            if OpenClipboard(core::ptr::null_mut()) == 0 { return Err(err(std::io::Error::last_os_error())); }
            EmptyClipboard();
            let mem = GlobalAlloc(GMEM_MOVEABLE, dib.len());
            if mem.is_null() { CloseClipboard(); return Err("剪贴板内存分配失败".into()); }
            let ptr = GlobalLock(mem) as *mut u8;
            if ptr.is_null() { GlobalFree(mem); CloseClipboard(); return Err("剪贴板锁定失败".into()); }
            core::ptr::copy_nonoverlapping(dib.as_ptr(), ptr, dib.len());
            GlobalUnlock(mem);
            if SetClipboardData(CF_DIB, mem).is_null() {
                GlobalFree(mem);
                CloseClipboard();
                return Err(err(std::io::Error::last_os_error()));
            }
            CloseClipboard();
            Ok(())
        }
    }
}

#[cfg(target_os="macos")]
fn macos_write_png_to_clipboard(png_path:&std::path::Path)->Result<()> {
    let status=std::process::Command::new("/usr/bin/osascript")
        .arg("-e").arg("on run argv")
        .arg("-e").arg("set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)")
        .arg("-e").arg("end run")
        .arg(png_path.as_os_str())
        .status()
        .map_err(err)?;
    if !status.success() { return Err("写入图片到系统剪贴板失败".into()); }
    Ok(())
}

#[cfg(target_os="macos")]
fn macos_read_png_from_clipboard()->Option<Vec<u8>> {
    let temp=std::env::temp_dir().join(format!(".qingtu-clip-read-{}.png",uuid::Uuid::new_v4()));
    let status=std::process::Command::new("/usr/bin/osascript")
        .arg("-e").arg("on run argv")
        .arg("-e").arg("set pngData to the clipboard as «class PNGf»")
        .arg("-e").arg("set fp to open for access (POSIX file (item 1 of argv)) with write permission")
        .arg("-e").arg("set eof fp to 0")
        .arg("-e").arg("write pngData to fp")
        .arg("-e").arg("close access fp")
        .arg("-e").arg("end run")
        .arg(temp.as_os_str())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .ok()?;
    let bytes=if status.success() { std::fs::read(&temp).ok() } else { None };
    let _=std::fs::remove_file(&temp);
    bytes.filter(|b|!b.is_empty())
}

pub(crate) fn prepare_clipboard_png_path(path:&std::path::Path)->Result<(PathBuf,bool)> {
    if !path.is_file() { return Err("原图文件不存在".into()); }
    let is_png=path.extension().and_then(|s|s.to_str()).is_some_and(|ext|ext.eq_ignore_ascii_case("png"));
    if is_png {
        return Ok((path.to_path_buf(),false));
    }
    let decoded=image::ImageReader::open(path).map_err(err)?.with_guessed_format().map_err(err)?.decode().map_err(err)?;
    let temp=std::env::temp_dir().join(format!(".qingtu-clip-write-{}.png",uuid::Uuid::new_v4()));
    if let Err(e)=decoded.save_with_format(&temp,image::ImageFormat::Png).map_err(err) {
        let _=std::fs::remove_file(&temp);
        return Err(e);
    }
    Ok((temp,true))
}

#[tauri::command]
async fn copy_image_to_clipboard(app:tauri::AppHandle,id:String)->Result<()> {
    let path=task(app,move|s|s.asset_path(&id,false)).await?;
    tauri::async_runtime::spawn_blocking(move||->Result<()> {
        if !path.is_file() { return Err("原图文件不存在".into()); }
        #[cfg(target_os="macos")]
        {
            let (png_path,is_temp)=prepare_clipboard_png_path(&path)?;
            let copy_res=macos_write_png_to_clipboard(&png_path);
            if is_temp { let _=std::fs::remove_file(&png_path); }
            copy_res
        }
        #[cfg(windows)]
        {
            let decoded=image::ImageReader::open(&path).map_err(err)?.with_guessed_format().map_err(err)?.decode().map_err(err)?;
            win_clipboard::write_image(&decoded)
        }
        #[cfg(not(any(target_os="macos",windows)))]
        {
            let _=path;
            Err("当前平台暂不支持原生图片复制".into())
        }
    }).await.map_err(err)?
}

#[tauri::command]
async fn paste_system_clipboard_image(app:tauri::AppHandle)->Result<Option<Value>> {
    #[cfg(target_os="macos")]
    {
        let bytes=tauri::async_runtime::spawn_blocking(macos_read_png_from_clipboard).await.map_err(err)?;
        match bytes {
            Some(data)=>task(app,move|s|s.import_image_bytes(&data,"粘贴图片.png")).await.map(Some),
            None=>Ok(None),
        }
    }
    #[cfg(not(target_os="macos"))]
    {
        let _=app;
        Ok(None)
    }
}

#[tauri::command]
fn write_clipboard_text(text:String)->Result<()> {
    if text.len()>64_000_000 { return Err("复制内容过大".into()); }
    #[cfg(target_os="macos")]
    {
        use std::io::Write;
        use std::process::{Command,Stdio};
        let mut child=Command::new("/usr/bin/pbcopy")
            .env("LC_CTYPE","UTF-8")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(err)?;
        if let Some(mut stdin)=child.stdin.take() {
            stdin.write_all(text.as_bytes()).map_err(err)?;
        }
        let status=child.wait().map_err(err)?;
        if !status.success() { return Err("写入系统剪贴板失败".into()); }
        Ok(())
    }
    #[cfg(windows)]
    {
        win_clipboard::write_text(&text)
    }
    #[cfg(not(any(target_os="macos",windows)))]
    {
        let _=text;
        Err("当前平台请使用快捷键复制".into())
    }
}

#[tauri::command]
fn read_clipboard_text()->Result<String> {
    #[cfg(target_os="macos")]
    {
        use std::process::Command;
        let output=Command::new("/usr/bin/pbpaste")
            .env("LC_CTYPE","UTF-8")
            .output()
            .map_err(err)?;
        if !output.status.success() { return Err("读取系统剪贴板失败".into()); }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
    #[cfg(windows)]
    {
        win_clipboard::read_text()
    }
    #[cfg(not(any(target_os="macos",windows)))]
    {
        Err("当前平台请使用快捷键粘贴".into())
    }
}

#[tauri::command]
fn read_clipboard_html()->Result<String> {
    #[cfg(target_os="macos")]
    {
        use std::process::Command;
        let output=Command::new("/usr/bin/osascript")
            .arg("-l")
            .arg("JavaScript")
            .arg("-e")
            .arg("ObjC.import('AppKit'); const pb = $.NSPasteboard.generalPasteboard; const s = pb.stringForType('public.html'); s.isNil() ? '' : ObjC.unwrap(s)")
            .output()
            .map_err(err)?;
        if !output.status.success() { return Ok(String::new()); }
        let mut html=String::from_utf8_lossy(&output.stdout).into_owned();
        if html.ends_with('\n') { html.pop(); }
        Ok(html)
    }
    #[cfg(not(target_os="macos"))]
    {
        Ok(String::new())
    }
}

#[tauri::command]
fn stage_widget_html(app:tauri::AppHandle,id:String,html:String)->Result<()> {
    if id.is_empty()||id.len()>128||!id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_') {
        return Err("交互组件 ID 无效".into());
    }
    if html.len()>50_000_000 { return Err("单个交互组件源码过大".into()); }
    let registry=app.state::<WidgetRegistry>();
    let mut entries=registry.0.lock().map_err(|_|"交互组件缓存锁定失败")?;
    if let Some(pos)=entries.iter().position(|(k,_)|k==&id) { entries.remove(pos); }
    if entries.len()>=256 { entries.remove(0); }
    entries.push((id,html));
    Ok(())
}
#[tauri::command]
fn release_widget_html(app:tauri::AppHandle,id:String)->Result<()> {
    let registry=app.state::<WidgetRegistry>();
    if let Ok(mut entries)=registry.0.lock() { entries.retain(|(k,_)|k!=&id); }
    Ok(())
}
async fn task<T:Send+'static>(app:tauri::AppHandle,work:impl FnOnce(&mut Store)->Result<T>+Send+'static)->Result<T> {
    tauri::async_runtime::spawn_blocking(move|| {
        let state=app.state::<AppState>();
        let mut store=state.0.lock().map_err(|_|"存储任务异常，请重新打开软件")?;
        work(&mut store)
    }).await.map_err(err)?
}
fn permit_assets(app:&tauri::AppHandle)->Result<()> {
    let state=app.state::<AppState>();let store=state.0.lock().map_err(err)?;
    if let Ok(root)=store.root() {
        app.asset_protocol_scope().allow_directory(root.join("assets"),true).map_err(err)?;
        app.asset_protocol_scope().allow_directory(root.join("thumbs"),true).map_err(err)?;
    } Ok(())
}
#[tauri::command]
async fn bootstrap(app:tauri::AppHandle)->Result<Value> {
    task(app,|s|s.info()).await
}
#[tauri::command]
async fn set_library_workspace(app:tauri::AppHandle,workspace:Value)->Result<()> {task(app,move|s|s.set_workspace(workspace)).await}
#[tauri::command]
async fn set_default_node_kind(app:tauri::AppHandle,kind:Option<String>)->Result<Value> {task(app,move|s|s.set_default_node_kind(kind)).await}
#[tauri::command]
fn storage_exists(directory:String)->bool {PathBuf::from(directory).join("library.sqlite3").is_file()}
#[tauri::command]
async fn initialize_storage(app:tauri::AppHandle,directory:String)->Result<Value> {
    let result=task(app.clone(),move|s|{s.initialize(&PathBuf::from(directory))?;s.info()}).await?;
    permit_assets(&app)?;Ok(result)
}
#[tauri::command]
async fn migrate_storage(app:tauri::AppHandle,directory:String)->Result<Value> {
    let result=task(app.clone(),move|s|{s.migrate(&PathBuf::from(directory))?;s.info()}).await?;
    permit_assets(&app)?;Ok(result)
}
#[tauri::command]
async fn load_document(app:tauri::AppHandle,id:String)->Result<Value> {task(app,move|s|{
    let doc=s.load(&id)?;
    if s.settings.as_ref().and_then(|settings|settings.recent_id.as_deref())!=Some(id.as_str()){
        if let Some(settings)=&mut s.settings{settings.recent_id=Some(id);}
        s.write_settings()?;
    }
    Ok(doc)
}).await}
#[tauri::command]
async fn save_document(app:tauri::AppHandle,patch:Value)->Result<Value> {task(app,move|s|s.save(patch)).await}
#[tauri::command]
async fn delete_document(app:tauri::AppHandle,id:String)->Result<()> {task(app,move|s|s.delete_document(&id)).await}
#[tauri::command]
async fn unused_assets_summary(app:tauri::AppHandle)->Result<Value> {task(app,|s|s.unused_assets_summary()).await}
#[tauri::command]
async fn purge_unused_assets(app:tauri::AppHandle,candidate_ids:Option<Vec<String>>)->Result<Value> {task(app,move|s|s.purge_unused_assets(candidate_ids)).await}
#[tauri::command]
async fn import_asset(app:tauri::AppHandle,path:String)->Result<Value> {task(app,move|s|s.import_asset(&PathBuf::from(path))).await}
#[tauri::command]
async fn import_clipboard_image(app:tauri::AppHandle,request:tauri::ipc::Request<'_>)->Result<Value> {
    let tauri::ipc::InvokeBody::Raw(bytes)=request.body() else {return Err("图片必须使用二进制数据传输".into());};
    if bytes.is_empty()||bytes.len()>10*1024*1024{return Err("图片为空或超过 10 MiB".into());}
    let encoded=request.headers().get("x-qingtu-image-name").and_then(|value|value.to_str().ok()).unwrap_or("");
    if encoded.len()>4096{return Err("图片名称过长".into());}
    let name=String::from_utf8(hex::decode(encoded).map_err(err)?).map_err(err)?;
    let bytes=bytes.clone();task(app,move|s|s.import_image_bytes(&bytes,&name)).await
}
#[tauri::command]
async fn import_clipboard_video(app:tauri::AppHandle,request:tauri::ipc::Request<'_>)->Result<Value> {
    let tauri::ipc::InvokeBody::Raw(bytes)=request.body() else{return Err("视频必须使用二进制数据传输".into());};
    if bytes.is_empty()||bytes.len()>100*1024*1024{return Err("视频为空或超过 100 MiB".into());}
    let encoded=request.headers().get("x-qingtu-video-name").and_then(|value|value.to_str().ok()).unwrap_or("");
    if encoded.len()>4096{return Err("视频名称过长".into());}
    let name=String::from_utf8(hex::decode(encoded).map_err(err)?).map_err(err)?;let bytes=bytes.clone();
    task(app,move|s|s.import_video_bytes(&bytes,&name)).await
}
#[tauri::command]
async fn import_clipboard_pdf(app:tauri::AppHandle,request:tauri::ipc::Request<'_>)->Result<Value> {
    let tauri::ipc::InvokeBody::Raw(bytes)=request.body() else{return Err("PDF 必须使用二进制数据传输".into());};
    if bytes.is_empty()||bytes.len()>100*1024*1024{return Err("PDF 为空或超过 100 MiB".into());}
    let encoded=request.headers().get("x-qingtu-pdf-name").and_then(|value|value.to_str().ok()).unwrap_or("");
    if encoded.len()>4096{return Err("PDF 名称过长".into());}
    let name=String::from_utf8(hex::decode(encoded).map_err(err)?).map_err(err)?;let bytes=bytes.clone();
    task(app,move|s|s.import_pdf_bytes(&bytes,&name)).await
}
#[tauri::command]
async fn set_asset_metadata(app:tauri::AppHandle,id:String,metadata:Value)->Result<Value> {task(app,move|s|s.set_asset_metadata(&id,metadata)).await}
#[tauri::command]
async fn seed_assets(app:tauri::AppHandle)->Result<Value> {
    task(app,move|s|{
        let mut result=serde_json::Map::new();
        for (name,extension,bytes) in [("triangle","png",include_bytes!("../../public/demo/triangle.png").as_slice()),("geometry","png",include_bytes!("../../public/demo/geometry.png").as_slice()),("lesson","mp4",include_bytes!("../../public/demo/lesson.mp4").as_slice())] {
            let file=s.root()?.join("assets").join(format!(".seed-{name}.{extension}"));
            std::fs::write(&file,bytes).map_err(err)?;
            let asset=s.import_asset(&file)?;
            let _=std::fs::remove_file(&file);
            result.insert(name.into(),asset);
        }
        Ok(Value::Object(result))
    }).await
}
#[tauri::command]
async fn export_project(app:tauri::AppHandle,id:String,path:String)->Result<()> {task(app,move|s|s.export_project(&id,&PathBuf::from(path))).await}
#[tauri::command]
async fn export_snapshot(app:tauri::AppHandle,document:Value,path:String)->Result<()> {task(app,move|s|s.export_snapshot(&document,&PathBuf::from(path))).await}
#[tauri::command]
async fn import_project(app:tauri::AppHandle,path:String)->Result<Value> {task(app,move|s|s.import_project(&PathBuf::from(path))).await}
#[tauri::command]
async fn get_asset_path(app:tauri::AppHandle,id:String,thumbnail:bool)->Result<String> {
    task(app,move|s|Ok(s.asset_path(&id,thumbnail)?.to_string_lossy().into_owned())).await
}
#[tauri::command]
async fn save_png(request:tauri::ipc::Request<'_>)->Result<()> {
    let tauri::ipc::InvokeBody::Raw(bytes)=request.body() else {return Err("PNG 必须使用二进制数据传输".into());};
    png::validate(bytes)?;
    let encoded=request.headers().get("x-qingtu-path").and_then(|value|value.to_str().ok()).ok_or("缺少 PNG 保存路径")?;
    let path=png::destination(encoded)?;
    let bytes=bytes.clone();
    tauri::async_runtime::spawn_blocking(move||store::atomic_write(&path,&bytes)).await.map_err(err)?
}
#[tauri::command]
fn pending_project(app:tauri::AppHandle)->Result<Option<String>> {
    let state=app.state::<AppState>();
    let pending=state.1.lock().map_err(err)?.take();
    state.2.store(true,Ordering::Release);
    Ok(pending)
}
#[tauri::command]
fn ready(app:tauri::AppHandle)->Result<Value> {
    let millis=std::env::var("QINGTU_START_TOKEN").unwrap_or_default();
    if let Ok(path)=std::env::var("QINGTU_READY_FILE") {
        store::atomic_write(&PathBuf::from(path),&serde_json::to_vec(&json!({"token":millis,"readyAt":store::now()})).map_err(err)?)?;
    }
    app.emit("qingtu-ready",()).map_err(err)?;
    Ok(json!({"ok":true}))
}
#[tauri::command]
fn get_window_fullscreen(app:tauri::AppHandle)->Result<bool> {
    let window=app.get_webview_window("main").ok_or("主窗口未就绪")?;
    window.is_fullscreen().map_err(err)
}
#[tauri::command]
fn set_window_fullscreen(app:tauri::AppHandle,fullscreen:bool)->Result<bool> {
    let window=app.get_webview_window("main").ok_or("主窗口未就绪")?;
    let current=window.is_fullscreen().map_err(err)?;
    if current!=fullscreen {
        window.set_fullscreen(fullscreen).map_err(err)?;
    }
    Ok(fullscreen)
}
#[cfg(target_os="macos")]
fn build_macos_menu<R:tauri::Runtime>(app_handle:&tauri::AppHandle<R>)->tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{AboutMetadata,Menu,MenuItem,PredefinedMenuItem,Submenu,HELP_SUBMENU_ID,WINDOW_SUBMENU_ID};
    let pkg_info=app_handle.package_info();
    let config=app_handle.config();
    let about_metadata=AboutMetadata {
        name:Some(pkg_info.name.clone()),
        version:Some(pkg_info.version.to_string()),
        copyright:config.bundle.copyright.clone(),
        authors:config.bundle.publisher.clone().map(|p|vec![p]),
        ..Default::default()
    };
    let app_submenu=Submenu::with_items(
        app_handle,
        pkg_info.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app_handle,None,Some(about_metadata))?,
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::services(app_handle,None)?,
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::hide(app_handle,None)?,
            &PredefinedMenuItem::hide_others(app_handle,None)?,
            &PredefinedMenuItem::show_all(app_handle,None)?,
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::quit(app_handle,None)?,
        ],
    )?;
    let file_submenu=Submenu::with_items(
        app_handle,
        "File",
        true,
        &[&PredefinedMenuItem::close_window(app_handle,None)?],
    )?;
    // Route Cmd+Z / Cmd+Shift+Z through Qingtu's unified document history instead of
    // Cocoa's native `sel!(undo:)` / `sel!(redo:)` on WKWebView, which otherwise mutates
    // ProseMirror's live contenteditable DOM directly and freezes long documents.
    let edit_submenu=Submenu::with_items(
        app_handle,
        "Edit",
        true,
        &[
            &MenuItem::with_id(app_handle,"qingtu-undo","撤销",true,Some("CmdOrCtrl+Z"))?,
            &MenuItem::with_id(app_handle,"qingtu-redo","重做",true,Some("CmdOrCtrl+Shift+Z"))?,
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::cut(app_handle,None)?,
            &PredefinedMenuItem::copy(app_handle,None)?,
            &PredefinedMenuItem::paste(app_handle,None)?,
            &PredefinedMenuItem::select_all(app_handle,None)?,
        ],
    )?;
    let view_submenu=Submenu::with_items(
        app_handle,
        "View",
        true,
        &[&PredefinedMenuItem::fullscreen(app_handle,None)?],
    )?;
    let window_submenu=Submenu::with_id_and_items(
        app_handle,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app_handle,None)?,
            &PredefinedMenuItem::maximize(app_handle,None)?,
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::close_window(app_handle,None)?,
        ],
    )?;
    let help_submenu=Submenu::with_id_and_items(app_handle,HELP_SUBMENU_ID,"Help",true,&[])?;
    Menu::with_items(
        app_handle,
        &[&app_submenu,&file_submenu,&edit_submenu,&view_submenu,&window_submenu,&help_submenu],
    )
}

#[cfg(target_os="macos")]
pub(crate) fn disable_macos_webview_autocorrect() {
    use core::ffi::{c_char,c_void};
    #[link(name="CoreFoundation",kind="framework")]
    extern "C" {
        static kCFBooleanFalse:*const c_void;
        static kCFPreferencesCurrentApplication:*const c_void;
        fn CFStringCreateWithCString(alloc:*const c_void,c_str:*const c_char,encoding:u32)->*const c_void;
        fn CFPreferencesSetAppValue(key:*const c_void,value:*const c_void,application_id:*const c_void);
        fn CFPreferencesAppSynchronize(application_id:*const c_void)->u8;
        fn CFRelease(cf:*const c_void);
    }
    const K_CF_STRING_ENCODING_UTF8:u32=0x0800_0100;
    // Scoped strictly to Qingtu's own NSUserDefaults application domain (`kCFPreferencesCurrentApplication`),
    // disabling WKWebView / NSSpellChecker English autocorrect bubbles ("dspark" -> "Spark"),
    // smart quote/dash mutations, and auto-capitalization before WKWebView TextCheckerMac initializes.
    const KEYS:&[&[u8]]=&[
        b"WebContinuousSpellCheckingEnabled\0",
        b"WebAutomaticSpellingCorrectionEnabled\0",
        b"WebGrammarCheckingEnabled\0",
        b"WebAutomaticQuoteSubstitutionEnabled\0",
        b"WebAutomaticDashSubstitutionEnabled\0",
        b"WebAutomaticTextReplacementEnabled\0",
        b"NSAutomaticSpellingCorrectionEnabled\0",
        b"NSAutomaticCapitalizationEnabled\0",
        b"NSAutomaticQuoteSubstitutionEnabled\0",
        b"NSAutomaticDashSubstitutionEnabled\0",
        b"NSAutomaticPeriodSubstitutionEnabled\0",
    ];
    unsafe {
        for &raw in KEYS {
            let cf_key=CFStringCreateWithCString(core::ptr::null(),raw.as_ptr() as *const c_char,K_CF_STRING_ENCODING_UTF8);
            if !cf_key.is_null() {
                CFPreferencesSetAppValue(cf_key,kCFBooleanFalse,kCFPreferencesCurrentApplication);
                CFRelease(cf_key);
            }
        }
        let _=CFPreferencesAppSynchronize(kCFPreferencesCurrentApplication);
    }
}

pub fn run() {
    #[cfg(target_os="macos")]
    disable_macos_webview_autocorrect();
    let builder=tauri::Builder::default();
    #[cfg(target_os="macos")]
    let builder=builder
        .menu(|app|build_macos_menu(app))
        .on_menu_event(|app,event|{
            match event.id().as_ref() {
                "qingtu-undo"=>{let _=app.emit("qingtu-history","undo");}
                "qingtu-redo"=>{let _=app.emit("qingtu-history","redo");}
                _=>{}
            }
        });
    builder
        .register_uri_scheme_protocol("qwidget",|ctx,request| {
            let key=request.uri().path().trim_start_matches('/');
            let body=ctx.app_handle().try_state::<WidgetRegistry>()
                .and_then(|reg|reg.0.lock().ok().and_then(|items|items.iter().find(|(k,_)|k==key).map(|(_,v)|v.as_bytes().to_vec())));
            match body {
                Some(bytes)=>tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type","text/html; charset=utf-8")
                    .header("Cache-Control","no-store")
                    .header("Content-Security-Policy",WIDGET_CSP)
                    .body(bytes)
                    .unwrap_or_else(|_|tauri::http::Response::new(Vec::new())),
                None=>tauri::http::Response::builder()
                    .status(404)
                    .header("Content-Type","text/plain; charset=utf-8")
                    .body(b"Widget not staged".to_vec())
                    .unwrap_or_else(|_|tauri::http::Response::new(Vec::new())),
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app,args,_| {
            if let Some(window)=app.get_webview_window("main") {let _=window.unminimize();let _=window.set_focus();}
            if let Some(path)=args.into_iter().skip(1).find(|x|x.to_lowercase().ends_with(".qmap")) {let _=app.emit("open-project",path);}
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let config_dir=std::env::var_os("QINGTU_CONFIG_DIR").map(PathBuf::from).unwrap_or(app.path().app_config_dir()?);
            let config_path=config_dir.join("settings.json");
            let store=Store::new(config_path.clone()).unwrap_or_else(|error|Store {config_path,settings:None,connection:None,startup_error:Some(error)});
            let pending=std::env::args().skip(1).find(|x|x.to_lowercase().ends_with(".qmap"));
            app.manage(AppState(Mutex::new(store),Mutex::new(pending),AtomicBool::new(false)));
            app.manage(WidgetRegistry(Mutex::new(Vec::new())));
            permit_assets(app.handle()).map_err(std::io::Error::other)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![bootstrap,set_library_workspace,set_default_node_kind,storage_exists,initialize_storage,migrate_storage,load_document,save_document,delete_document,unused_assets_summary,purge_unused_assets,import_asset,import_clipboard_image,import_clipboard_video,import_clipboard_pdf,set_asset_metadata,seed_assets,export_project,export_snapshot,import_project,get_asset_path,save_png,pending_project,ready,get_window_fullscreen,set_window_fullscreen,stage_widget_html,release_widget_html,write_clipboard_text,read_clipboard_text,read_clipboard_html,copy_image_to_clipboard,paste_system_clipboard_image])
        .build(tauri::generate_context!())
        .expect("无法启动轻图")
        .run(|app,event| {
            #[cfg(target_os="macos")]
            match event {
                tauri::RunEvent::Opened{urls}=>{
                    if let Some(path)=urls.into_iter().filter_map(|url|url.to_file_path().ok()).find(|path|path.extension().and_then(|s|s.to_str()).is_some_and(|ext|ext.eq_ignore_ascii_case("qmap"))).map(|path|path.to_string_lossy().into_owned()) {
                        if let Some(window)=app.get_webview_window("main") {let _=window.unminimize();let _=window.show();let _=window.set_focus();}
                        let state=app.state::<AppState>();
                        if state.2.load(Ordering::Acquire) {let _=app.emit("open-project",path);}
                        else if let Ok(mut pending)=state.1.lock() {*pending=Some(path);}
                    }
                }
                tauri::RunEvent::Reopen{..}=>{
                    if let Some(window)=app.get_webview_window("main") {let _=window.unminimize();let _=window.show();let _=window.set_focus();}
                }
                _=>{}
            }
            #[cfg(not(target_os="macos"))]
            let _=(app,event);
        });
}
