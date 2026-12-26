use tokio::task::JoinError;

/// The result of a `spawn_blocking` task whose closure ran to completion. A
/// panic in the closure is a bug that must interrupt the caller, not an
/// ordinary failure, so it is resumed here instead of becoming an error.
pub fn join<T>(joined: Result<T, JoinError>) -> T {
    joined
        .map_err(resume_panic)
        .expect("a blocking task was cancelled")
}

/// Preserve the original panic payload and let fallible callers map cancellation.
pub fn resume_panic(error: JoinError) -> JoinError {
    match error.try_into_panic() {
        Ok(payload) => std::panic::resume_unwind(payload),
        Err(cancelled) => cancelled,
    }
}

#[tokio::test]
#[should_panic(expected = "original worker panic")]
async fn worker_panic_is_not_a_cancellation() {
    let _ = tokio::task::spawn_blocking(|| panic!("original worker panic"))
        .await
        .map_err(resume_panic);
}
