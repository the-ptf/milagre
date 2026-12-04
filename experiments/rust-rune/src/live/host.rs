//! The host's own reads decoded: `project:recent`, `computers:list`, `usage:cached` and `agent:models`. Lenient throughout: an entry
//! that does not read is left out, and a missing name or state takes the default the desktop shows.

use std::sync::Arc;

use serde_json::Value;

use crate::data::{
    AccountRef, AccountUsage, AgentModels, Computer, ComputerState, ComputersSnapshot, Project, ProjectKind, Provider, ProviderUsage,
    ReportedModel, UsageSnapshot, UsageStatus, WindowUsage,
};

/// `project:recent`'s `RecentProject[]` on `computer` (its paths as that computer names them).
pub fn recent_projects(body: &Value, computer: &str) -> Vec<Project> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let path = item["path"].as_str()?;
            let path = crate::live::bare_key(computer, path);
            Some(Project {
                path: path.into(),
                name: item["name"].as_str().unwrap_or(path).into(),
                git: item["git"].as_bool().unwrap_or(true),
                kind: ProjectKind::from_wire(item["kind"].as_str()),
                hidden: item["hidden"] == true,
                origin: item["origin"].as_str().map(Arc::from),
                opened_at: item["openedAt"].as_str().map(Arc::from),
                computer: computer.into(),
                tile: None,
                image: None,
            })
        })
        .collect()
}

/// `computers:list`'s `ComputersSnapshot`.
pub fn computers(list: &Value) -> ComputersSnapshot {
    let this_mac = list["thisMac"].as_str().unwrap_or("This computer");
    let computers = list["computers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let state = match c["state"].as_str() {
                Some("off") => ComputerState::Off,
                Some("online") => ComputerState::Online,
                Some("connecting") => ComputerState::Connecting,
                Some("reconnecting") => ComputerState::Reconnecting,
                Some("refused") => ComputerState::Refused,
                _ => ComputerState::Offline,
            };
            Some(Computer {
                id: c["id"].as_str()?.into(),
                name: c["name"].as_str().unwrap_or("Computer").into(),
                state,
                message: c["message"].as_str().map(Arc::from),
            })
        })
        .collect();
    ComputersSnapshot { this_mac: this_mac.into(), computers }
}

/// `usage:cached`'s `UsageSnapshot`. A provider entry that does not read as one (an unknown provider, no status) is
/// left out.
pub fn usage(value: &Value) -> UsageSnapshot {
    UsageSnapshot {
        account_key: value["accountKey"].as_str().map(Arc::from),
        generated_at: value["generatedAt"].as_str().map(Arc::from),
        providers: value["providers"].as_array().map(|list| list.iter().filter_map(provider_usage).collect()).unwrap_or_default(),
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

/// `agent:models`'s `AgentModels`: each provider's list in the order reported; a provider whose list is `null` is
/// left out, as is a model without an id or a name.
pub fn agent_models(value: &Value) -> AgentModels {
    let Some(providers) = value.as_object() else { return AgentModels::new() };
    providers
        .iter()
        .filter_map(|(provider, list)| Some((Arc::from(provider.as_str()), list.as_array()?.iter().filter_map(reported_model).collect())))
        .collect()
}

fn reported_model(value: &Value) -> Option<ReportedModel> {
    let text = |key: &str| value[key].as_str().map(Arc::from);
    Some(ReportedModel {
        id: text("id")?,
        name: text("name")?,
        description: text("description").unwrap_or_default(),
        recommended: value["recommended"] == true,
        efforts: value["efforts"]
            .as_array()
            .map(|list| list.iter().filter_map(|effort| effort.as_str().map(Arc::from)).collect())
            .unwrap_or_default(),
        default_effort: text("defaultEffort"),
        ultracode: value["ultracode"] == true,
        fast_mode: value["fastMode"] == true,
        credits: value["credits"].as_f64(),
        context_window: value["contextWindow"].as_f64(),
        group: text("group"),
        local: value["local"] == true,
    })
}
