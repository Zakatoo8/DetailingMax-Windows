#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(debug_assertions)]
mod demo;
mod migrations;
mod new_order;
mod order_workspace;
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
            settings::set_setting
        ])
        .run(context)
        .expect("Failed to start DetailingMax");
}
