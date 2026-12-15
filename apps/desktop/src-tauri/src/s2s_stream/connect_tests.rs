use std::time::{Duration, Instant};

use tokio_tungstenite::tungstenite::client::IntoClientRequest;

use super::connect_within;

/// A server that takes the TCP connection and never answers the WebSocket handshake: before the
/// bound, Live Voice sat on "connecting" until the OS gave up, or for ever.
#[tokio::test]
async fn a_provider_that_never_answers_is_given_up_on() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let held = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        tokio::time::sleep(Duration::from_secs(30)).await;
        drop(socket);
    });
    let request = format!("ws://127.0.0.1:{port}/v1/realtime").into_client_request().unwrap();
    let started = Instant::now();
    let failed = connect_within(request, Duration::from_millis(200)).await.unwrap_err();
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(failed.to_string().contains("did not answer within"), "{failed}");
    held.abort();
}

#[test]
fn the_bound_is_fifteen_seconds() {
    assert_eq!(super::CONNECT_TIMEOUT, Duration::from_secs(15));
}
