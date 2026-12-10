# Freebuff

[English](./README.md) | [简体中文](./README.zh-CN.md) | Bahasa Indonesia

**Agent coding AI gratis terbesar, dan lebih dari satu juta developer memakainya.** Kamu bisa memakai model coding yang kuat tanpa batas secara gratis, karena iklan mendanai Freebuff — tanpa langganan, tanpa kartu kredit, dan tanpa API key.

Selain itu, [Freebuff](https://freebuff.com) menghadirkan agent coding khusus dan model kelas frontier ke desktop, browser, terminal, dan ponselmu. Salah satunya, DeepSeek V4.1 Flash menyamai performa Claude Opus 5 pada benchmark. Lalu, tim di balik [Codebuff](https://codebuff.com) membangun Freebuff dengan dukungan Y Combinator.

## Pilih Freebuff-mu

| Produk | Fungsinya | Mulai |
| --- | --- | --- |
| **Freebuff Desktop** | Kamu menjalankan beberapa coding agent secara paralel secara lokal di macOS, Windows, dan Linux | [Unduh Freebuff Desktop](https://freebuff.com) |
| **Freebuff Browser Workspace** | Kamu menulis kode, membangun dan men-deploy aplikasi, dan chat dengan AI langsung di browsermu | [Buka di browser](https://freebuff.com/app) |
| **Freebuff CLI** | Kamu coding dari terminal mana pun, tepat di samping editormu | [Install CLI](https://freebuff.com/cli) |
| **Freebuff Website & App Builder** | Kamu membangun dan meng-host aplikasi full-stack dan website secara gratis | [Bangun aplikasi](https://freebuff.com/app-builder) |
| **Freebuff Chat** | Kamu meriset, merencanakan, dan berpikir bersama AI chat gratis | [Mulai chat](https://freebuff.com/chat) |

Selain lima pilihan di atas, kamu juga bisa melanjutkan chat dari ponselmu. Aplikasi Freebuff untuk iOS dan Android membiarkanmu mengikuti dan melanjutkan chat kapan saja. Bahkan, kamu bisa melanjutkan chat yang masih berjalan di komputermu saat Freebuff Desktop terbuka: [unduh aplikasi mobile](https://freebuff.com/mobile).

## Mulai cepat

Supaya kamu langsung bisa mulai, jalankan Freebuff di proyek mana pun dari terminalmu:

```bash
npm install -g freebuff
cd ~/my-project
freebuff
```

Setelah itu, jelaskan saja apa yang kamu inginkan. Lalu, Freebuff menemukan file yang relevan, membuat perubahan untukmu, dan menjalankan pemeriksaan penting untuk proyekmu.

## Model

Berikutnya, kamu bisa memilih dari katalog model coding terdepan yang sudah tim kami kurasi. Saat ini, pemilih reguler menawarkan pilihan-pilihan berikut:

| Model | Akses | Paling cocok untuk |
| --- | --- | --- |
| **DeepSeek V4.1 Flash Fast** | Gratis (akses penuh dan terbatas) | Kamu mendapat DeepSeek V4.1 Flash kecepatan penuh dengan konteks 1M; performanya menyamai Claude Opus 5 pada benchmark; model ini menjadi default pada akses penuh |
| **DeepSeek V4.1 Flash** | Gratis (akses penuh dan terbatas) | Kamu mendapat model DeepSeek yang sama dengan kecepatan stabil dan konteks 1M |
| **DeepSeek V4.1 Flash Efficient** | Gratis (akses penuh dan terbatas) | Kamu memakai mode efisien dari model DeepSeek yang sama; model ini menjadi default pada akses terbatas tanpa paket, dan juga default di mode Chat |
| **Solar Pro 4** | Gratis (akses penuh dan terbatas) | Upstage membangun model yang lebih besar dan lebih kuat ini untukmu; konteksnya 500K dan model ini hanya menangani teks |
| **Solar Mini 4.5** | Gratis (akses penuh dan terbatas) | Upstage membuat model cepat dan ringkas ini untuk pekerjaan sehari-hari; konteksnya 500K dan model ini hanya menangani teks |
| **Beam 1.0**, **Glyph Cluster**, dan **Nemotron 3.5 Lightning** | Gratis (akses penuh dan terbatas) | Tim kami bereksperimen dengan model-model gratis ini untukmu; konteksnya 256K |
| **GPT-6 Luna** | Akses penuh; paket berbayar opsional pada akun yang lebih baru | Model ini menangani banyak jenis tugas dengan kuat, termasuk gambar bawaan; konteksnya 1M |
| **Muse Spark 1.3** | Paket berbayar opsional | Meta membangun model coding agen ini untukmu; konteksnya 1M. Namun, saat model ini sibuk atau tidak tersedia, model ini menjawab lewat DeepSeek V4.1 Flash supaya kamu tidak perlu menunggu |
| **Muse Ember** | Paket berbayar opsional | Meta membuat model coding yang cepat ini untukmu; konteksnya 375K |
| **Claude Haiku 5.5 · 100k context** | Paket berbayar opsional | Anthropic membuat model cepat ini untukmu dengan jendela konteks 100K |
| **GPT-6.1 Terra** | Paket berbayar opsional | OpenAI membangun model ini untukmu; konteksnya 1M dan model ini menangani gambar |

Sementara itu, **Gemini 3.1 Flash Lite** menjalankan tugas khusus seperti pencarian file dan riset di latar belakang. Karena itu, kamu tidak akan menemukan Gemini di pemilih model utama. Selain itu, model-model ini kadang berjalan dari build terkuantisasi (`Q8_0`) untuk melayanimu lebih cepat.

Tidak hanya itu, Freebuff Desktop juga menjalankan agent Claude Code dan Codex yang sudah kamu install secara lokal. Kamu bisa menjalankan agent-agent itu di tab lewat akun provider yang sudah kamu punya. Atau, kamu bisa menghubungkan langganan ChatGPT milikmu sendiri, atau kamu bisa memakai API key milikmu sendiri. Namun, model yang kamu hubungkan dengan cara itu tetap terpisah dari katalog gratis bawaan Freebuff.

## Cara Freebuff bekerja

Lalu, bagaimana cara semua bagian itu bekerja sama? Freebuff memakai 9 subagent khusus, bukan satu model dan satu prompt untuk setiap tugas. Karena pembagian tugas itu, setiap agent bisa fokus pada satu peran. Pada akhirnya, agent mengumpulkan konteks, merencanakan langkahnya, mengedit atau meneliti, menjalankan tool, lalu meninjau hasilnya untukmu.

- **Konteks codebase** — Agent pencari file memetakan bagian proyek yang relevan sebelum agent lain mulai mengedit.
- **Implementasi dan peninjauan** — Agent membagi pekerjaan, membuat perubahan, menjalankan perintah, lalu meninjau diff-nya sendiri dengan undo per giliran.
- **Riset dan penggunaan browser** — Agent menyelidiki dokumentasi dan menguji aplikasi langsung di browser yang sebenarnya.
- **Pekerjaan lokal paralel** — Desktop mengisolasi setiap agent yang berjalan bersamaan dalam git worktree yang terpisah.
- **Hosting bawaan** — Browser workspace dan website builder menyediakan sandbox, pratinjau langsung, dan penerbitan satu klik untukmu.

## Akses gratis tanpa batas

Selanjutnya, soal biaya, Freebuff sepenuhnya gratis di setiap negara. Iklan di dalam aplikasi mendanai layanan ini untukmu, jadi kamu tidak perlu membayar langganan. Selain itu, kamu tidak perlu kartu kredit, kamu tidak perlu API key, dan kamu tidak menghadapi batas bulanan. Di sisi lain, region yang mendukung Freebuff memberi akses penuh padamu. Sementara itu, region lain dan koneksi VPN tetap membiarkanmu memakai Freebuff secara gratis dalam mode terbatas. Kalau kamu menginginkan model pihak ketiga tambahan tertentu atau kapasitas paralel yang lebih besar, kamu bisa memilih [paket berbayar](https://freebuff.com/plans) opsional.

Selain itu, sebelum kamu mulai, Freebuff menunjukkan pemberitahuan penggunaan data khusus setiap model di pemilih. Karena itu, kamu bisa membaca syarat setiap model terlebih dahulu sebelum kamu memilih.

<!-- BEGIN GENERATED FREEBUFF DATA USE -->

Terkait hal itu, **Apakah data saya dipakai untuk melatih AI?** Beberapa model dan fitur tertentu memang mengumpulkan data dalam jumlah terbatas. Tim memakai data terbatas itu untuk periklanan dan pelatihan AI. Lalu, tim juga membagikan atau menjual sebagian data itu kepada pihak ketiga.

Lalu, **Bagaimana data saya dipakai dan disimpan?** Freebuff memakai pesanmu, jejak agent, dan file proyekmu untuk menjalankan layanan dan membalas permintaanmu. Setelah itu, tim bisa menganalisis data itu dan cara kamu memakai aplikasi. Tim menganalisis keduanya supaya tim bisa mempersonalisasi iklan dan melatih model iklan untukmu. Namun, tim tidak memberikan file yang kamu unggah secara terpisah, file proyekmu, atau repo yang terhubung kepada provider periklanan. Mitra terbatas hanya bisa mengevaluasi repo yang kamu hubungkan ke Freebuff Cloud, jadi mitra tidak bisa memakai repo itu untuk hal lain, membagikannya secara luas, atau melatih model darinya. Karena batas itu melindungi proyekmu, kamu tetap memegang kendali atas repo yang kamu hubungkan.

Berikutnya, **Apakah Freebuff membaca file di luar proyek saya?** Jawabannya tidak. Freebuff hanya membaca beberapa pengecualian, seperti file yang agent baca dalam percakapan, file yang kamu bagikan sendiri, dan pengaturan seperti instruksi agent dan skill milikmu.

Akhirnya, lihat [Kebijakan Privasi](https://freebuff.com/privacy-policy) untuk memahami semua detailnya.

<!-- END GENERATED FREEBUFF DATA USE -->

## Berkontribusi

Selanjutnya, kalau kamu mau ikut berkontribusi, kamu perlu tahu dulu susunan proyek ini. Freebuff memakai struktur monorepo TypeScript, dan tim membangunnya dengan Bun. Kami sangat terbuka menerima kontribusi darimu untuk produk, agent, tool, dokumentasi, dan runtime yang mendasarinya. Karena itu, kamu bisa langsung mengembangkan bagian mana pun yang kamu minati.

Namun, untuk pengembangan lokal, kamu perlu menyiapkan Docker dan file `.env.local` terlebih dahulu. Setelah kamu menyiapkan keduanya, baca [Panduan Berkontribusi](./CONTRIBUTING.md) sebelum kamu menjalankan layanan apa pun. Lalu, kamu bisa menjalankan perintah berikut:

```bash
git clone https://github.com/CodebuffAI/freebuff.git
cd freebuff
bun install
bun up
```

Selanjutnya, kamu bisa menjalankan CLI secara terpisah dengan perintah ini:

```bash
bun dev
```

Terakhir, sebelum kamu membuka pull request, baca [Panduan Berkontribusi](./CONTRIBUTING.md), [panduan pengembangan](./docs/development.md), dan [panduan pengujian](./docs/testing.md). Panduan-panduan itu menjelaskan cara menyiapkan lingkunganmu dan pemeriksaan yang harus kamu jalankan sebelum mengirim perubahan.

## Framework agent

Selain itu, Freebuff berjalan di atas framework multi-agent terbuka yang ada di repo ini. Framework itu menangani orkestrasi, tool, dan SDK untukmu. Kalau kamu mau membangun agent kustom, atau kalau kamu mau menyematkan agent ke aplikasi lain, baca [panduan agent dan tool](./docs/agents-and-tools.md). Lalu, kamu juga bisa mempelajari [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk) untuk mulai membangun.

## Tautan

- [Website](https://freebuff.com)
- [Kepercayaan dan keamanan](https://freebuff.com/trust)
- [GitHub](https://github.com/CodebuffAI/freebuff)
- [Discord](https://discord.gg/yXG3w7wxfs)
