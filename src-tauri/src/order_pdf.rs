use std::io::Write;
use std::path::Path;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const SAVE_ERROR: &str = "Не удалось записать PDF. Проверьте доступ к выбранной папке.";

#[tauri::command]
pub async fn save_order_pdf(app: AppHandle, id: i64, bytes: Vec<u8>) -> Result<(), String> {
    if id <= 0 || !bytes.starts_with(b"%PDF-") {
        return Err("Не удалось сформировать заказ-наряд.".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let dialog = app
            .dialog()
            .file()
            .set_title("Сохранить заказ-наряд")
            .add_filter("PDF", &["pdf"])
            .set_file_name(format!("DetailingMax-{id}.pdf"));
        let dialog = match app.get_webview_window("main") {
            Some(window) => dialog.set_parent(&window),
            None => dialog,
        };
        let Some(file) = dialog.blocking_save_file() else {
            return Ok(());
        };
        let path = file.into_path().map_err(|_| SAVE_ERROR.to_owned())?;
        write_pdf(&path, &bytes)
    })
    .await
    .map_err(|_| SAVE_ERROR.to_owned())?
}

fn write_pdf(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        return Err("Укажите имя файла с расширением .pdf.".into());
    }
    let folder = path.parent().ok_or_else(|| SAVE_ERROR.to_owned())?;
    let mut output = tempfile::NamedTempFile::new_in(folder).map_err(|_| SAVE_ERROR.to_owned())?;
    output.write_all(bytes).map_err(|_| SAVE_ERROR.to_owned())?;
    output.persist(path).map_err(|_| SAVE_ERROR.to_owned())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_selected_pdf_and_replaces_it_without_leaving_temporary_files() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("Заказ №1.PDF");
        write_pdf(&path, b"%PDF-1.3 first").unwrap();
        write_pdf(&path, b"%PDF-1.3 second").unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"%PDF-1.3 second");
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn rejects_a_path_with_a_different_extension() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("Заказ.txt");
        assert!(write_pdf(&path, b"%PDF-1.3").is_err());
        assert!(!path.exists());
    }
}
