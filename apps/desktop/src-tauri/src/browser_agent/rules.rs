//! What an agent may do on one page: the rules of the place the page is in, in one table.
//!
//! Beside a Chat and in Code the browser holds the human's own logins, so Settings › Browser decides, and
//! a site that is not trusted asks. On a Canvas the logins are apart ([`Place::jar`]) and agents are
//! free: no site asks there, and only the human's own pause stops them. Passwords, payments and files ask in
//! every place, a Canvas too: that question is in `carry_out` and does not look here (decided 2026-12-25).

use axum::http::StatusCode;
use tauri::{AppHandle, Runtime, Url};

use super::{allowed_here, Refused};
use crate::browser_agent_policy::{self as policy, gate, Gate, Mode, Need, PAUSED};
use crate::browser_pages::{place_of, Place};
use crate::browser_targets::Reader;

pub(crate) struct Rules {
    policy: policy::Policy,
    /// No site asks here. A password, payment or file still does.
    pub free: bool,
}

impl Rules {
    /// The rules for the page in browser `label`. A page nobody said the place of is not free.
    pub fn at<R: Runtime>(app: &AppHandle<R>, label: &str) -> Self {
        Self { policy: policy::load(), free: place_of(app, label).is_some_and(Place::agents_are_free) }
    }

    /// The rules for `reader`'s own browser, before it is known which page is meant.
    pub fn of(reader: &Reader) -> Self {
        Self { policy: policy::load(), free: reader.terminal.is_some() }
    }

    /// Whether Settings lets an agent do this at all.
    pub fn begin(&self, need: Need) -> Result<(), Refused> {
        match gate(self.mode(), need, true, true, false) {
            Gate::Refuse(why) => Err((StatusCode::FORBIDDEN, why.into())),
            _ => Ok(()),
        }
    }

    /// The agent may use `page` without a question.
    pub fn open_to<R: Runtime>(&self, app: &AppHandle<R>, label: &str, page: &Url) -> bool {
        self.free || policy::is_trusted(&self.policy, page) || allowed_here(app, label, page)
    }

    pub fn gate<R: Runtime>(&self, app: &AppHandle<R>, label: &str, page: Option<&Url>, need: Need, paused: bool) -> Gate {
        if self.free {
            return if paused { Gate::Refuse(PAUSED) } else { Gate::Allow };
        }
        gate(self.policy.mode, need, page.is_some_and(|page| self.open_to(app, label, page)), false, paused)
    }

    pub fn mode(&self) -> Mode {
        if self.free { Mode::Act } else { self.policy.mode }
    }
}
