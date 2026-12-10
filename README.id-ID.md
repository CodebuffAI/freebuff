# Freebuff

[English](./README.md) | [简体中文](./README.zh-CN.md) | Bahasa Indonesia

**Agent coding AI gratis terbesar, digunakan oleh lebih dari satu juta developer.** Penggunaan tanpa batas model coding yang kuat, didanai oleh iklan — tanpa langganan, kartu kredit, atau API key.

[Freebuff](https://freebuff.com) menghadirkan agent coding khusus dan model kelas frontier (termasuk DeepSeek V4.1 Flash, yang setara dengan Claude Opus 5 pada benchmark) ke desktop, browser, terminal, dan ponselmu. Dibangun oleh tim di balik [Codebuff](https://codebuff.com) dan didukung oleh Y Combinator.

## Pilih Freebuff-mu

| Produk | Fungsinya | Mulai |
| --- | --- | --- |
| **Freebuff Desktop** | Jalankan beberapa coding agent secara paralel secara lokal di macOS, Windows, dan Linux | [Unduh Freebuff Desktop](https://freebuff.com) |
| **Freebuff Browser Workspace** | Tulis kode, bangun dan deploy aplikasi, dan chat dengan AI di browsermu | [Buka di browser](https://freebuff.com/app) |
| **Freebuff CLI** | Ngoding dari terminal mana pun di samping editormu | [Install CLI](https://freebuff.com/cli) |
| **Freebuff Website & App Builder** | Bangun dan host aplikasi full-stack dan website secara gratis | [Bangun aplikasi](https://freebuff.com/app-builder) |
| **Freebuff Chat** | Riset, rencanakan, dan berpikir dengan AI chat gratis | [Mulai chat](https://freebuff.com/chat) |

Aplikasi Freebuff untuk iOS dan Android memungkinkanmu mengikuti dan melanjutkan chat dari ponselmu, termasuk chat yang sedang berjalan di komputermu saat Freebuff Desktop terbuka: [unduh aplikasi mobile](https://freebuff.com/mobile).

## Mulai cepat

Jalankan Freebuff di proyek mana pun dari terminalmu:

```bash
npm install -g freebuff
cd ~/my-project
freebuff
```

Lalu jelaskan apa yang kamu inginkan. Freebuff akan menemukan file yang relevan, membuat perubahan, dan menjalankan pemeriksaan yang penting untuk proyekmu.

## Model

Freebuff menyertakan katalog model coding terdepan yang telah dikurasi. Pemilih reguler saat ini menawarkan:

| Model | Akses | Paling cocok untuk |
| --- | --- | --- |
| **DeepSeek V4.1 Flash Fast** | Gratis (akses penuh dan terbatas) | DeepSeek V4.1 Flash dengan kecepatan penuh, konteks 1M; setara dengan Claude Opus 5 pada benchmark; default pada akses penuh |
| **DeepSeek V4.1 Flash** | Gratis (akses penuh dan terbatas) | Model DeepSeek yang sama dengan kecepatan stabil, konteks 1M |
| **DeepSeek V4.1 Flash Efficient** | Gratis (akses penuh dan terbatas) | Mode efisien dari model DeepSeek yang sama; default pada akses terbatas tanpa paket, dan di mode Chat |
| **Solar Pro 4** | Gratis (akses penuh dan terbatas) | Model Upstage yang lebih besar dan lebih kuat; konteks 500K, teks saja |
| **Solar Mini 4.5** | Gratis (akses penuh dan terbatas) | Model Upstage yang cepat dan ringkas; konteks 500K, teks saja |
| **Beam 1.0**, **Glyph Cluster**, dan **Nemotron 3.5 Lightning** | Gratis (akses penuh dan terbatas) | Model eksperimental gratis; konteks 256K |
| **GPT-6 Luna** | Akses penuh; paket berbayar opsional pada akun yang lebih baru | Serba bisa dan kuat dengan gambar bawaan; konteks 1M |
| **Muse Spark 1.3** | Paket berbayar opsional | Model coding agen dari Meta; konteks 1M. Saat sibuk atau tidak tersedia, ia menjawab menggunakan DeepSeek V4.1 Flash agar kamu tidak perlu menunggu |
| **Muse Ember** | Paket berbayar opsional | Model coding Meta yang cepat; konteks 375K |
| **Claude Haiku 5.5 · 100k context** | Paket berbayar opsional | Model Anthropic yang cepat; jendela konteks 100K |
| **GPT-6.1 Terra** | Paket berbayar opsional | Model OpenAI; konteks 1M, gambar |

**Gemini 3.1 Flash Lite** menjalankan tugas khusus seperti pencarian file dan riset di latar belakang, bukan muncul di pemilih model utama. Model dapat dilayani dari build terkuantisasi (`Q8_0`).

Freebuff Desktop juga dapat menjalankan agent Claude Code dan Codex yang terinstall secara lokal di tab menggunakan akun provider yang sudah kamu miliki, atau menghubungkan langganan ChatGPT atau API key milikmu sendiri; model-model terhubung tersebut terpisah dari katalog gratis bawaan Freebuff.

## Cara Freebuff bekerja

Freebuff menggunakan 9 subagent khusus alih-alih mengirim setiap tugas melalui satu model dan satu prompt. Bergantung pada tugasnya, agent mengumpulkan konteks, merencanakan, mengedit atau meneliti, menjalankan tool, dan meninjau hasilnya.

- **Konteks codebase** — Agent pencari file memetakan bagian proyek yang relevan sebelum mengedit.
- **Implementasi dan peninjauan** — Agent membagi pekerjaan, membuat perubahan, menjalankan perintah, dan meninjau diff-nya sendiri dengan undo per giliran.
- **Riset dan penggunaan browser** — Agent menyelidiki dokumentasi dan menguji aplikasi di browser yang sebenarnya.
- **Pekerjaan lokal paralel** — Desktop mengisolasi agent yang berjalan bersamaan di git worktree yang terpisah.
- **Hosting bawaan** — Browser workspace dan website builder menyediakan sandbox, pratinjau langsung, dan penerbitan satu klik.

## Akses gratis tanpa batas

Freebuff sepenuhnya gratis di setiap negara, didanai oleh iklan di dalam aplikasi: tanpa langganan, kartu kredit, API key, atau batas bulanan. Region yang didukung menerima akses penuh, dan region lain atau koneksi VPN tetap dapat bekerja secara gratis dalam mode terbatas. [Paket berbayar](https://freebuff.com/plans) opsional hanya tersedia jika kamu menginginkan model pihak ketiga tambahan tertentu atau kapasitas paralel yang lebih besar.

Freebuff menunjukkan pemberitahuan penggunaan data khusus model di pemilih sebelum kamu memulai.

<!-- BEGIN GENERATED FREEBUFF DATA USE -->

**Apakah data saya digunakan untuk melatih AI?** Beberapa model dan fitur mengumpulkan data dalam jumlah terbatas untuk periklanan, pelatihan AI, serta berbagi atau menjual kepada pihak ketiga.

**Bagaimana data saya digunakan dan disimpan?** Freebuff menggunakan pesan, jejak agent, dan file-mu untuk menjalankan layanan dan menanggapi permintaanmu. Kami dapat menganalisis data ini, beserta cara kamu menggunakan aplikasi, untuk mempersonalisasi iklan dan melatih model iklan. Kami tidak memberikan file yang diunggah secara terpisah, file proyek, atau repo yang terhubung kepada provider periklanan. Mitra terbatas dapat mengevaluasi repo yang kamu hubungkan ke Freebuff Cloud, tetapi tidak dapat menggunakannya dengan cara lain, membagikannya secara luas, atau melatih model darinya. Lihat Kebijakan Privasi untuk detail lengkapnya.

**Apakah Freebuff membaca file di luar proyek saya?** Tidak, dengan beberapa pengecualian, seperti file yang dibaca agent dalam percakapan, file yang kamu bagikan, dan pengaturan seperti instruksi agent dan skill milikmu. Lihat Kebijakan Privasi untuk detail lengkapnya.

Lihat [Kebijakan Privasi](https://freebuff.com/privacy-policy) untuk detail lengkapnya.

<!-- END GENERATED FREEBUFF DATA USE -->

## Berkontribusi

Freebuff adalah monorepo TypeScript yang dibangun dengan Bun. Kontribusi pada produk, agent, tool, dokumentasi, dan runtime yang mendasarinya dipersilakan.

Pengembangan lokal memerlukan Docker dan `.env.local` yang terkonfigurasi; lihat [Panduan Berkontribusi](./CONTRIBUTING.md) sebelum menjalankan layanan.

```bash
git clone https://github.com/CodebuffAI/freebuff.git
cd freebuff
bun install
bun up
```

Jalankan CLI secara terpisah dengan:

```bash
bun dev
```

Lihat [Panduan Berkontribusi](./CONTRIBUTING.md), [panduan pengembangan](./docs/development.md), dan [panduan pengujian](./docs/testing.md) untuk pengaturan lingkungan dan pemeriksaan yang harus dijalankan sebelum membuka pull request.

## Framework agent

Freebuff berjalan di atas framework multi-agent terbuka di repo ini. Framework menangani orkestrasi, tool, dan SDK. Untuk membangun agent kustom atau menyematkannya di aplikasi lain, lihat [panduan agent dan tool](./docs/agents-and-tools.md) dan [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk).

## Tautan

- [Website](https://freebuff.com)
- [Kepercayaan dan keamanan](https://freebuff.com/trust)
- [GitHub](https://github.com/CodebuffAI/freebuff)
- [Discord](https://discord.gg/yXG3w7wxfs)
