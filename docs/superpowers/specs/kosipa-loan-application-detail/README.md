# Detail Pengajuan Pinjaman KOSIPA

Implementasi lokal pada `master-dev`, 6 Desember 2026. Halaman detail menggunakan ID permohonan, menjalankan simulasi di server, dan memakai transaksi penolakan yang sudah ada. Konfirmasi menjadi dokumen pinjaman masih menjadi tanggung jawab alur legacy sampai efek finansial dan perpindahan writer dapat diuji.

| Dokumen | Cakupan |
|---|---|
| [01](01-existing-implementation-audit.md) dan [02](02-legacy-functional-audit.md) | Jalur Next.js dan CodeIgniter serta sumber setiap kelompok data |
| [03](03-business-rules.md), [04](04-ui-ux-specification.md), dan [05](05-dedicated-page-routing.md) | Aturan, desain, dan navigasi |
| [06](06-loan-simulation-engine.md) dan [07](07-approval-rejection-workflow.md) | Simulasi serta status dan penolakan |
| [08](08-database-query-optimization.md), [09](09-security-data-integrity.md), dan [11](11-performance-benchmark.md) | Query, kontrol akses, dan pengukuran |
| [10](10-testing-report.md) dan [12](12-final-implementation-report.md) | Verifikasi, paritas, dan keputusan rilis |
