#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicU8, Ordering};
use tauri::Manager;

mod app_close;
mod appointments;
mod auto_backups;
mod backup;
mod customer_directory;
#[cfg(debug_assertions)]
mod demo;
mod diagnostics;
mod inventory;
mod legacy_import;
mod migrations;
mod new_order;
mod order_pdf;
mod order_workspace;
mod payments;
mod preferences;
mod price_import;
mod repositories;
mod runtime_log;
mod scheduling;
mod settings;
mod supplier_batches;
mod supplier_price;
mod supplier_store;

fn update_interface_scale(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (Ok(size), Ok(dpi)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let size = size.to_logical::<f64>(dpi);
    let percent = if size.width >= 2200.0 && size.height >= 1050.0 {
        120
    } else if size.width >= 1600.0 && size.height >= 850.0 {
        112
    } else {
        100
    };
    let current = app.state::<AtomicU8>();
    if current.load(Ordering::Relaxed) != percent {
        if let Err(error) = window.set_zoom(f64::from(percent) / 100.0) {
            eprintln!("WebView zoom: {error}");
        } else {
            current.store(percent, Ordering::Relaxed);
        }
    }
}

fn app_navigation(url: &tauri::Url) -> bool {
    let origin = (url.scheme(), url.host_str(), url.port());
    matches!(
        origin,
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
    ) || (cfg!(debug_assertions) && origin == ("http", Some("127.0.0.1"), Some(1420)))
}

fn main() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    #[cfg(debug_assertions)]
    if std::env::args().nth(1).as_deref() == Some("--seed-demo") {
        if let Err(error) = demo::run(&context.config().identifier) {
            eprintln!("Не удалось добавить демо-данные: {error}");
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("local-navigation")
                .on_navigation(|_, url| app_navigation(url))
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(AtomicU8::new(0))
        .manage(settings::Settings::default())
        .manage(app_close::CloseGuard::default())
        .manage(auto_backups::AutoBackups::default())
        .manage(diagnostics::Diagnostics::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            update_interface_scale(app.handle());
            if let Err(error) = diagnostics::initialize(app.handle()) {
                eprintln!("Diagnostics: {error}");
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || diagnostics::load_preference(&handle));
            auto_backups::schedule(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                        update_interface_scale(window.app_handle())
                    }
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        app_close::request(window.app_handle());
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_welcome_name,
            app_close::enable_close_guard,
            app_close::confirm_app_close,
            settings::get_setting,
            repositories::list_clients,
            repositories::find_client_by_phone,
            repositories::list_vehicles,
            repositories::find_vehicle_by_plate,
            repositories::list_vehicle_catalog_children,
            repositories::list_orders,
            repositories::get_order,
            new_order::create_order,
            new_order::store_order_draft,
            order_workspace::list_order_summaries,
            order_workspace::read_order_details,
            order_pdf::save_order_pdf,
            order_workspace::update_order,
            payments::list_payments,
            payments::record_payment,
            payments::void_payment,
            payments::payment_statistics,
            order_workspace::change_order_status,
            order_workspace::delete_order,
            repositories::list_services,
            repositories::list_products,
            repositories::list_special_order_products,
            inventory::save_stock_product,
            inventory::adjust_stock,
            inventory::delete_stock_product,
            inventory::save_service,
            inventory::archive_service,
            supplier_batches::list_batches,
            supplier_batches::collect_batch,
            supplier_batches::save_supplier_cart,
            supplier_batches::adjust_supplier_cart,
            supplier_batches::supplier_cart_quantities,
            supplier_batches::transition_batch,
            inventory::list_purchases,
            inventory::set_purchase_status,
            price_import::preview_price_list,
            supplier_price::preview_supplier_price,
            supplier_price::open_supplier_link,
            supplier_store::supplier_price_status,
            supplier_store::replace_supplier_price,
            supplier_store::restore_supplier_price,
            price_import::import_price_list,
            appointments::list_appointments,
            scheduling::list_work_resources,
            scheduling::save_work_resource,
            appointments::save_appointment,
            appointments::delete_appointment,
            customer_directory::save_client,
            customer_directory::save_vehicle,
            customer_directory::dispose_client,
            customer_directory::dispose_vehicle,
            customer_directory::restore_client,
            customer_directory::restore_vehicle,
            backup::create_backup,
            legacy_import::preview_legacy,
            legacy_import::import_legacy,
            legacy_import::legacy_supplier_history,
            auto_backups::backup_status,
            auto_backups::configure_backups,
            auto_backups::backup_now,
            backup::validate_backup,
            backup::restore_backup,
            backup::get_app_info,
            backup::open_app_folder,
            preferences::add_catalog_entry,
            preferences::delete_catalog_entry,
            preferences::global_search,
            runtime_log::log_runtime_error,
            diagnostics::track_diagnostic,
            diagnostics::diagnostics_info,
            diagnostics::set_diagnostics_detailed,
            diagnostics::clear_diagnostics,
            diagnostics::open_diagnostics_folder,
            diagnostics::diagnostics_brief,
            diagnostics::export_diagnostics,
            runtime_log::restart_app,
            settings::set_setting
        ])
        .run(context)
        .expect("Failed to start DetailingMax");
}

#[cfg(test)]
mod shell_tests {
    use super::*;

    #[test]
    fn only_local_application_pages_can_open_in_the_window() {
        let allowed = |url| app_navigation(&tauri::Url::parse(url).unwrap());
        assert!(allowed("http://tauri.localhost/"));
        assert!(allowed("tauri://localhost/"));
        assert!(!allowed("file:///C:/test.html"));
        assert!(!allowed("https://tauri.localhost.example.org/"));
        assert!(!allowed("https://example.org/"));
        assert!(!allowed("http://localhost:3000/"));
    }
}
