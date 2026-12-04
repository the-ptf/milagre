//! Agent-written pages: each is served from `milagre-artifact://<page>/` under main's `ARTIFACT_CSP`, out of an
//! in-memory map the host keeps current.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use cef::*;

/// The custom protocol agent-written pages load from.
pub const ARTIFACT_SCHEME: &str = "milagre-artifact";
/// `ARTIFACT_CSP` (`shared/artifact-document.mjs`): inline scripts and styles, https assets, nothing else.
pub const ARTIFACT_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; form-action 'none'; base-uri 'none'";

/// Each agent-written page's document, by its URL's host.
pub type Documents = Arc<Mutex<HashMap<String, String>>>;

/// The address an agent-written page with `host` loads.
pub fn url(host: &str) -> String {
    format!("{ARTIFACT_SCHEME}://{host}/")
}

/// A page id as a URL host: lowercase hex of its bytes, so any id is a valid host.
pub fn host(id: &str) -> String {
    format!("p{}", id.bytes().map(|b| format!("{b:02x}")).collect::<String>())
}

wrap_scheme_handler_factory! {
    pub struct ArtifactFactory {
        documents: Documents,
    }

    impl SchemeHandlerFactory {
        fn create(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _scheme_name: Option<&CefString>,
            request: Option<&mut Request>,
        ) -> Option<ResourceHandler> {
            let url = request.map(|request| CefString::from(&request.url()).to_string())?;
            let host = url.strip_prefix(ARTIFACT_SCHEME)?.strip_prefix("://")?.split(['/', '?', '#']).next()?.to_owned();
            let html = self.documents.lock().unwrap_or_else(PoisonError::into_inner).get(&host).cloned()?;
            Some(ArtifactDocument::new(Arc::new(html.into_bytes()), Arc::new(Mutex::new(0))))
        }
    }
}

wrap_resource_handler! {
    struct ArtifactDocument {
        body: Arc<Vec<u8>>,
        offset: Arc<Mutex<usize>>,
    }

    impl ResourceHandler {
        fn open(
            &self,
            _request: Option<&mut Request>,
            handle_request: Option<&mut ::std::os::raw::c_int>,
            _callback: Option<&mut Callback>,
        ) -> ::std::os::raw::c_int {
            if let Some(handle) = handle_request {
                *handle = 1;
            }
            1
        }

        fn response_headers(&self, response: Option<&mut Response>, response_length: Option<&mut i64>, _redirect_url: Option<&mut CefString>) {
            if let Some(response) = response {
                response.set_status(200);
                response.set_mime_type(Some(&"text/html".into()));
                response.set_charset(Some(&"utf-8".into()));
                response.set_header_by_name(Some(&"Content-Security-Policy".into()), Some(&ARTIFACT_CSP.into()), 1);
            }
            if let Some(length) = response_length {
                *length = i64::try_from(self.body.len()).unwrap_or(-1);
            }
        }

        fn read(
            &self,
            data_out: *mut u8,
            bytes_to_read: ::std::os::raw::c_int,
            bytes_read: Option<&mut ::std::os::raw::c_int>,
            _callback: Option<&mut ResourceReadCallback>,
        ) -> ::std::os::raw::c_int {
            let mut offset = self.offset.lock().unwrap_or_else(PoisonError::into_inner);
            let left = &self.body[(*offset).min(self.body.len())..];
            let n = left.len().min(usize::try_from(bytes_to_read).unwrap_or(0));
            if n > 0 && !data_out.is_null() {
                // SAFETY: Chromium hands a buffer of `bytes_to_read` bytes and `n` is at most that.
                unsafe { std::ptr::copy_nonoverlapping(left.as_ptr(), data_out, n) };
            }
            *offset += n;
            if let Some(read) = bytes_read {
                *read = i32::try_from(n).unwrap_or(0);
            }
            i32::from(n > 0)
        }
    }
}
