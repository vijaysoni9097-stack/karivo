pub mod backups;
pub mod drive_backup;
pub mod billing;
pub mod calculations;
pub mod cashbook;
pub mod database;
pub mod expenses;
pub mod licensing;
pub mod cloud_licensing;
pub mod models;

#[cfg(feature = "desktop")]
mod desktop;
#[cfg(feature = "desktop")]
pub use desktop::run;
