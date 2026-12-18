//! Server-owned script IO and explicit JavaScript/Lua extensions.

use std::{
    path::{Path, PathBuf},
    rc::Rc,
    sync::Arc,
    time::{Duration, SystemTime},
};

use boa_engine::{JsResult, module::SimpleModuleLoader};
use boa_utils::module::{
    builtin::BuiltinModuleLoader,
    combine::CombineModuleLoader,
    http::{CachedItem, HttpModuleError, HttpModuleLoader, HttpModuleSource},
};
use nyanpasu_config::script_storage::ScriptStoragePort;
use nyanpasu_scripts::{
    ConsoleSink,
    extensions::{
        JavaScriptExtensions, JsSandboxLimits, JsSubprocessHelper, LuaExtensions,
        ScriptExtensionFactory,
    },
};

pub(crate) struct ServerScriptExtensions {
    source: Arc<dyn HttpModuleSource>,
    script_storage: Option<Arc<dyn ScriptStoragePort>>,
    scripts_enabled: bool,
    allow_http_modules: bool,
    js_subprocess_helper: Option<JsSubprocessHelper>,
}

impl ServerScriptExtensions {
    pub(crate) fn new(
        source: Arc<dyn HttpModuleSource>,
        script_storage: Option<Arc<dyn ScriptStoragePort>>,
    ) -> Self {
        Self {
            source,
            script_storage,
            scripts_enabled: true,
            allow_http_modules: true,
            js_subprocess_helper: None,
        }
    }

    #[allow(dead_code)]
    pub(crate) fn with_scripts_enabled(mut self, enabled: bool) -> Self {
        self.scripts_enabled = enabled;
        self
    }

    #[allow(dead_code)]
    pub(crate) fn with_http_modules(mut self, allow: bool) -> Self {
        self.allow_http_modules = allow;
        self
    }

    pub(crate) fn with_js_subprocess_helper(mut self, helper: JsSubprocessHelper) -> Self {
        self.js_subprocess_helper = Some(helper);
        self
    }
}

impl ScriptExtensionFactory for ServerScriptExtensions {
    fn script_storage(&self) -> Option<Arc<dyn ScriptStoragePort>> {
        self.script_storage.clone()
    }

    fn javascript(&self, scripts_dir: &Path) -> JsResult<Option<JavaScriptExtensions>> {
        if !self.scripts_enabled {
            return Ok(None);
        }
        let mut limits = JsSandboxLimits::strict();
        if let Some(ref helper) = self.js_subprocess_helper {
            limits = limits.with_subprocess_helper(helper.clone());
        }
        let ext = if self.allow_http_modules {
            JavaScriptExtensions::new(
                Rc::new(CombineModuleLoader::new(
                    SimpleModuleLoader::new(scripts_dir)?,
                    HttpModuleLoader::new(self.source.clone()),
                    BuiltinModuleLoader,
                )),
                ConsoleSink::register_javascript,
            )
        } else {
            JavaScriptExtensions::new_without_http(scripts_dir, ConsoleSink::register_javascript)?
        };
        Ok(Some(ext.with_sandbox(limits)))
    }

    fn lua(&self) -> Option<LuaExtensions> {
        if !self.scripts_enabled {
            return None;
        }
        Some(LuaExtensions::sandboxed(ConsoleSink::register_lua))
    }
}

pub(crate) struct HttpSource {
    client: reqwest::Client,
    cache: PathBuf,
    runtime: tokio::runtime::Handle,
}

impl HttpSource {
    pub(crate) fn new(cache: PathBuf, runtime: tokio::runtime::Handle) -> reqwest::Result<Self> {
        Ok(Self {
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::limited(5))
                .build()?,
            cache,
            runtime,
        })
    }
}

#[async_trait::async_trait]
impl HttpModuleSource for HttpSource {
    async fn load(&self, url: &url::Url) -> Result<CachedItem, HttpModuleError> {
        let url = url.clone();
        let cache = self.cache.clone();
        let client = self.client.clone();
        let task = self.runtime.spawn(async move {
            let host = url.host_str().unwrap_or("unknown").replace('.', "--");
            let port = url
                .port()
                .map(|port| format!("__{port}"))
                .unwrap_or_default();
            let directory = cache.join(format!("{}_{}{}", url.scheme(), host, port));
            let path = directory.join(url.path().replace('/', "_").replace('.', "--"));
            let fresh = tokio::fs::metadata(&path)
                .await
                .ok()
                .and_then(|meta| meta.modified().ok())
                .is_some_and(|modified| {
                    modified > SystemTime::now() - Duration::from_secs(60 * 60 * 24 * 30)
                });
            if fresh {
                let bytes = tokio::fs::read(&path).await?;
                if let Ok(item) = postcard::from_bytes(&bytes) {
                    return Ok(item);
                }
            }
            let item = {
                let response = client.get(url).send().await?;
                let mime = response
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or("text/plain")
                    .to_owned();
                CachedItem {
                    mime,
                    content: response.text().await?,
                }
            };
            if let Err(error) = async {
                let bytes = postcard::to_stdvec(&item)?;
                let write = tokio::task::spawn_blocking(move || {
                    nyanpasu_persistence::write::atomic_write(&path, &bytes)
                });
                nyanpasu_owner_support::blocking::join(write.await)?;
                Ok::<_, anyhow::Error>(())
            }
            .await
            {
                tracing::warn!(error = %format_args!("{error:#}"), "script module cache write failed");
            }
            Ok::<_, anyhow::Error>(item)
        });
        match task.await {
            Ok(result) => result.map_err(|source| HttpModuleError::LoadModule {
                source: source.into(),
            }),
            Err(error) if error.is_panic() => std::panic::resume_unwind(error.into_panic()),
            Err(error) => Err(HttpModuleError::LoadModule {
                source: anyhow::Error::from(error).into(),
            }),
        }
    }
}

#[cfg(test)]
mod tests;
