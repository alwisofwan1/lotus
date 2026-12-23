# 0070 — LotusBot: Soul milik user, gate approval milik Rust

- **Status:** Accepted (belum diimplementasi)
- **Date:** 2026-12-05
- **Deciders:** maintainer
- **Mengganti:** [ADR-0065](0065-lead-is-a-conversation-not-a-foreman.md) §3 (nama "Lotus").
  Bagian lain ADR-0065 tetap berlaku.
- **Memperkuat:** ADR-0051 §5, ADR-0056, ADR-0065 §5–6.
- **Terkait:** `plans/lotusbot/research/assistant-architecture.md`, GLOSSARY › LotusBot

## Konteks

ADR-0065 memutuskan satu asisten global di Chat (internal: "Lead", nama terlihat: "Lotus"), tetapi
belum dibangun. Maintainer ingin asisten ini seperti ChatGPT/Grok: persona yang bisa diatur user, ingatan,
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
   Thread Chat biasa tidak berubah. "Turunan" berarti thread yang dimulai LotusBot (atau dimulai oleh
   turunannya), dicatat sebagai garis keturunan, **bukan** posisi di rail: thread yang didelegasikan
   tampil datar di section project-nya, dengan satu baris "Started by LotusBot" di header thread
   (ditambahkan 2026-12-05).
6. **Proaktif lewat Automation**, dengan output baru "→ LotusBot". Isi ringkasan dirakit aturan tetap;
   LLM dipanggil hanya bila ada hal baru (ADR-0056).
