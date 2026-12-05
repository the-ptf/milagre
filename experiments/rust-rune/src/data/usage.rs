//! Plan usage: what `usage:cached` / `usage:read` answer. Sources: `UsageSnapshot`, `ProviderUsage`, `UsageWindow`,
//! `ProviderAccount` in `packages/shared/src/model.ts`.
//!
//! The window and account types are `logic::usage::report`'s (`WindowUsage`, `AccountRef`, `AccountUsage`), so the
//! usage rules (tones, labels, merging) run on them directly. `AccountUsage` lacks two fields of `ProviderUsage`
//! (`checkedAt`, `message`); [`ProviderUsage`] carries them beside it, and [`UsageSnapshot::report`] gives the
//! logic's own snapshot for `merge_snapshot` and the rest.

use std::sync::Arc;

use serde_json::Value;

use super::Provider;
use crate::logic::usage::report::UsageSnapshot as ReportSnapshot;
pub use crate::logic::usage::report::{AccountRef, AccountUsage, WindowUsage};

/// `ProviderUsage.status`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UsageStatus {
    Ok,
    Unavailable,
    /// The last read failed; the windows are the last known ones.
    Error,
}

/// `ProviderUsage`: one provider's limits for one Account.
#[derive(Clone, Debug, PartialEq)]
pub struct ProviderUsage {
    /// Account, provider, status, windows (`label`, `shortLabel`, `usedPercent`, `resetsAt`, `detail`),
    /// `updatedAt` and `bankedResets`.
    pub usage: AccountUsage,
    /// The latest finished check, including unsuccessful ones (quota times stay in `updated_at`).
    pub checked_at: Option<Arc<str>>,
    /// Why the read failed or the provider has no numbers, in words.
    pub message: Option<Arc<str>>,
}

impl std::ops::Deref for ProviderUsage {
    type Target = AccountUsage;

    fn deref(&self) -> &AccountUsage {
        &self.usage
    }
}

/// `UsageSnapshot`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct UsageSnapshot {
    pub account_key: Option<Arc<str>>,
    /// Host clock at the read, ISO.
    pub generated_at: Option<Arc<str>>,
    pub providers: Vec<ProviderUsage>,
}

impl UsageSnapshot {
    /// The snapshot as `logic::usage::report` reads it.
    pub fn report(&self) -> ReportSnapshot {
        ReportSnapshot {
            account_key: self.account_key.as_ref().map(ToString::to_string),
            generated_at: self.generated_at.as_ref().map(ToString::to_string),
            providers: self.providers.iter().map(|provider| provider.usage.clone()).collect(),
        }
    }
}

impl UsageSnapshot {
    /// `usage:cached`'s or `usage:accounts:read`'s JSON. A provider entry that does not read as one (an unknown
    /// provider, no status) is left out.
    pub fn read(value: &Value) -> UsageSnapshot {
        UsageSnapshot {
            account_key: value["accountKey"].as_str().map(Arc::from),
            generated_at: value["generatedAt"].as_str().map(Arc::from),
            providers: value["providers"].as_array().map(|list| list.iter().filter_map(provider_usage).collect()).unwrap_or_default(),
        }
    }
}

fn provider_usage(value: &Value) -> Option<ProviderUsage> {
    let provider = Provider::from_id(value["provider"].as_str()?)?;
    let status = match value["status"].as_str()? {
        "ok" => UsageStatus::Ok,
        "unavailable" => UsageStatus::Unavailable,
        "error" => UsageStatus::Error,
        _ => return None,
    };
    let account = value["account"].as_object().map(|account| AccountRef {
        id: account.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
        label: account.get("label").and_then(Value::as_str).unwrap_or_default().to_owned(),
        email: account.get("email").and_then(Value::as_str).map(str::to_owned),
    });
    let windows = value["windows"].as_array()?.iter().filter_map(window_usage).collect();
    Some(ProviderUsage {
        usage: AccountUsage {
            account,
            provider,
            status,
            windows,
            updated_at: value["updatedAt"].as_str().unwrap_or_default().to_owned(),
            banked_resets: value["bankedResets"].as_u64().map(|n| n as u32),
        },
        checked_at: value["checkedAt"].as_str().map(Arc::from),
        message: value["message"].as_str().filter(|s| !s.is_empty()).map(Arc::from),
    })
}

fn window_usage(value: &Value) -> Option<WindowUsage> {
    Some(WindowUsage {
        id: value["id"].as_str()?.to_owned(),
        label: value["label"].as_str()?.to_owned(),
        short_label: value["shortLabel"].as_str().or_else(|| value["label"].as_str())?.to_owned(),
        used_percent: value["usedPercent"].as_f64()?,
        resets_at: value["resetsAt"].as_str().map(str::to_owned),
        detail: value["detail"].as_str().map(str::to_owned),
    })
}
