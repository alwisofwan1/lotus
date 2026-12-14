//! Replays `contract/size-lease-vectors.json`; the standalone host replays the same file.

use std::time::{Duration, Instant};

use lotus_pty::size_lease::{Hold, Size, Sizing, LEASE_TTL};
use serde_json::Value;

const VECTORS: &str = include_str!("../../../../../../contract/size-lease-vectors.json");

fn size(v: &Value) -> Option<Size> {
    let pair = v.as_array()?;
    Some((pair[0].as_u64()? as u16, pair[1].as_u64()? as u16))
}

#[test]
fn the_lease_lasts_as_long_as_the_contract_says() {
    let vectors: Value = serde_json::from_str(VECTORS).unwrap();
    assert_eq!(LEASE_TTL.as_millis() as u64, vectors["leaseTtlMs"].as_u64().unwrap());
}

#[test]
fn every_case_answers_what_the_contract_expects() {
    let vectors: Value = serde_json::from_str(VECTORS).unwrap();
    let cases = vectors["cases"].as_array().unwrap();
    assert!(cases.len() >= 5);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let start = Instant::now();
        let mut sizing = Sizing::default();
        for (i, step) in case["steps"].as_array().unwrap().iter().enumerate() {
            let now = start + Duration::from_millis(step["at"].as_u64().unwrap());
            let expect = &step["expect"];
            let at = format!("{name}, step {i}");
            match step["do"].as_str().unwrap() {
                "hold" => {
                    let token = step["token"].as_u64();
                    let fresh = step["fresh"].as_u64().unwrap();
                    let got = sizing.hold(token, size(&step["size"]).unwrap(), size(&step["current"]).unwrap(), now, fresh);
                    let want = if expect["held"] == true {
                        Hold::Held { token: expect["token"].as_u64().unwrap(), apply: size(&expect["apply"]) }
                    } else {
                        Hold::Lost
                    };
                    assert_eq!(got, want, "{at}");
                }
                "release" => assert_eq!(sizing.release(step["token"].as_u64().unwrap()), size(&expect["apply"]), "{at}"),
                "expire" => assert_eq!(sizing.expire(now), size(&expect["apply"]), "{at}"),
                "resize" => assert_eq!(sizing.desktop_resized(size(&step["size"]).unwrap()), size(&expect["apply"]), "{at}"),
                other => panic!("{at}: unknown step {other}"),
            }
        }
    }
}
