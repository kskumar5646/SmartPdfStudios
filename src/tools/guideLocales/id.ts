import { ToolHowToGuide } from '../toolGuides';

export const GUIDE_ID: Record<string, ToolHowToGuide> = {
  'image-compressor': {
    steps: [
      'Unggah satu atau beberapa foto (JPG, PNG, atau WEBP) melalui area unggah.',
      'Pilih mode Kualitas (%) atau Ukuran Target (KB): 15 KB, 20 KB, 50 KB, atau nilai khusus.',
      'Aktifkan "Sharp Photo" dan ketajaman tepi agar wajah dan teks tetap jernih tanpa buram.',
      'Klik Kompres Gambar, periksa ukuran akhir, lalu klik Unduh (ZIP otomatis untuk banyak foto).',
    ],
    tip: 'Untuk syarat unggah formulir 20 KB, gunakan format JPG atau WEBP dengan mode Sharp Photo agar hasil tetap tajam.',
  },
  'merge-pdf': {
    steps: [
      'Unggah dua atau lebih file PDF sesuai urutan yang ingin digabungkan.',
      'Gunakan tombol panah untuk mengatur ulang urutan file dan sesuaikan ukuran halaman bila perlu.',
      'Masukkan nama file akhir (opsional) serta aktifkan opsi daftar isi atau penomoran halaman.',
      'Klik Gabungkan PDF lalu unduh satu dokumen PDF hasil penggabungan.',
    ],
    tip: 'Periksa urutan file sebelum menggabungkan agar bab dan sampul berada di halaman yang tepat.',
  },
  'compress-pdf': {
    steps: [
      'Unggah satu atau beberapa file PDF (banyak file otomatis dikemas menjadi satu arsip ZIP).',
      'Pilih mode kompresi: Smart Auto, Vektor Tanpa Kehilangan Kualitas, Kompresi Gambar Mendalam, atau Ukuran Target (KB/MB).',
      'Sesuaikan DPI, kualitas gambar, skala abu-abu, atau rentang halaman bila diperlukan.',
      'Klik Kompres PDF, bandingkan ukuran sebelum dan sesudah, lalu klik Unduh.',
    ],
    tip: 'Gunakan mode Vektor untuk menjaga ketajaman teks, atau Ukuran Target untuk batas KB portal resmi.',
  },
  'pdf-to-word': {
    steps: [
      'Unggah dokumen PDF yang ingin diubah menjadi file Word (.docx) yang dapat diedit.',
      'Pilih mode tata letak, jenis huruf, serta opsi pemisah halaman dan tabel.',
      'Klik Konversi ke Word (.doc / .docx) untuk memproses langsung di browser.',
      'Unduh file .docx yang dihasilkan lalu edit dengan bebas di Microsoft Word atau Google Docs.',
    ],
    tip: 'Jika PDF berupa hasil pindaian gambar, jalankan OCR PDF terlebih dahulu agar teks dapat diedit.',
  },
  'pdf-to-jpg': {
    steps: [
      'Unggah file PDF untuk mengubah halaman menjadi gambar JPG beresolusi tinggi.',
      'Pilih resolusi DPI, kualitas JPG, dan rentang halaman yang diinginkan.',
      'Klik Konversi PDF ke JPG untuk merender setiap halaman dengan tajam.',
      'Unduh gambar per halaman dari galeri atau simpan seluruh halaman sekaligus dalam satu ZIP.',
    ],
    tip: 'Pilih resolusi 200+ DPI untuk kualitas gambar dokumen yang tajam dan siap cetak.',
  },
  'pdf-to-png': {
    steps: [
      'Unggah dokumen PDF untuk mengekspor halaman sebagai gambar PNG tanpa kehilangan kualitas.',
      'Atur resolusi DPI dan pilih semua halaman atau rentang halaman tertentu.',
      'Klik Konversi PDF ke PNG untuk mulai merender.',
      'Unduh halaman satu per satu dari galeri atau unduh paket ZIP lengkap.',
    ],
    tip: 'Format PNG menjaga ketajaman grafik, diagram, dan tepi teks lebih baik dibanding JPG.',
  },
  'split-pdf': {
    steps: [
      'Unggah dokumen PDF multi-halaman Anda.',
      'Pilih metode pemisahan: Ekstrak Rentang, Setiap Halaman, Blok Tetap, atau Beberapa Rentang.',
      'Masukkan nomor halaman yang diinginkan (contoh: 1-3, 5, 7-9).',
      'Klik Pisahkan & Ekstrak Halaman lalu unduh file PDF atau arsip ZIP.',
    ],
    tip: 'Gunakan beberapa rentang seperti "1-3, 6-10" untuk memisahkan banyak bab sekaligus.',
  },
  'pdf-to-excel': {
    steps: [
      'Unggah PDF yang berisi tabel, laporan keuangan, atau kolom data terstruktur.',
      'Pilih pemisah kolom, pengelompokan sheet, dan rentang halaman.',
      'Klik Ekstrak ke Excel (.xlsx) untuk mendeteksi tabel secara otomatis.',
      'Unduh file .xlsx dan buka di Microsoft Excel atau Google Sheets.',
    ],
    tip: 'Anda dapat menggabungkan semua halaman ke satu sheet atau memisahkan satu sheet per halaman.',
  },
  'jpg-to-pdf': {
    steps: [
      'Unggah satu atau beberapa gambar (JPG, PNG, WEBP) sesuai urutan halaman.',
      'Pilih ukuran kertas (A4, Letter, Sesuai Gambar), orientasi, dan margin.',
      'Atur ulang urutan atau putar foto sebelum dikonversi.',
      'Klik Konversi Gambar ke PDF lalu unduh dokumen akhir Anda.',
    ],
    tip: 'Pilih opsi "Sesuai Gambar" agar tidak ada tepi putih pada dokumen hasil foto atau pindaian.',
  },
  'rotate-pdf': {
    steps: [
      'Unggah PDF yang halamannya miring atau terbalik.',
      'Pilih sudut putar (90°, 180°, 270°) serta cakupan halaman yang diinginkan.',
      'Anda juga dapat memutar halaman tertentu secara langsung pada pratinjau.',
      'Klik Putar Halaman PDF lalu unduh dokumen yang sudah rapi.',
    ],
    tip: 'Gunakan opsi halaman tertentu untuk meluruskan halaman pindaian miring tanpa mengubah halaman lain.',
  },
  'watermark-pdf': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Pilih watermark teks atau unggah gambar logo/stempel.',
      'Sesuaikan transparansi, sudut rotasi, posisi, warna, dan halaman target.',
      'Klik Terapkan Watermark lalu unduh file PDF Anda.',
    ],
    tip: 'Gunakan pola Ubin (Tile) dengan transparansi 25%–35% untuk melindungi seluruh halaman secara halus.',
  },
  'page-numbers': {
    steps: [
      'Unggah file PDF Anda.',
      'Pilih posisi nomor halaman, format tampilan, dan nomor awal.',
      'Sesuaikan ukuran font, warna, margin, serta opsi lewati halaman sampul.',
      'Klik Tambahkan Nomor Halaman lalu unduh PDF Anda.',
    ],
    tip: 'Aktifkan "Lewati Halaman Pertama" jika halaman pertama adalah sampul atau judul.',
  },
  'crop-pdf': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Sesuaikan pemotongan margin Atas, Bawah, Kiri, dan Kanan.',
      'Pilih apakah pemotongan diterapkan ke semua halaman atau rentang tertentu.',
      'Klik Potong Halaman PDF lalu unduh dokumen yang sudah bersih.',
    ],
    tip: 'Sangat efektif untuk membuang garis tepi hitam hasil scan dan ruang putih berlebih.',
  },
  'resize-pdf': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Pilih ukuran kertas tujuan (A4, A3, A5, Letter, Legal) dan mode skala.',
      'Atur orientasi halaman dan margin tambahan bila diperlukan.',
      'Klik Ubah Ukuran PDF lalu unduh dokumen berstandar seragam.',
    ],
    tip: 'Ubah dokumen Letter menjadi A4 sebelum mencetak agar tata letak tidak terpotong.',
  },
  'remove-pages': {
    steps: [
      'Unggah file PDF Anda.',
      'Klik pratinjau halaman yang ingin dihapus atau ketik nomor halamannya (contoh: 2, 4-6).',
      'Periksa jumlah halaman yang tersisa.',
      'Klik Hapus Halaman Terpilih lalu unduh PDF yang sudah dirapikan.',
    ],
    tip: 'Pratinjau visual memudahkan Anda menemukan halaman kosong atau duplikat dengan cepat.',
  },
  'duplicate-pages': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Pilih halaman yang ingin digandakan beserta jumlah salinannya.',
      'Tentukan penempatan salinan: tepat setelah halaman asli atau di akhir dokumen.',
      'Klik Gandakan Halaman PDF lalu unduh hasilnya.',
    ],
    tip: 'Berguna saat mencetak beberapa salinan formulir, kupon, atau tanda terima dalam satu file.',
  },
  'organize-pdf': {
    steps: [
      'Unggah PDF untuk menampilkan semua pratinjau halaman.',
      'Seret untuk mengubah urutan, putar, gandakan, tambah halaman kosong, atau hapus halaman.',
      'Periksa urutan akhir halaman.',
      'Klik Simpan PDF Terorganisir lalu unduh dokumen baru Anda.',
    ],
    tip: 'Gabungkan penyusunan ulang, rotasi, dan penghapusan halaman sekaligus dalam satu langkah.',
  },
  'ocr-pdf': {
    steps: [
      'Unggah PDF hasil pindaian atau PDF berbasis gambar.',
      'Pilih bahasa dokumen, rentang halaman, dan format output (PDF Dapat Dicari, TXT, MD, atau JSON).',
      'Klik Jalankan OCR untuk mengenali teks langsung di browser.',
      'Salin teks hasil ekstraksi atau unduh file keluaran Anda.',
    ],
    tip: 'Pilih bahasa yang sesuai dengan isi dokumen agar akurasi pengenalan huruf maksimal.',
  },
  'image-ocr': {
    steps: [
      'Unggah foto dokumen, struk, atau tangkapan layar yang berisi teks.',
      'Pilih bahasa OCR, filter kontras, dan format ekspor (TXT, Markdown, atau JSON).',
      'Klik Ekstrak Teks dari Gambar.',
      'Salin hasil teks atau unduh langsung ke perangkat Anda.',
    ],
    tip: 'Aktifkan peningkatan kontras untuk foto dengan pencahayaan redup atau struk tipis.',
  },
  'text-to-pdf': {
    steps: [
      'Ketik atau tempel teks, atau unggah satu maupun banyak file .txt.',
      'Aktifkan deteksi judul otomatis agar subjudul tercetak tebal dan rapi.',
      'Sesuaikan font, warna, margin, ukuran kertas, dan opsi PDF dapat diedit.',
      'Klik Buat PDF dari Teks, cek pratinjau, lalu unduh.',
    ],
    tip: 'Judul singkat dan baris bernomor otomatis diformat menonjol agar dokumen lebih profesional.',
  },
  'html-to-pdf': {
    steps: [
      'Tempel kode HTML Anda atau unggah satu atau lebih file .html/.htm.',
      'Sesuaikan ukuran kertas, orientasi, margin, dan nomor halaman.',
      'Klik Konversi HTML ke PDF untuk memproses di browser.',
      'Periksa pratinjau halaman pertama lalu klik Unduh.',
    ],
    tip: 'Gunakan tag terstruktur seperti <h1>, <p>, dan <table> untuk hasil tata letak PDF yang rapi.',
  },
  'word-to-pdf': {
    steps: [
      'Unggah satu atau beberapa file Word (.docx atau .doc).',
      'Atur ukuran kertas, margin, orientasi, dan mode output (PDF gabungan atau ZIP).',
      'Klik Konversi Word ke PDF.',
      'Unduh dokumen PDF yang rapi dan siap cetak.',
    ],
    tip: 'File .docx menjaga struktur paragraf, judul, dan daftar dengan baik.',
  },
  'excel-to-pdf': {
    steps: [
      'Unggah spreadsheet Excel (.xlsx, .xls, atau .csv).',
      'Pilih orientasi (Lanskap disarankan untuk tabel lebar) dan ukuran kertas.',
      'Klik Konversi Excel ke PDF.',
      'Unduh laporan tabel PDF yang siap dibagikan.',
    ],
    tip: 'Gunakan orientasi Lanskap jika tabel memiliki lebih dari 5 kolom agar semua kolom terbaca jelas.',
  },
  'powerpoint-to-pdf': {
    steps: [
      'Unggah presentasi PowerPoint (.pptx atau .ppt).',
      'Pilih mode tata letak dan tema pendukung.',
      'Klik Konversi ke PDF.',
      'Unduh slide PDF yang mudah dibuka di perangkat apa pun.',
    ],
    tip: 'Cocok untuk membagikan materi presentasi ke penerima yang tidak memiliki PowerPoint.',
  },
  'pdf-to-powerpoint': {
    steps: [
      'Unggah dokumen PDF untuk diubah menjadi slide presentasi.',
      'Pilih mode (Hibrida, Teks Dapat Diedit, atau Gambar) serta tema slide.',
      'Klik Konversi ke PowerPoint (.pptx).',
      'Unduh file .pptx lalu buka di PowerPoint atau Google Slides.',
    ],
    tip: 'Pilih mode Teks Dapat Diedit jika Anda ingin menyunting judul dan poin langsung di slide.',
  },
  'pdf-to-pdfa': {
    steps: [
      'Unggah PDF yang ingin diarsipkan untuk jangka panjang.',
      'Pilih standar (PDF/A-1b atau PDF/A-2b) dan lengkapi metadata dokumen.',
      'Aktifkan perataan formulir bila diperlukan.',
      'Klik Konversi ke PDF/A lalu unduh file arsip Anda.',
    ],
    tip: 'Isi Judul dan Penulis agar file arsip mudah dicari di kemudian hari.',
  },
  'flatten-pdf': {
    steps: [
      'Unggah PDF yang berisi formulir isian, tanda tangan, atau komentar.',
      'Pilih mode perataan (Formulir/Anotasi atau Raster Penuh) dan DPI.',
      'Klik Ratakan Lapisan PDF.',
      'Unduh PDF akhir yang terkunci dan tidak dapat diubah.',
    ],
    tip: 'Meratakan lapisan melindungi tanda tangan dan isi formulir agar tidak berubah saat dibuka di aplikasi lain.',
  },
  'header-footer': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Masukkan teks Header dan Footer beserta perataannya.',
      'Atur font, warna, garis pembatas, dan rentang halaman.',
      'Klik Terapkan Header & Footer lalu unduh.',
    ],
    tip: 'Ideal untuk menambahkan nama perusahaan, tanggal, atau label rahasia di seluruh halaman.',
  },
  'pdf-annotation': {
    steps: [
      'Unggah PDF yang ingin ditinjau atau diberi catatan.',
      'Pilih jenis anotasi (Catatan Tempel, Stempel, atau Sorotan) dan warnanya.',
      'Tentukan isi teks, halaman, dan posisi.',
      'Klik Terapkan Anotasi lalu unduh PDF Anda.',
    ],
    tip: 'Gunakan sorotan semi-transparan agar teks di bawahnya tetap mudah dibaca.',
  },
  'sign-pdf': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Pilih metode tanda tangan: Gambar di layar, Ketik, Unggah gambar, atau Stempel resmi.',
      'Atur posisi, ukuran, transparansi, dan halaman tujuan.',
      'Klik Tanda Tangani PDF lalu unduh dokumen Anda.',
    ],
    tip: 'Hapus latar belakang putih otomatis membuat foto tanda tangan di kertas tampak bersih menyatu di PDF.',
  },
  'protect-pdf': {
    steps: [
      'Unggah dokumen PDF yang ingin dikunci.',
      'Masukkan dan konfirmasi kata sandi pembuka (enkripsi AES-256).',
      'Atur izin pencetakan, penyalinan teks, dan pengeditan.',
      'Klik Lindungi PDF dengan Kata Sandi lalu unduh file terenkripsi.',
    ],
    tip: 'Simpan kata sandi Anda di tempat aman karena PDF terenkripsi tidak dapat dibuka tanpa sandi.',
  },
  'unlock-pdf': {
    steps: [
      'Unggah file PDF yang terkunci kata sandi atau pembatasan izin.',
      'Masukkan kata sandi pembuka saat ini jika diminta.',
      'Klik Buka Kunci PDF.',
      'Unduh salinan PDF bebas pembatasan.',
    ],
    tip: 'Pastikan Anda memiliki hak resmi atas dokumen PDF yang ingin dibuka kuncinya.',
  },
  'redact-pdf': {
    steps: [
      'Unggah PDF yang memuat data rahasia atau pribadi.',
      'Masukkan kata kunci, aktifkan deteksi PII otomatis (email, telepon, kartu), atau gambar kotak manual.',
      'Klik Sensor Konten Sensitif.',
      'Unduh PDF aman yang siap dibagikan.',
    ],
    tip: 'Aktifkan opsi Burn-In Permanen agar teks yang disensor tidak bisa disalin ulang dari balik kotak hitam.',
  },
  'compare-pdfs': {
    steps: [
      'Unggah dua file PDF (Dokumen A dan Dokumen B).',
      'Sesuaikan opsi perbandingan teks, huruf besar/kecil, dan metadata.',
      'Klik Bandingkan Kedua PDF.',
      'Lihat persentase kecocokan, daftar perbedaan per halaman, lalu unduh laporannya.',
    ],
    tip: 'Sangat membantu untuk memeriksa perubahan kontrak atau draf revisi secara berdampingan.',
  },
  'pdf-info': {
    steps: [
      'Unggah dokumen PDF apa saja.',
      'Klik Periksa Metadata PDF.',
      'Lihat ukuran halaman, status enkripsi, daftar font, serta jumlah kata dan halaman.',
      'Ekspor laporan spesifikasi sebagai JSON, CSV, atau TXT bila diperlukan.',
    ],
    tip: 'Periksa dengan cepat apakah dokumen berformat A4 atau Letter sebelum mencetak.',
  },
  'search-pdf': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Ketik kata kunci, frasa, atau pola RegEx yang ingin dicari.',
      'Klik Cari di PDF.',
      'Lihat daftar halaman yang cocok lengkap dengan cuplikan kalimat dan unduh laporan hasil pencarian.',
    ],
    tip: 'Cuplikan konteks memudahkan Anda langsung menemukan bagian penting dalam PDF tebal.',
  },
  'scan-to-pdf': {
    steps: [
      'Ambil foto dokumen lewat kamera atau unggah hasil foto dari galeri.',
      'Terapkan filter pindaian (Magic Scan, Hitam-Putih, atau Skala Abu-abu).',
      'Pilih ukuran kertas dan kualitas.',
      'Klik Buat PDF Pindaian lalu unduh dokumen Anda.',
    ],
    tip: 'Filter Hitam-Putih membuat struk belanja dan catatan tulisan tangan jauh lebih jelas terbaca.',
  },
  'qr-code-to-pdf': {
    steps: [
      'Masukkan tautan, teks, atau informasi untuk kode QR.',
      'Pilih judul, tata letak grid (1, 4, atau 6 per halaman), dan ukuran kertas.',
      'Klik Buat PDF Kode QR.',
      'Unduh lembar QR siap cetak lengkap dengan garis potong opsional.',
    ],
    tip: 'Gunakan tata letak 6-Up Grid untuk mencetak banyak label QR sekaligus di satu lembar A4.',
  },
  'qr-code-maker': {
    steps: [
      'Masukkan URL, detail WiFi, email, atau teks apa saja.',
      'Sesuaikan warna, ukuran piksel, gaya modul, dan format (PNG/JPG/WEBP/SVG).',
      'Klik Buat Kode QR.',
      'Unduh gambar kode QR beresolusi tajam.',
    ],
    tip: 'Gunakan kontras tinggi (kode gelap di latar terang) agar mudah dipindai semua kamera ponsel.',
  },
  'barcode-maker': {
    steps: [
      'Masukkan kode SKU atau nomor produk.',
      'Pilih standar barcode (Code 128, EAN-13, UPC-A, Code 39, ITF) serta warna.',
      'Pilih format file output.',
      'Klik Buat Barcode lalu unduh gambarnya.',
    ],
    tip: 'Code 128 mendukung huruf dan angka, sedangkan EAN-13 membutuhkan 12–13 digit angka.',
  },
  'invoice-maker': {
    steps: [
      'Isi detail perusahaan, data klien, nomor faktur, dan tanggal jatuh tempo.',
      'Tambahkan daftar barang/jasa beserta jumlah, harga, pajak, dan diskon.',
      'Pilih warna tema, logo perusahaan, dan status pembayaran.',
      'Klik Buat Faktur PDF lalu unduh.',
    ],
    tip: 'Subtotal, pajak, diskon, dan sisa tagihan dihitung secara otomatis tanpa kesalahan.',
  },
  'resume-builder': {
    steps: [
      'Lengkapi nama, jabatan, kontak, ringkasan profil, dan foto opsional.',
      'Tambahkan pengalaman kerja, pendidikan, keahlian, sertifikasi, dan bahasa.',
      'Pilih template tata letak profesional dan warna tema.',
      'Klik Buat CV PDF lalu unduh dokumen lamaran Anda.',
    ],
    tip: 'Gunakan poin singkat dengan pencapaian terukur agar CV lebih menarik perhatian perekrut.',
  },
  'certificate-maker': {
    steps: [
      'Unggah gambar referensi (opsional) atau pilih tema sertifikat bawaan.',
      'Isi nama penerima, lembaga, judul acara, tanggal, dan penanda tangan.',
      'Sesuaikan bingkai, warna, font, dan stempel sambil memantau pratinjau langsung.',
      'Klik Buat Sertifikat PDF lalu unduh siap cetak.',
    ],
    tip: 'Gunakan pratinjau langsung untuk memastikan posisi nama dan stempel seimbang sebelum diunduh.',
  },
  'letter-to-pdf': {
    steps: [
      'Pilih gaya kop surat resmi lalu isi data pengirim dan penerima.',
      'Tulis perihal, salam pembuka, isi surat, dan penutup.',
      'Atur jenis huruf dan warna aksen.',
      'Klik Buat Surat PDF lalu unduh dokumen formal Anda.',
    ],
    tip: 'Sisakan satu baris kosong antar paragraf agar jarak tulisan otomatis terlihat rapi.',
  },
  'poster-to-pdf': {
    steps: [
      'Masukkan judul acara, subjudul, tanggal, lokasi, dan deskripsi.',
      'Pilih gaya latar belakang, warna, gambar banner, dan kode QR pendaftaran opsional.',
      'Sesuaikan orientasi halaman.',
      'Klik Buat Poster PDF lalu unduh desain Anda.',
    ],
    tip: 'Judul singkat dan tegas paling mudah menarik perhatian pada poster cetak maupun digital.',
  },
  'resize-image': {
    steps: [
      'Unggah satu atau beberapa gambar (JPG, PNG, atau WEBP).',
      'Atur lebar × tinggi dalam piksel atau pilih preset ukuran cepat.',
      'Pilih mode penyesuaian (Contain, Cover, Stretch) serta format output.',
      'Klik Ubah Ukuran Gambar lalu unduh file tunggal atau arsip ZIP untuk banyak foto.',
    ],
    tip: 'Aktifkan kunci rasio aspek agar wajah dan logo tidak terlihat melebar atau gepeng.',
  },
  'convert-image': {
    steps: [
      'Unggah satu atau beberapa file gambar sekaligus.',
      'Pilih format tujuan: PNG, JPG, atau WEBP.',
      'Sesuaikan kualitas, batas dimensi maksimum, atau warna latar untuk JPG.',
      'Klik Konversi Gambar lalu unduh file hasil atau arsip ZIP untuk banyak foto.',
    ],
    tip: 'Saat mengubah PNG transparan ke JPG, pilih warna latar putih atau warna kustom agar tepinya bersih.',
  },
  'crop-image': {
    steps: [
      'Unggah gambar Anda untuk melihat pratinjau pemotongan interaktif.',
      'Pilih rasio (Bebas, 1:1, 16:9, 4:3, 9:16) atau potong dari tepi margin.',
      'Sesuaikan posisi dan ukuran kotak potong.',
      'Klik Potong & Simpan Gambar lalu unduh.',
    ],
    tip: 'Gunakan rasio 1:1 untuk foto profil dan 16:9 untuk thumbnail atau banner.',
  },
  'sign-image': {
    steps: [
      'Unggah foto dokumen, formulir, atau sertifikat berbentuk gambar.',
      'Gambar tanda tangan, ketik, unggah PNG, atau gunakan stempel resmi.',
      'Atur posisi, ukuran, transparansi, dan warna tinta.',
      'Klik Tanda Tangani Gambar lalu unduh.',
    ],
    tip: 'Simpan sebagai PNG untuk mempertahankan garis tanda tangan yang paling tajam.',
  },
  'color-picker': {
    steps: [
      'Unggah gambar atau tangkapan layar.',
      'Klik titik piksel mana pun pada gambar untuk mengambil warna persisnya.',
      'Salin kode HEX, RGB, HSL, atau CMYK dengan satu klik.',
      'Ekspor palet warna dominan sebagai PNG, CSS, atau JSON.',
    ],
    tip: 'Ideal untuk mengambil kode warna resmi langsung dari logo atau desain merek.',
  },
  'pdf-converter': {
    steps: [
      'Unggah satu atau beberapa file PDF.',
      'Pilih format keluaran: Word, Excel, CSV, PowerPoint, JPG, PNG, HTML, atau TXT.',
      'Atur rentang halaman dan opsi kualitas.',
      'Klik Konversi PDF ke Format Pilihan lalu unduh hasilnya.',
    ],
    tip: 'Anda dapat mencoba berbagai format keluaran tanpa perlu mengunggah ulang PDF.',
  },
  'edit-pdf': {
    steps: [
      'Unggah dokumen PDF Anda.',
      'Tambahkan teks, sorotan, atau anotasi pada halaman mana saja.',
      'Atur posisi, ukuran font, warna, dan transparansi.',
      'Klik Terapkan Edit & Simpan PDF lalu unduh.',
    ],
    tip: 'Periksa pratinjau halaman sebelum menyimpan untuk memastikan posisi teks sudah presisi.',
  },
  'pdf-reader': {
    steps: [
      'Unggah dokumen PDF apa saja.',
      'Klik Buka & Baca PDF.',
      'Navigasi antar halaman dan atur perbesaran (zoom) sesuai kenyamanan.',
      'Salin teks yang diekstrak atau unduh salinan dokumen bila diperlukan.',
    ],
    tip: 'Bekerja 100% secara lokal di browser tanpa mengunggah dokumen rahasia ke server.',
  },
  'pdf-form-filler': {
    steps: [
      'Unggah formulir PDF yang ingin diisi.',
      'Kolom teks, kotak centang, dan pilihan otomatis terdeteksi di layar.',
      'Isi seluruh bidang yang diperlukan dan pilih apakah formulir ingin diratakan (flatten).',
      'Klik Isi & Simpan Formulir PDF lalu unduh.',
    ],
    tip: 'Aktifkan opsi ratakan formulir sebelum mengirim dokumen resmi agar isian tidak berubah.',
  },
  'share-pdf': {
    steps: [
      'Unggah dokumen PDF yang ingin dibagikan.',
      'Isi judul, catatan singkat, tingkat kompresi, dan opsi sampul QR.',
      'Klik Siapkan Paket PDF & QR.',
      'Bagikan langsung atau unduh PDF beserta lencana QR yang dapat dipindai.',
    ],
    tip: 'Gunakan tingkat kompresi ringkas agar file cepat dikirim lewat WhatsApp atau email.',
  },
  'request-signatures': {
    steps: [
      'Unggah kontrak atau dokumen PDF.',
      'Masukkan nama penerima, email, tenggat waktu, dan gaya blok tanda tangan.',
      'Pilih posisi blok tanda tangan serta warna aksen.',
      'Klik Siapkan Permintaan Tanda Tangan PDF lalu unduh untuk dibagikan.',
    ],
    tip: 'Sertakan garis tanggal dan ID verifikasi agar dokumen perjanjian lebih formal.',
  },
  'repair-pdf': {
    steps: [
      'Unggah file PDF yang rusak, lambat, atau gagal dibuka.',
      'Pilih perbaikan standar atau aktifkan Pemulihan Visual Mendalam untuk file yang rusak berat.',
      'Klik Perbaiki & Pulihkan PDF.',
      'Unduh PDF hasil perbaikan lalu uji kembali di pembaca PDF.',
    ],
    tip: 'Pemulihan Visual Mendalam membantu menyelamatkan isi halaman meski struktur XRef rusak parah.',
  },
  'upscale-image': {
    steps: [
      'Unggah foto kecil atau beresolusi rendah.',
      'Pilih faktor pembesaran (2x, 3x, atau 4x) serta ketajaman tepi.',
      'Pilih format gambar output.',
      'Klik Perbesar Resolusi Gambar lalu unduh versi HD.',
    ],
    tip: 'Pembesaran 2x dengan ketajaman sedang menghasilkan tampilan foto paling alami.',
  },
  'remove-background': {
    steps: [
      'Unggah foto potret, produk, logo, atau tanda tangan.',
      'Pilih mode pemotongan (AI Subject atau Warna Tepi) serta kehalusan tepi.',
      'Pilih latar transparan (PNG) atau warna solid pengganti.',
      'Klik Hapus Latar Belakang lalu unduh hasilnya.',
    ],
    tip: 'Pastikan format output tetap PNG jika Anda membutuhkan latar belakang transparan.',
  },
  'meme-generator': {
    steps: [
      'Unggah foto atau template meme apa saja.',
      'Ketik teks atas, tengah, atau bawah dan atur jenis huruf serta garis tepi.',
      'Periksa tata letak teks pada pratinjau.',
      'Klik Buat Gambar Meme lalu unduh.',
    ],
    tip: 'Teks putih tebal dengan garis luar hitam tetap jelas dibaca di atas foto warna apa pun.',
  },
  'photo-editor': {
    steps: [
      'Unggah satu atau beberapa foto yang ingin diedit atau ditingkatkan ke 2K/4K.',
      'Sesuaikan kecerahan, kontras, saturasi, ketajaman, atau pilih preset filter.',
      'Periksa perubahan langsung pada pratinjau.',
      'Klik Terapkan Filter & Simpan lalu unduh foto, ZIP, atau PDF cetak.',
    ],
    tip: 'Sedikit peningkatan kontras dan ketajaman langsung membuat foto redup terlihat hidup.',
  },
  'rotate-image': {
    steps: [
      'Unggah foto Anda (JPG, PNG, atau WEBP).',
      'Pilih sudut putar (-90°, +90°, 180°, atau bebas) dan balik horizontal/vertikal.',
      'Pilih format gambar output.',
      'Klik Putar & Balik Gambar lalu unduh.',
    ],
    tip: 'Gunakan fitur balik horizontal untuk memperbaiki foto selfie yang terbalik seperti cermin.',
  },
  'html-to-image': {
    steps: [
      'Tempel potongan kode HTML/CSS atau unggah file .html.',
      'Atur lebar, padding, skala piksel (1x–3x), dan format (PNG/JPG/WEBP).',
      'Klik Render HTML ke Gambar.',
      'Periksa hasil tangkapan lalu klik Unduh.',
    ],
    tip: 'Gunakan CSS inline di dalam HTML agar warna, kartu, dan jarak tampil akurat.',
  },
  'watermark-image': {
    steps: [
      'Unggah foto yang ingin diberi merek atau dilindungi.',
      'Pilih watermark teks atau logo lalu atur transparansi, sudut, dan posisi.',
      'Pilih format dan kualitas gambar.',
      'Klik Terapkan Watermark pada Foto lalu unduh.',
    ],
    tip: 'Gunakan pola ubin untuk melindungi pratinjau produk dan logo sudut untuk media sosial.',
  },
  'blur-face': {
    steps: [
      'Unggah foto yang memuat wajah, pelat nomor, atau informasi pribadi.',
      'Klik pada foto untuk menaruh area sensor atau tambahkan beberapa wilayah sekaligus.',
      'Pilih gaya sensor (Blur Gaussian, Piksel Mosaik, atau Blok Hitam) dan intensitasnya.',
      'Klik Terapkan Sensor Privasi lalu unduh.',
    ],
    tip: 'Anda dapat menambahkan banyak kotak sensor terpisah pada satu foto yang sama.',
  },
  'exam-form-prepper': {
    steps: [
      'Pilih profil portal ujian atau pendaftaran serta unggah foto, tanda tangan, atau dokumen PDF.',
      'Periksa dimensi piksel, DPI, dan rentang ukuran KB yang disyaratkan.',
      'Jalankan pemrosesan otomatis agar setiap berkas lolos validasi ukuran.',
      'Unduh berkas satu per satu atau seluruh paket siap unggah dalam satu ZIP.',
    ],
    tip: 'Cocok untuk mempersiapkan foto paspor dan tanda tangan sesuai batas KB ketat portal resmi.',
  },
  'pdf-clutter-stripper': {
    steps: [
      'Unggah dokumen PDF Anda untuk memindai halaman kosong serta zona header/footer.',
      'Pilih halaman kosong yang ingin dihapus dan sesuaikan persentase area atas/bawah/samping.',
      'Pilih mode pembersihan: Tutup Putih (Mask) atau Potong Tepi (Crop Trim).',
      'Klik Bersihkan PDF lalu unduh dokumen yang jauh lebih rapi.',
    ],
    tip: 'Gunakan fitur Deteksi Otomatis untuk menemukan header dan footer berulang secara instan.',
  },
  'pdf-reading-analyzer': {
    steps: [
      'Unggah dokumen PDF yang ingin dianalisis.',
      'Atur kecepatan membaca (kata per menit) dan rentang halaman.',
      'Lihat estimasi waktu baca, kepadatan teks per halaman, dan daftar baris penting.',
      'Ekspor ringkasan analisis bacaan jika diperlukan.',
    ],
    tip: 'Membantu memperkirakan durasi belajar atau presentasi sebelum membaca dokumen panjang.',
  },
  'booklet-duplex-simulator': {
    steps: [
      'Unggah PDF yang ingin dicetak dalam format buku lipat (booklet) dua sisi.',
      'Pilih ukuran lembar cetak, lipatan, dan jenis jilid.',
      'Periksa urutan imposition halaman pada pratinjau.',
      'Buat PDF booklet siap cetak dua sisi (duplex) lalu unduh.',
    ],
    tip: 'Cetak dengan pengaturan "Flip on Short Edge" di printer agar halaman booklet berurutan sempurna.',
  },
  'pdf-privacy-sanitizer': {
    steps: [
      'Unggah PDF untuk memeriksa metadata tersembunyi, penulis, XMP, anotasi, dan skrip.',
      'Centang elemen yang ingin dibersihkan atau aktifkan Zero-Trace Visual Rebuild.',
      'Klik Bersihkan Metadata & Privasi PDF.',
      'Unduh PDF bersih beserta sertifikat audit privasi (TXT/JSON) bila diperlukan.',
    ],
    tip: 'Selalu bersihkan metadata dokumen sebelum mengirim kontrak, proposal, atau CV ke pihak luar.',
  },
  'spot-diff-pdf': {
    steps: [
      'Unggah dua versi PDF (Versi A dan Versi B) yang ingin dibandingkan secara visual.',
      'Pilih sensitivitas deteksi piksel, warna sorotan, dan rentang halaman.',
      'Klik Bandingkan Visual PDF untuk menyorot perbedaan tata letak dan teks.',
      'Tinjau halaman yang berbeda lalu ekspor laporan perbandingan PDF.',
    ],
    tip: 'Mampu menangkap perubahan angka, logo, atau pergeseran desain yang tidak terlihat pada perbandingan teks biasa.',
  },
};

export function createDocGuideId(label: string, ext: string): ToolHowToGuide {
  return {
    steps: [
      `Unggah satu atau beberapa file ${label} (${ext}) di area unggah.`,
      'Atur orientasi halaman, ukuran font, margin, dan nomor halaman sesuai kebutuhan.',
      'Klik tombol konversi untuk memproses langsung di browser Anda.',
      'Periksa pratinjau halaman pertama lalu klik Unduh.',
    ],
    tip: `Untuk tabel lebar pada file ${ext}, pilih orientasi Lanskap agar seluruh kolom terbaca jelas.`,
  };
}

export function fallbackGuideId(isFormOrText: boolean): ToolHowToGuide {
  return {
    steps: [
      isFormOrText
        ? 'Masukkan data atau teks Anda pada panel input di atas.'
        : 'Unggah file Anda melalui area unggah di atas.',
      'Sesuaikan pengaturan dan opsi keluaran sesuai kebutuhan.',
      'Klik tombol proses utama untuk menjalankan alat.',
      'Periksa hasil pratinjau lalu klik Unduh untuk menyimpan file.',
    ],
    tip: 'Seluruh proses berjalan 100% secara lokal di browser Anda untuk kecepatan dan privasi maksimal.',
  };
}
