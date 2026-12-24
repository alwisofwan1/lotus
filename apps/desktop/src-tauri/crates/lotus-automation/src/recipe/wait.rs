//! Which steps wait for the user even when the agent forgot to say so: the ones that send,
//! publish, delete or pay. Only a first guess for the card, where the user can turn it off.

/// What reaches other people or cannot be taken back, in the two languages a recipe has.
const ACTS: &[&str] = &[
    "deploy", "publish", "release", "ship", "merge", "push", "send", "email", "post", "reply", "notify", "tell", "announce", "delete", "remove", "drop", "pay",
    "buy", "transfer", "refund", //
    "rilis", "merilis", "terbitkan", "publikasikan", "gabungkan", "kirim", "kirimkan", "mengirim", "balas", "kabari", "kabarkan", "beritahu", "beri tahu",
    "kasih tahu", "umumkan", "hapus", "menghapus", "bayar", "membayar", "beli",
];

/// A part that starts so only looks: "check the deploy log".
const LOOKS: &[&str] = &[
    "check", "verify", "make sure", "wait", "watch", "see", "read", "review", //
    "cek", "periksa", "pastikan", "tunggu", "pantau", "lihat", "baca",
];

/// Where one step goes on to another action: "check CI, then deploy".
const JOINS: &[&str] = &["and", "then", "dan", "lalu", "kemudian", "terus", "baru"];

pub(super) fn needs_go(step: &str) -> bool {
    step.to_lowercase().split([',', ';', ':', '.', '(', ')', '&', '+', '>', '→']).any(|part| {
        let words: Vec<&str> = part.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
        words.split(|w| JOINS.contains(w)).any(|action| {
            let action = format!(" {} ", action.join(" "));
            let has = |word: &&str| action.contains(&format!(" {word} "));
            ACTS.iter().any(has) && !LOOKS.iter().any(|look| action.starts_with(&format!(" {look} ")))
        })
    })
}

#[cfg(test)]
mod tests {
    use super::needs_go;

    #[test]
    fn a_step_that_reaches_others_waits() {
        for step in ["Deploy Portal", "Kabari Andi", "Kasih tahu tim", "Check CI, then deploy", "Cek CI lalu kirim laporan", "HAPUS branch lama", "Pay the invoice"] {
            assert!(needs_go(step), "{step}");
        }
    }

    #[test]
    fn a_step_that_only_looks_does_not() {
        for step in ["Pastikan CI hijau di main", "Check the deploy log", "Lalu cek hasil deploy", "Coba di staging", "Cari tahu sebabnya", "Read the deployment guide", ""] {
            assert!(!needs_go(step), "{step}");
        }
    }
}
