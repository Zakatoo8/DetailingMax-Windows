#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod appointments;
#[cfg(debug_assertions)]
mod demo;
mod inventory;
mod migrations;
mod new_order;
mod order_workspace;
mod price_import;
mod repositories;
mod settings;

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
        .manage(settings::Settings::default())
        .invoke_handler(tauri::generate_handler![
            settings::get_welcome_name,
            settings::get_setting,
            repositories::list_clients,
            repositories::find_client_by_phone,
            repositories::list_vehicles,
            repositories::find_vehicle_by_plate,
            repositories::list_vehicle_catalog_children,
            repositories::list_orders,
            repositories::get_order,
            new_order::create_order,
            order_workspace::list_order_summaries,
            order_workspace::read_order_details,
            order_workspace::update_order,
            repositories::list_services,
            repositories::list_products,
            repositories::list_special_order_products,
            inventory::save_stock_product,
            inventory::adjust_stock,
            inventory::delete_stock_product,
            inventory::save_service,
            inventory::archive_service,
            inventory::list_purchases,
            inventory::set_purchase_status,
            price_import::preview_price_list,
            price_import::import_price_list,
            appointments::list_appointments,
            appointments::save_appointment,
            appointments::delete_appointment,
            appointments::update_client,
            appointments::delete_client,
            settings::set_setting
        ])
        .run(context)
        .expect("Failed to start DetailingMax");
}
