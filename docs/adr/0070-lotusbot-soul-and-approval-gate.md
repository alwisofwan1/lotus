# 0070 — LotusBot: Soul milik user, gate approval milik Rust

- **Status:** Accepted (belum diimplementasi)
- **Date:** 2026-12-05
- **Deciders:** Alwi
- **Mengganti:** [ADR-0065](0065-lead-is-a-conversation-not-a-foreman.md) §3 (nama "Lotus").
  Bagian lain ADR-0065 tetap berlaku.
- **Memperkuat:** ADR-0051 §5, ADR-0056, ADR-0065 §5–6.
- **Terkait:** `plans/lotusbot/research/assistant-architecture.md`, GLOSSARY › LotusBot

## Konteks

ADR-0065 memutuskan satu asisten global di Chat (internal: "Lead", nama terlihat: "Lotus"), tetapi
belum dibangun. Alwi ingin asisten ini seperti ChatGPT/Grok: persona yang bisa diatur user, ingatan,
kabar proaktif, dan nanti computer use. Riset (ChatGPT, Grok, OpenClaw, Claude Code) menunjukkan pola
yang sama: persona dan memory hanyalah teks prompt yang bisa dilihat user, sedangkan keamanan adalah
lapisan terpisah yang ditegakkan host. Docs Claude Code sendiri menyebut CLAUDE.md dan memory "bukan
konfigurasi yang ditegakkan". Di Lotus Chat, `canUseTool` dilewati oleh mode `bypassPermissions` dan
allow rule user, jadi konfirmasi lewat prompt (lubang yang diakui ADR-0065) tidak bisa diandalkan.

## Keputusan

1. **Namanya LotusBot.** Istilah domain untuk asisten itu adalah **LotusBot**; "Lead" tidak dipakai
   lagi. Nama yang terlihat dan diucapkan diambil dari **Soul**, default "LotusBot". Target suara
   mengikuti nama itu. "Lotus" saja berarti app.
2. **Soul, User Profile dan LotusBot Memory adalah tiga file markdown terpisah** di folder kerja
   LotusBot (di state dir Lotus, bukan di project). Soul diedit lewat form (nama, avatar) dan teks
   bebas; LotusBot hanya boleh *mengusulkan* perubahan Soul dan User Profile, yang disimpan setelah user
   setuju. Memory ditulis LotusBot sendiri, dan LotusBot memberi tahu setiap kali ia menulis.
3. **Soul disuntik per giliran**, bukan di system prompt sesi, supaya editan berlaku di giliran
   berikutnya. Aturan inti Lotus tetap di system prompt dan berada di atas Soul. Soul tidak ikut ke
   thread yang didelegasikan.
4. **Soul tidak bisa melonggarkan keamanan, karena keamanan tidak ada di prompt.** Setiap tool Lotus
   punya kelas risiko di Rust. Tool berisiko (merge; hapus chat/task/cell; Abort/Raise cap Factory Run;
   kirim keluar ke Slack/Notion/komentar PR; tutup banyak agen) mengembalikan "pending" dan baru jalan
   setelah user **mengklik** kartu approval, di desktop atau Pocket. "Ya" yang diketik tidak dihitung.
   Tanpa UI yang bisa menjawab, hasilnya tolak.
5. **Gate berlaku untuk LotusBot dan semua thread turunannya**, supaya delegasi bukan jalan memutar.
   Thread Chat biasa tidak berubah.
6. **Proaktif lewat Automation**, dengan output baru "→ LotusBot". Isi ringkasan dirakit aturan tetap;
   LLM dipanggil hanya bila ada hal baru (ADR-0056).
7. **MVP: mode Chat, runner Claude saja.** Codex menyusul.
8. **Computer use di slice 2**, lewat MCP macOS yang dikelola Lotus (kandidat: Peekaboo), karena
   computer use bawaan Claude Code tidak jalan di mode SDK. Mulai dengan probe izin macOS (Screen
   Recording, Accessibility) untuk proses anak Lotus.app. Membaca layar bebas; klik dan ketik hanya di
   app pada allowlist, app lain lewat gate keputusan 4; satu sesi computer use sekaligus.

## Alternatif yang ditolak

- **Konfirmasi lewat prompt (ADR-0065 fase 1)**: bisa dilewati oleh allow rule, bypass mode, atau Soul
  yang ditulis "jangan pernah bertanya". Tidak bisa dites.
- **Gate untuk semua Chat thread**: mengubah perilaku thread yang sudah dipakai, di luar kebutuhan
  LotusBot.
- **Hanya LotusBot yang di-gate**: LotusBot cukup mendelegasikan aksi berisiko ke anak.
- **Persona sebagai form saja / sebagai system prompt sesi**: form terlalu sempit; system prompt
  terkunci sejak sesi mulai, jadi editan baru terasa setelah reset.
- **Vector store / ekstraksi fakta otomatis untuk memory**: lebih mahal dan tidak bisa dilihat user.
- **Mode Code (TUI di PTY)**: tool delegate hanya ada di Chat, approval TUI rapuh, dan suntikan teks
  per giliran terbaca sebagai paste. Satu kelebihannya (computer use bawaan) ditutup oleh keputusan 8.
- **Nama tetap "Lotus"**: bentrok dengan nama app; Alwi memilih nama yang bisa diganti user.

## Konsekuensi

- Field baru per thread untuk peran LotusBot dan jalur suntik Soul per giliran di chat-bridge.
- Registry kelas risiko tool di Rust, dan kartu approval yang menahan eksekusi tool MCP, bukan hanya
  `canUseTool`.
- Automation butuh target output Chat thread.
- Keamanan computer use bergantung pada hasil probe izin macOS; kalau proses anak tidak mewarisi izin,
  MCP computer use harus dijalankan dari proses Lotus sendiri.