7. **MVP: mode Chat, runner Claude saja.** Codex menyusul (gate terminal Codex: #394, di bawah).
8. **Computer use di slice 2**, lewat MCP macOS yang dikelola Lotus (kandidat: Peekaboo), karena
   computer use bawaan Claude Code tidak jalan di mode SDK. Mulai dengan probe izin macOS (Screen
   Recording, Accessibility) untuk proses anak Lotus.app. Membaca layar bebas; klik dan ketik hanya di
   app pada allowlist, app lain lewat gate keputusan 4; satu sesi computer use sekaligus.

9. **Gate juga menutup jalur terminal** (ditambahkan 2026-12-05). Tool bawaan agen (Bash) bisa
   menjalankan `gh pr merge`, `git push` atau `rm` tanpa lewat tool Lotus, dan allow rule user atau
   mode bypass melewati `canUseTool`. Karena itu:
   - LotusBot sendiri **tidak punya Bash**; Write/Edit hanya di folder LotusBot, dan file Soul serta
     User Profile hanya bisa diubah lewat kartu usulan.
   - Thread turunannya tetap punya Bash dan berperilaku seperti thread biasa: mode dan allow rule
     milik user tetap berlaku, jadi test dan build tidak bertanya. Satu tambahan: sebuah PreToolUse
     hook yang mengirim perintah berisiko ke kartu gate yang sama. Hook jalan **sebelum** allow rule
     dan juga di mode bypass (probe `claude -p` 2026-12-05: hook menolak perintah yang cocok dengan
     allow rule, di mode `default` maupun `bypassPermissions`; jalur SDK yang dipakai Chat dites
     2026-12-06 dengan hasil sama, dan `canUseTool` tidak dipanggil sama sekali), jadi `strictPermissions` tidak dipakai;
     ia hanya membuat anak bertanya di setiap perintah (revisi 2026-12-05, menggantikan versi awal
     keputusan ini).
   - ~~Mode `bypassPermissions` ditolak untuk LotusBot dan seluruh turunannya.~~ **Dicabut 2026-12-07:**
     bertanya di setiap aksi membuat LotusBot terlalu repot dipakai. LotusBot baru sekarang
     mulai di "Allow everything", dan LotusBot serta turunannya boleh memakai mode itu. Yang tetap
     berlaku untuk LotusBot sendiri: tanpa Bash dan menulis hanya di foldernya (hook PreToolUse, yang
     juga jalan di mode bypass). Turunannya di mode bypass tidak bertanya sama sekali.
   - **Sisa risiko yang disadari:** pencocokan perintah berisiko bersifat best-effort; perintah yang
     disamarkan bisa lolos. Daftar polanya dites dan bisa ditambah.

10. **Huddle, bukan Board** (ditambahkan 2026-12-05, belum masuk MVP). Diskusi dengan beberapa agent
    yang sudah ada dijalankan LotusBot sebagai moderator: ia bertanya ke tiap agent lewat `tell`,
    meneruskan pendapat yang relevan, dan melapor perbedaan pendapat ke user. Agent tidak melihat
    pesan satu sama lain secara langsung, sesuai temuan ADR-0066 bahwa Board tidak menambah apa-apa.
    Hanya agent yang sedang ikut Huddle yang tampil bersarang di bawah LotusBot. Apakah gate berlaku
    untuk agent biasa selama ikut Huddle diputuskan saat slice Huddle.

11. **Tangan GitHub sebagai tool Lotus bawaan** (ditambahkan 2026-12-05). LotusBot memakai tool
    `lotus_github_*` di Rust, bukan `gh` lewat anak dan bukan MCP server pihak ketiga, supaya tiap aksi
    punya kelas risiko yang pasti dan kartu bisa menyebut target persisnya ("Merge acme-web#412 as
    dev-acme"). Akunnya login `gh` milik user. **Baca** (antrian review, PR/issue/diff, checks,
    pencarian, notifikasi) aman dan masuk MVP, karena ringkasan pagi membutuhkannya. **Tulis**
    (komentar, buat issue, minta reviewer, label/assign, rerun checks, merge, close) selalu lewat kartu
    dan dibangun setelah gate lengkap. Push kode tetap tugas thread di project-nya.
12. **LotusBot hanya memuat MCP Lotus di MVP** (ditambahkan 2026-12-05; dibuka 2026-12-23, lihat
    "Konektor milik user"). Tool tulis dari MCP server
    lain milik user (GitHub, Slack, dan sebagainya) tidak melewati gate Rust. Server lain baru dibuka
    nanti, bersama hook yang meng-gate tool tulisnya.
13. **Teks dari luar tidak dipercaya** (ditambahkan 2026-12-06). Hasil tool yang membawa teks dari
    luar (GitHub, Slack, Notion, halaman web) ditandai *untrusted* di Rust. Kalau dalam satu giliran
    LotusBot sudah menerima hasil seperti itu, delegasi dan `tell` di giliran yang sama butuh klik
    kartu gate, dan kartu menampilkan perintah yang akan dikirim. Alasannya: teks di issue atau PR bisa
    berisi perintah tersembunyi, dan delegasi ke thread yang punya Bash adalah jalan memutar paling
    mudah. Biayanya satu klik untuk permintaan seperti "baca PR ini lalu kerjakan".
14. **Batas biaya** (ditambahkan 2026-12-06). Paling banyak 3 thread turunan LotusBot berjalan
    bersamaan; delegasi berikutnya menunggu giliran. LotusBot Memory paling besar 8 KB; kalau penuh,
    LotusBot harus merangkum dan memberi tahu user. Angka ini bisa diubah di Settings › LotusBot.

## Implementasi gate (tracer #384, 2026-12-07)

- Registry risiko dan gate ada di `apps/desktop/src-tauri/src/chat_runtime/gate.rs`. Handler tool Lotus
  memanggil `ChatRuntime::gate` sebelum aksi; tracer: `lotus_chat_manage` delete.
- Kartu adalah interaction `kind: "gate"` di thread yang **meminta** aksi (LotusBot sendiri atau
  turunannya), bukan di thread LotusBot. Hanya klik di kartu yang menjawabnya; `lotus_chat_tell`
  answer dan voice assistant tidak bisa.
- Jalur terminal: daftar pola di `apps/desktop/scripts/chat-bridge/gate.ts`; hook PreToolUse anak
  mengirim `gate/request` ke host lewat stdio bridge, jadi kartu, timeout 30 menit dan penolakannya
  sama dengan tool Lotus. Approve mengembalikan `allow`, jadi perintah tidak ditanya dua kali.
- "Tanpa UI" berarti jendela utama Lotus tidak ada. Kartu yang turn-nya berhenti ditutup sebagai
  ditolak.

## Registry lengkap (#387, 2026-12-08)

- Setiap tool Lotus punya kelas risiko dan tanda outside-content di
  `apps/desktop/src-tauri/src/chat_runtime/tool_risk.rs`; sebuah tes membaca daftar tool sidecar dan
  gagal kalau ada yang belum diklasifikasi. Tool yang tidak dikenal dianggap berisiko.
- Gate pindah ke satu titik: sidecar MCP memanggil `/v1/gate` sebelum setiap tool dari sebuah chat,
  lalu membungkus hasil dari luar Lotus sebagai `<untrusted-content>`.
- Berisiko saat ini: `lotus_chat_manage` delete, `lotus_chat_merge`, `lotus_chat_discard`,
  `lotus_automation_delete`, dan `lotus_ensure_fleet` yang akan menutup lebih dari satu agen. Belum ada
  tool Lotus untuk Abort/Raise cap Factory Run atau kirim langsung ke Slack/Notion (output automation
  selalu draft), jadi butir itu belum punya tool untuk di-gate.
- Pola Bash: merge PR, merge ke branch terlindung (dicek dari branch aktif), push, hapus rekursif,
  hapus branch paksa, `reset --hard`, komentar/review PR, `curl` ke Slack/Notion, dan menyentuh file
  koneksi Lotus (`lotus-mcp-ipc`).
- **Batas yang disadari:** chat yang meminta menyebut ID-nya sendiri, dan turunan yang punya Bash di
  mode bypass bisa memanggil Lotus langsung. Gate ini pengaman dari salah langkah, bukan dari agen
  yang sengaja menghindar; yang menutupnya hanya mencabut bypass dari turunan LotusBot.

## LotusBot dibangunkan saat anaknya selesai (#393, 2026-12-08)

- Anak langsung LotusBot yang mengakhiri giliran dicatat sebagai belum dilaporkan
  (`chat_runtime/wake.rs`). Termasuk anak yang berhenti karena kartunya ditolak atau kedaluwarsa,
  karena giliran anak itu juga berakhir.
- Saat LotusBot idle dan anak sudah selesai, Lotus mengirim satu pesan `<lotus-notice shown="…">` ke
  LotusBot. Pesan itu berisi nama dan chatId setiap anak, dan LotusBot membaca hasilnya dengan
  `lotus_chat_wait`. Anak yang selesai hampir bersamaan (jeda 1,5 detik) masuk satu pesan.
- Anak yang sudah diambil lewat `lotus_chat_wait` tidak dilaporkan lagi. Kalau LotusBot sedang jalan,
  ia tidak dibangunkan; pengecekan berikutnya terjadi saat gilirannya berakhir.
- Anak yang baru selesai langsung dilaporkan, tanpa jeda settle 10 detik milik `lotus_chat_wait`.
  Kalau anak itu ternyata memulai giliran sendiri, giliran itu akan berakhir dan membangunkan
  LotusBot lagi. Anak yang masih punya background task atau masih verify dicek lagi sebentar kemudian. Anak yang jalan, menunggu
  user, antre, atau kehabisan kuota dicek lagi saat gilirannya berakhir.
- Timeline menampilkan pesan itu sebagai satu baris ("Finished: …"), bukan bubble dari user.
- Biaya: satu giliran LotusBot per kelompok anak yang selesai. Daftar ini hanya di memori, jadi
  restart melupakan yang belum dilaporkan.

## Gate terminal untuk anak Codex (#394, 2026-12-08)

- Codex menjalankan tool di prosesnya sendiri, jadi hook SDK tidak bisa dipakai. Diprobe di Codex
  0.174: hook dari config sesi tercatat `untrusted` dan tidak pernah jalan. Hanya hook di
  `~/.codex/hooks.json` yang sudah di-trust user yang jalan. Hook itu jalan juga di full access dan
  untuk perintah yang diizinkan rules user (`git push -u origin`), dan `deny`-nya menghentikan
  perintah. `permissionDecision: "ask"` diabaikan di full access.
- Lotus mendaftarkan hook sendiri, `codex-gate.sh` (PreToolUse, matcher `Bash`, timeout 1900 detik),
  lewat `codex_hooks.rs`. User men-trust-nya sekali di `/hooks` Codex. Entri diganti di tempat, jadi
  kunci trust (berdasar posisi) tidak bergeser.
- Script hanya bekerja di proses Codex yang dijalankan bridge untuk turunan LotusBot (env
  `LOTUS_CODEX_GATE_URL`). Ia mengirim payload ke endpoint lokal bridge (`codex-gate.ts`, token
  acak per bridge), yang memakai pola dan kartu yang sama dengan `gate.ts`, lalu mencetak jawabannya.
  Kalau endpoint gagal, script menolak perintahnya.
- Selama hook belum di-trust (dicek dengan `hooks/list` saat sesi dibuka), chat memakai
  `approvalPolicy: "untrusted"` sebagai cadangan. Perintah berisiko dapat kartu, sisanya diterima
  sesuai mode chat. Perintah yang diizinkan rules user lolos di jalur cadangan; hanya hook yang
  menangkapnya. Lotus mencatat peringatan di log kalau hook belum di-trust.
- Dicek e2e dengan Codex asli di `CODEX_HOME` sementara: kartu ditunggu 70 detik tanpa terpotong,
  `deny` menghentikan `git push`, perintah aman lewat dalam ~40 ms. Jalur cadangan menolak push dan
  menjalankan `touch`/`git status`.
- Chat remote (SSH): lihat bagian berikut (#395).

## Gate terminal untuk anak remote (#395, 2026-12-08)

- Chat Claude remote dijalankan Lotus Host di mesin SSH (`claude -p`, bukan SDK). Desktop mengirim
  `gate: true` saat spawn anak LotusBot. Host lalu menambahkan hook PreToolUse lewat `--settings`,
  yaitu host itu sendiri dijalankan ulang dengan `--gate-hook`. Diprobe 2026-12-08: hook dari
  `--settings` jalan di mode bypass, menerima env dari Claude, dan `deny`-nya menghentikan perintah.
- Daftar pola pindah ke `packages/host/src/core/risky-commands.ts`; chat-bridge desktop mengimpornya,
  jadi chat lokal dan remote memakai satu daftar.
- Perintah berisiko menunggu di socket approval cell. Host menampilkannya sebagai part `gate`; desktop
  tidak menggambar part itu, tapi memanggil gate Rust yang sama (kartu, 30 menit, cek garis LotusBot,
  tanpa jendela = tolak) lalu mengirim putusannya ke `/v1/chat-cell/gate`. Yang memutuskan tetap Rust.
- Host menahan paling lama 31 menit. Kalau desktop tidak menjawab (Mac tidur, link putus), host
  menolak sendiri. Putusan yang gagal terkirim dikirim ulang saat stream memutar ulang part itu.
- Flag `gate` disimpan di `SavedSpawn`, jadi cell yang dipulihkan setelah host restart tetap di-gate.
- Belum: Codex remote, dan kartu gate di Pocket (#392). Pocket menampilkan part `gate` sebagai part
  yang tidak dikenal.

## Delegasi ke mesin SSH (#396, 2026-12-08)

- `lotus_chat_machines` (aman, read-only) membaca alias shell dari `~/.ssh/config` dan project Lotus Host
  di tiap mesin (20 dtk per mesin, paralel). `lotus_chat_delegate` mendapat `machine`; `cwd` jadi path di
  mesin itu, dan folder yang belum jadi project ditambahkan otomatis seperti pemilih New Chat.
- Hanya LotusBot sendiri, hanya Claude, tanpa `worktree`/`verify` (keduanya membaca git di Mac). Codex
  remote menunggu gate Codex di host.
- Host sebelum #395 membuang `gate: true` tanpa error. Karena itu sebelum spawn anak remote yang di-gate,
  desktop menanyakan action `gate` ke host; host lama ditolak ("update lotus-host"), gagal = tolak.
- Live di VPS: delegate → anak remote dengan parent LotusBot → kartu push di-Approve → push jalan →
  LotusBot dibangunkan dan membaca hasil dengan `lotus_chat_wait`.

## Gate terminal untuk anak Codex remote (#398, 2026-12-08)

- Pola #394, dijalankan host: saat spawn Codex yang di-gate, host menulis `<state dir>/host-codex-gate.sh`
  dan entry-nya di `~/.codex/hooks.json` mesin itu (di tempat yang sama, supaya trust tidak hilang).
  Skrip keluar diam tanpa `LOTUS_GATE_SOCKET`, jadi sesi Codex lain di mesin itu tidak terganggu; hook
  yang tidak bisa menjawab menolak.
- `hooks/list` memutuskan: hook trusted → policy chat apa adanya; belum trusted → policy `untrusted` dan
  approval Codex jadi kartu untuk perintah berisiko (perintah yang di-allow rules Codex lolos di jalur ini).
- Probe `gate` sekarang membawa `gates: ["claude","codex"]`; desktop mengizinkan anak Codex remote hanya
  bila `codex` tercantum (host #395 tidak menyebutnya).
- Spawn remote diberi 60 dtk (cold `codex app-server` di VPS ~10 dtk melewati batas 10 dtk dan
  meninggalkan cell yatim); delegate yang gagal mengirim pesan pertama menghapus chat kosongnya.

## Worktree dan verify untuk anak remote (#397, 2026-12-08)

- Git anak remote berjalan di host: route baru `POST /v1/chat-git/:op` (`worktree`, `commits`,
  `delegated`, `merge`, `discard`). Worktree ada di `<state dir host>/chat-worktrees/<slug>-<hex>`, dibuat
  hanya dari project host; merge/discard hanya di dalam folder itu.
- Spawn menerima `cwd` bila folder itu ada di dalam project atau chat worktree host. Thread anak tetap
  memakai project asal sebagai `workspaceId`.
- Target merge anak LotusBot = branch yang sedang di-checkout di main worktree repo asalnya (folder
  LotusBot sendiri bukan repo). Ini juga memperbaiki merge anak LotusBot lokal, yang sebelumnya selalu
  gagal karena membaca git di folder LotusBot.
- Verifier anak remote jalan di mesin yang sama; host menghitung commit-nya. Host lama menjawab 404
  router → ditolak "update lotus-host". Panggilan chat-git diberi 60 dtk.
- Hapus chat remote: bila tidak ada chat lain di worktree itu, desktop memanggil op `reap`. Host menghapus
  worktree dan branch hanya bila tidak ada kerja yang hilang (aturan sama dengan Mac: tanpa file
  uncommitted, semua commit sudah ada di branch utama menurut `git cherry`).

## Kartu approval di Pocket (#392, 2026-12-08)

- Daftar sendiri, bukan lewat cell: desktop `GET /api/chat/gates` dan `POST /api/chat/gates/:id`
  (`{approve}`), host `GET/POST /m/approvals`. Jawaban dari HP masuk ke `answer_gate` yang sama dengan
  kartu desktop, jadi jawaban pertama menang; jawaban yang terlambat dapat 409.
- Pocket membaca daftar tiap 3 dtk hanya selama Home tampil (tidak ada push). Kartu tampil di Needs you
  dengan geser Approve/Reject dan tanpa tombol buka chat. Host tanpa desktop Chat menjawab daftar kosong.

## Soul: nama, avatar, persona (#383, 2026-12-08)

- `soul.md` di folder LotusBot: header singkat (`name`, `avatar`) lalu teks Soul. Rust satu-satunya yang
  membaca dan menulis (`chat_runtime/soul.rs`); file hilang = nama "LotusBot", avatar inisial.
- Teks Soul dibaca dari disk tiap pesan dan dikirim sebagai `soul` di `turn/start`, hanya untuk thread
  LotusBot sendiri. Bridge menaruhnya di blok `<lotus-instructions>` di bawah judul yang bilang Soul
  tidak bisa mengubah aturan inti. Dipotong di 4 KB; Settings memberi peringatan bila lebih.
- Simpan Soul mengganti judul dan agent name thread LotusBot, jadi rail, header, kartu Pocket dan
  target suara ikut nama baru. Avatar dibaca ulang saat rail berubah; kartu Pocket membawa `avatar`.
- Thread LotusBot yang dibuat ulang (sesudah dihapus) mengambil nama dari `soul.md`, bukan nama default.
- Ganti nama LotusBot dari header atau menu rail (Rename maupun Rename agent) menyimpan nama baru ke
  `soul.md` dengan aturan yang sama (satu baris, ≤40 karakter, tanpa titik dua); avatar dan teks Soul
  tetap. Nama yang ditolak tidak mengubah apa pun dan pesan error tampil (2026-12-09).

## User Profile dan Memory (#386, 2026-12-08)

- `profile.md` (About you) dan folder `memory/` (index `MEMORY.md` + satu file per catatan) di folder
  LotusBot. Rust membaca dan menulis untuk Settings (`chat_runtime/memory.rs`); LotusBot sendiri menulis
  Memory dengan Write/Edit, dan tidak pernah menulis Profile.
- Tiap pesan ke thread LotusBot membawa `profile` (dipotong 4 KB), `memoryIndex` (dipotong 2 KB) dan
  `memoryCap` di `turn/start`. Catatan lain dibaca LotusBot dengan Read hanya saat perlu. Anak LotusBot
  tidak mendapat keduanya.
- Index dikirim per baris utuh sampai 2 KB. Bila ada baris yang tertinggal, baris terakhir memberi
  tahu LotusBot berapa baris hilang dan memintanya memendekkan index; Settings menandai Index "Over 2 KB".
- Batas Memory: `lotusbot.memoryCapKb`, default 8 KB, pilihan 4/8/16/32. Hook PreToolUse di bridge
  menghitung isi file sesudah Write/Edit/MultiEdit di `memory/` dan menolak bila total melewati batas,
  dengan pesan "Summarise first". Tulisan yang tidak menambah ukuran selalu lolos, jadi meringkas tetap
  bisa sesudah batas diturunkan.
- Aturan inti: setiap tulisan Memory disebut di balasan. Di chat LotusBot, balasan penutup giliran
  menampilkan chip "Remembered · nama" per catatan yang ditulis; klik membuka Settings › LotusBot.
- Settings: About you dengan starter; Memory dengan strip ukuran, Index di "Always read", edit di
  tempat, hapus langsung dengan Undo 5 detik (hapus sungguhan sesudahnya, atau saat Settings ditutup).
  Hapus catatan juga menghapus barisnya di index.
- **Risiko terbuka (teks luar di Memory):** index ikut terkirim di setiap pesan, dan tulisan Memory tidak
  butuh kartu. Teks dari GitHub/Notion/web bisa disalin ke Memory dan bertahan. Sekarang hanya ditahan
  oleh aturan prompt: judul index menyebutnya data, bukan instruksi, dan aturan inti melarang menyalin
  `<untrusted-content>` ke Memory. Penguat berikutnya: tulisan Memory sesudah membaca konten luar dalam
  satu giliran ikut minta klik, memakai flag outside-content dari #387.

## Usulan perubahan Soul dan User Profile (#389, 2026-12-09)

- Tool Lotus `lotus_propose_change` (`target` soul/profile, teks utuh yang baru, `title`, `reason`).
  Rust (`chat_runtime/proposal.rs`) hanya menerimanya dari thread LotusBot sendiri, bukan dari anaknya,
  lalu menampilkan kartu `kind: "proposal"` di chat LotusBot dengan teks lama dan baru. Kartu memakai
  mesin yang sama dengan gate (`wait_for_card`/`close_card`): 30 menit, dan "ya" yang diketik tidak
  menyimpan apa pun. Hanya di desktop (diputuskan 2026-12-09): Pocket tidak bisa menampilkan baris
  lama dan baru, jadi kartu ini tidak ada di Needs you dan jawaban dari HP ditolak.
- Hanya klik Apply yang menulis file. Soul menyimpan nama dan avatar; yang diganti hanya teksnya.
  Keep current, timeout, atau tidak ada window: file tidak berubah, dan LotusBot diberi tahu.
- File yang diedit di Settings selama kartu menunggu tidak pernah ditimpa: kartu mematikan Apply
  begitu teks di disk berbeda dari teks lama, dan Rust memeriksa lagi saat klik (hasil `stale`).
- Bridge menolak Write/Edit/MultiEdit LotusBot ke `soul.md` dan `profile.md` (huruf besar-kecil
  diabaikan, karena folder macOS juga begitu) dan menunjuk ke `lotus_propose_change`.

## Output Automation "→ LotusBot" (#385, 2026-12-09)

- Automation `agent_prompt` punya output baru `toLotusBot` (config `to_lotusbot`), dikirim otomatis
  sesudah run seperti DM. Gagal kirim tidak menggagalkan run; hasilnya `content.lotusbot`.
- Hasil masuk ke chat LotusBot sebagai event `thread/posted` (blok "Automation · nama", bukan bubble),
  dipotong 4.000 karakter. **Tidak ada giliran dan tidak ada panggilan model** (diputuskan 2026-12-09:
  tanpa biaya). Thread LotusBot dibuat bila belum ada.
- Unread memakai kolom baru `last_posted_at`, bukan `last_turn_ended_at`, supaya alert "agent selesai"
  tidak berbunyi untuk hasil Automation.
- Pesan user berikutnya ke LotusBot membawa semua blok sejak `turn/started` terakhir, masing-masing di
  `<untrusted-content source="automation: …">`, di bawah judul yang menyebutnya data. Giliran itu
  dihitung sudah membaca konten luar (#387), jadi prompt yang diteruskan ke agen lain butuh klik.
- Batas per giliran: 5 hasil terbaru dikirim utuh; yang lebih lama hanya satu baris (nama + waktu),
  paling banyak 20 baris, sisanya dihitung. Run per jam selama akhir pekan (~48 hasil) tidak membanjiri
  satu pesan.
- Hanya desktop (diputuskan 2026-12-09): Pocket belum punya daftar chat. Notifikasi HP bisa jadi task
  terpisah.

## Tool baca GitHub untuk LotusBot (#390, 2026-12-09)

- Empat tool Lotus, semuanya GET dengan **setiap** login github.com di `gh` (`hosts.yml`, akun aktif
  dulu; diputuskan 2026-12-09: user memakai dua akun). Antrian review, search dan notifikasi diambil per
  login lalu digabung (satu item sekali, diberi label login); satu PR/issue dibaca oleh login pertama
  yang bisa. Login yang gagal disebut di hasil, tidak menggagalkan yang lain. Lewat
  `GhCli::read_for_review`: `lotus_github_review_queue` (PR open yang minta review user),
  `lotus_github_read_item` (satu PR/issue: deskripsi, komentar, dan untuk PR juga branch, checks,
  review, komentar baris, daftar file dan diff), `lotus_github_search` (sintaks search GitHub),
  `lotus_github_notifications` (notifikasi belum dibaca; tidak menandai dibaca).
- `repo#12` tanpa owner dicari di repo yang bisa dibuka login itu; bila lebih dari satu, tool minta
  `owner/repo#12`. Setiap hasil diawali `GitHub as <login>` (atau `a and b`). Tanpa login gh: error yang menyuruh
  `gh auth login`.
- Batas ukuran: deskripsi 6.000 karakter, komentar 1.500 dan 30 terbaru, diff 40.000 total dan
  8.000 per file; file sisanya tetap terdaftar.
- Registry: keempatnya `Safe` dengan flag konten luar, jadi hasilnya dipagari `<untrusted-content>`
  dan delegate/tell sesudahnya di giliran yang sama butuh kartu (#387).
- Hanya ditawarkan di Chat (`CHAT_ONLY_TOOLS`), tidak di pane Code. `lotus_github_read` lama tetap
  khusus PR review Automation. LotusBot sudah hanya memuat MCP Lotus (`strictMcpConfig`, §12).

## LotusBot tidak membuka file secret (2026-12-09)

- Ditemukan saat test #390: LotusBot membaca `.mcp.json` sebuah repo kerja, dan token di dalamnya ikut
  terkirim ke model dan tersimpan di log sesi Claude. LotusBot boleh membaca di mana saja; hanya menulis
  yang dibatasi ke foldernya.
- Diputuskan (Alwi, opsi A): hook PreToolUse LotusBot menolak `Read`, `NotebookRead` dan `Grep` dengan
  `path` ke file secret, juga lewat symlink: `.env`/`.env.*` (kecuali example/sample/template/dist),
  `.mcp.json`, `.claude.json`, `.netrc`, `.npmrc`, `.pypirc`, `.git-credentials`, `lotus-mcp-ipc.json`,
  `key.properties`, `*.pem|key|p12|pfx|keystore|jks`, kunci SSH privat, `credentials*`, `secret(s).*`,
  dan isi `~/.ssh`, `~/.config/gh`, `~/.aws`, `~/.docker`, `~/.gnupg`, `~/.kube` (`*.pub` dan
  `known_hosts` boleh). Aturan inti LotusBot juga menyebutnya.
- `Grep` di luar folder LotusBot hanya boleh menyebut file (`files_with_matches` atau `count`), tidak
  menampilkan baris (`output_mode: content` ditolak; diputuskan 2026-12-09, opsi B). Baris dari file
  secret di dalam folder repo jadi tidak keluar; file yang dipilih dibuka dengan Read, yang dicek namanya.
  Di folder LotusBot sendiri (Memory) Grep tetap normal.
- Batas yang diketahui: token di file biasa (mis. `config.ts`) tidak dikenali, karena yang dicek nama
  file, bukan isinya; dan anak LotusBot (punya Bash) tidak dibatasi seperti ini.

## Ringkasan pagi (#388, 2026-12-09)

- Aksi Automation baru `morning_summary` (crate `lotus-automation` › `morning_summary.rs`), jadwal
  biasa (`schedule`), keluaran ke chat LotusBot. Aturan tetap mengumpulkan tiga daftar: PR yang menunggu
  review (setiap login `gh`, seperti tool #390), chat yang menunggu jawaban, dan task in-review
  (`src-tauri/src/morning_brief.rs`).
- Kunci item dibandingkan dengan brief terakhir yang terkirim (`last_result`). Tidak ada yang baru:
  tidak memanggil model, tidak ada pesan, run tercatat "nothing to report". Ada yang baru: satu
  panggilan model murah yang tersegel (tanpa tool/MCP, ADR-0056) menulis kalimat pembuka dan memilih
  item "Start here"; daftarnya disusun Lotus, pilihan model yang tidak ada di daftar diganti. Model
  gagal: tetap terkirim dengan kalimat pembuka polos.
- Item yang masih menunggu lebih dari 2 hari muncul lagi ("still waiting"), paling sering sekali per 2
  hari (diputuskan Alwi 2026-12-09, opsi A). Waktu terakhir sebuah item diangkat disimpan per kunci di
  hasil brief (`raised`). Pagi tanpa item baru dan tanpa item yang jatuh tempo tetap tanpa pesan.
- Task in-review tidak ikut "still waiting" (diputuskan Alwi 2026-12-09, opsi A): agent tidak pernah
  menutup task, jadi task lama akan membangunkan brief setiap 2 hari. Task hanya muncul saat baru masuk
  ke in-review.
- Brief baru juga muncul di atas window Lotus, di tampilan mana pun (diputuskan Alwi 2026-12-09, opsi A,
  `mockups/lotusbot-brief-arrival.html`): tumpukan kartu kecil di pojok kanan bawah; klik membukanya
  sebagai lembar di atas window, jadi pengguna tetap di tempatnya, dengan tombol ke LotusBot. Hanya
  window Lotus, tidak di Pocket. "Sudah dilihat" disimpan per waktu brief di Mac ini, jadi brief yang
  datang saat Lotus tertutup tampil saat Lotus dibuka (`lotusbot_latest_brief`).
- Setelah ditutup, brief hari itu dibuka lagi dari satu baris di rail Code/Chat, di bawah Tasks
  (diputuskan Alwi 2026-12-09, opsi A). Baris hanya ada di hari brief datang. Stiker yang melayang
  sepanjang hari ditolak: menutupi kerja dan melanggar "rail tetap tenang".
- Dinyalakan dari Settings › LotusBot › Morning summary (diputuskan Alwi, opsi B): satu saklar membuat
  satu Automation biasa, yang tetap tampil di Automations. Hari kerja 08:00 secara default.
- Di chat, brief tampil sebagai kartu "Cover" (diputuskan Alwi, opsi B,
  `mockups/lotusbot-morning-brief.html`): gambar sampul yang warnanya ditentukan tanggal, tanggal dan
  jam tegak di samping, kotak "Start here" dengan stiker, lalu daftar. PR dibuka di Lotus Browser,
  chat di Chat, task di Tasks. Teksnya tetap ikut sebagai `text`, yang dibaca LotusBot.

## Tool tulis GitHub untuk LotusBot (#391, 2026-12-09)

- Delapan tool di Rust (`src-tauri/src/github_write.rs`): `lotus_github_comment`, `_create_issue`,
  `_request_reviewers`, `_labels`, `_assignees`, `_rerun_checks`, `_merge`, `_close`. Semuanya
  `Risky` di `tool_risk.rs`, jadi dari pohon LotusBot tidak ada yang sampai ke GitHub sebelum klik.
- Kartu dibuat dari argumen yang sama dengan yang dipakai tulisannya (`github_write::card`), dan
  tulisannya memeriksa argumen itu lagi. Kartu menyebut target persis (`owner/repo#12`), perubahan
  persis (teks komentar, label +/−, cara merge) dan login: "… as dev-one".
- Target harus lengkap. `repo#12` ditolak sebelum ada kartu, karena pencarian owner seperti di tool
  baca akan memilih target sesudah klik.
- Login: `as` kalau itu salah satu login gh, kalau tidak login aktif. Sama di kartu dan di tulisan.
- Cara merge dipilih LotusBot dan wajib disebut; kartu menampilkannya, dan kalau salah, pengguna
  klik Reject (diputuskan Alwi 2026-12-09). Ini menggantikan "dipilih di kartu" di tiket: kartu
  pilihan butuh jenis kartu baru di desktop dan Pocket.
- Panggilan memakai `GhCli::write_for_lotusbot`: hanya path `/repos/…`, hanya POST/PATCH/PUT/DELETE.
  Push kode tidak ada di sini; itu tetap tugas chat project.
- Chat biasa (di luar pohon LotusBot) memakai tool ini tanpa kartu, sama seperti tool lain (§5).
  Chat itu sudah punya Bash dan `gh` sendiri, jadi tool ini tidak menambah kuasa baru. Sempat
  dibatasi hanya untuk LotusBot (9029153), lalu dibuka lagi setelah tes live: penolakan membuat
  pengguna bekerja dua kali (diputuskan Alwi 2026-12-09).

## Audit spec #381 (2026-12-09)

- `lotus_close_cell` sekarang `Risky`: ia menghentikan agent dan menghapus pane, yaitu "delete a
  cell" di spec. Kartunya: "Close an agent and remove its pane" + paneId.
- Bangun dari Lotus (wake) bukan pesan pengguna: kalau LotusBot sudah membaca konten luar sebelum
  wake, delegasi di turn wake tetap butuh kartu (§13).
- Story 44 di spec ("bypassPermissions refused") sudah diganti oleh §9 (2026-12-07): LotusBot
  berjalan di bypassPermissions; tanpa Bash, tulis hanya di foldernya, dan blok Soul/Profile tetap
  dijaga hook.
- Sesuai desain: story 8 (LotusBot dibangunkan, lalu membaca hasil dengan `lotus_chat_wait`) dan
  story 14 (label "Lotus" di Live Voice adalah asisten suara terpisah; dikte Chat memakai nama Soul).
- Dipindah ke task baru: chat LotusBot di Pocket (story 39) → #399; agent terminal/Code di brief
  (story 36) → #400; hasil chat anak sebagai konten luar → #401.

## Hasil chat anak sebagai konten luar (#401, 2026-12-09)

- Hasil `lotus_chat_wait` dan `lotus_chat_read` ditandai untrusted kalau chat yang dibaca pernah
  membawa teks dari luar. Lotus melihat timeline chat itu (`tool_risk::item_reads_outside`): tool
  Lotus yang outside, MCP server lain (Slack, Notion, browser), WebFetch/WebSearch, atau perintah
  `gh`, `curl`, `wget`. Sesudahnya delegasi dan tell di turn itu butuh kartu, sama seperti §13.
- Penilaian dilakukan **sesudah** tool selesai (`/v1/gate/after`), bukan di `/v1/gate`: tes live
  menunjukkan anak baru menjalankan `gh` saat LotusBot sudah menunggu, jadi cek sebelum wait selalu
  bilang bersih. Kalau Lotus tidak bisa menjawab, sidecar menganggap hasilnya konten luar.
- Hasil chat yang hanya kerja lokal (test, build, git) tetap polos, jadi delegasi berantai biasa
  tidak memunculkan kartu.
- Best-effort, sama seperti pola perintah berisiko. Web search Codex tampil sebagai item `search`,
  sama dengan Grep, jadi tidak dikenali.

## Agent terminal di morning brief (#400, 2026-12-09)

- Bagian "Agents waiting for you" (dulu "Chats waiting for you") juga memuat pane terminal di Code
  dan di canvas yang hook-nya bilang `needs-input`. Sumbernya fleet yang dikirim window dan status
  turn dari hook agent (`McpIpcState::pane_turn`), bukan tebakan dari output PTY.
- Key `pane:<paneId>@<waktu hook>`: tunggu yang sama tidak dianggap baru, pertanyaan berikutnya baru.
- Klik baris: pane Code difokuskan; pane canvas membuka Canvas.
- Batas: status hook hanya ada di memori. Sesudah Lotus dibuka ulang, pane yang sudah menunggu
  sebelumnya baru muncul setelah hook-nya berbunyi lagi. Toggle Settings tetap satu ("Agents
  waiting for you"), untuk chat dan pane.

## LotusBot lebih interaktif, paket A (#402, 2026-12-10)

Dari riset benchmark asisten (ChatGPT, Claude.ai, Gemini, dan lain-lain), tiga ide kecil tanpa
panggilan model tambahan:

- **Kartu pertanyaan.** Catatan inti LotusBot menyuruhnya memakai AskUserQuestion saat user harus
  memilih: 2–4 opsi, saran pertama dengan "(Recommended)". Chat sudah menggambar kartunya. Ya/tidak
  untuk aksi berisiko tetap memakai kartu approval.
- **Feedback brief.** Tiap baris punya jempol atas, jempol bawah, dan pin. Jempol bawah
  menyembunyikan item itu dari brief selama 7 hari (host membuangnya saat gather); setelah itu
  vote-nya dihapus dan item muncul lagi kalau masih menunggu (diputuskan 2026-12-10, supaya salah
  klik tidak menghilangkan item penting selamanya). Jempol atas dan baris
  "Tomorrow, focus on" masuk ke prompt penulis brief sebagai catatan dari user, dan penulis tidak
  boleh menyebut item yang tidak ada di daftar. Baris tanpa pin di brief dari hari sebelumnya
  dibuat pudar. Disimpan di `<lotusbot>/brief-feedback.json`, bukan di Memory. Mockup menulis
  "Tomorrow, also cover", tetapi brief tidak bisa menambah sumber baru, jadi labelnya diganti
  "focus on" supaya jujur.
- **Chip Memory dan Off the record.** Chip "Remembered" membuka isi catatan dengan Edit, Forget
  (bisa Undo, index ikut dipulihkan) dan All memory. Off the record adalah saklar per thread yang
  disimpan di memori proses: selama menyala, tiap turn membawa `offRecord`, turn diberi tahu untuk
  tidak menyimpan, dan hook PreToolUse menolak semua tulisan di bawah `memory/`. Mockup memakai
  model satu pesan, tetapi pesan yang antre membuat flag per pesan rumit, jadi dipilih saklar.

## Konektor milik user (2026-12-23)

- Pemicu: LotusBot menolak link thread Slack ("tidak punya tool"), padahal konektor Slack user bisa
  membacanya. Penyebabnya `strictMcpConfig` dari §12. Sekarang LotusBot memuat semua konektor yang
  dimiliki Claude user (Slack, Drive, Meetings, dan lain-lain), dengan hook yang dijanjikan §12.
- `scripts/chat-bridge/connectors.ts`: tool yang ditandai `readOnly` oleh server-nya langsung jalan.
  Semua yang lain, termasuk yang tidak bertanda atau tidak dikenal, menunggu kartu gate yang sama.
  Kartu menampilkan semua argumen (dipotong di 6.000 karakter, dengan jumlah sisanya).
- **Batas yang disadari:** tanda `readOnly` berasal dari server konektor. Server yang salah menandai
  tool tulisnya lolos tanpa kartu.
- Hasil konektor, WebFetch dan WebSearch dihitung konten luar (§13): model diberi tahu bahwa itu data,
  dan delegasi sesudahnya di giliran yang sama butuh kartu. Sebelumnya WebFetch/WebSearch milik
  LotusBot sendiri tidak dihitung.
- Browser lain (Playwright, Chrome DevTools) disembunyikan; LotusBot memakai Lotus Browser.
- `lotus_github_read_item` juga membaca repo (`owner/repo`, `owner/repo@branch`) dan `path` di dalamnya,
  untuk repo yang belum di-clone. File secret ditolak menurut namanya.
- Chat anak dan chat biasa tidak berubah.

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
- **Anak delegasi bersarang di bawah LotusBot**: rail LotusBot jadi daftar kerja kedua; Maintainer ingin
  kerja yang didelegasikan tampil di rail biasa.
- **Diskusi sebagai ruang bersama (Board)**: sudah ditolak di ADR-0066.
- **GitHub lewat anak dengan `gh`**: lambat, sekitar 4× token, dan gate-nya hanya pencocokan pola.
- **GitHub MCP server pihak ketiga**: tool tulisnya di luar registry risiko Lotus.
- **Teks dari luar hanya ditandai, tanpa kartu**: tanda di prompt bisa diabaikan model; hook pola
  hanya menangkap perintah yang dikenal.
- **Tanpa batas biaya, hanya tampilan pemakaian**: agent kira-kira 4× token, multi-agent sekitar 15×;
  tanpa batas, satu giliran bisa memulai banyak thread sekaligus.
- **Nama tetap "Lotus"**: bentrok dengan nama app; Maintainer memilih nama yang bisa diganti user.

## Konsekuensi

- Field baru per thread untuk peran LotusBot dan jalur suntik Soul per giliran di chat-bridge.
- Registry kelas risiko tool di Rust, dan kartu approval yang menahan eksekusi tool MCP, bukan hanya
  `canUseTool`.
- Automation butuh target output Chat thread.
- Chat-bridge butuh PreToolUse hook dan daftar tool yang dibatasi per thread untuk pohon LotusBot.
- Anak LotusBot yang sedang coding tidak berhenti di setiap perintah, hanya di perintah berisiko.
  Memperketat semua Bash ditolak karena membuat anak terus berhenti minta izin.
- Keamanan computer use bergantung pada hasil probe izin macOS; kalau proses anak tidak mewarisi izin,
  MCP computer use harus dijalankan dari proses Lotus sendiri.
