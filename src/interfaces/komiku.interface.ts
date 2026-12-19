// Tipe data Komiku — mengikuti bentuk interface sumber lain di wajik
// (anoboy/oploverz), tapi field-nya disesuaikan dengan yang
// benar-benar ada di HTML Komiku (terverifikasi 2026-12-06/07).

export interface IKomikuSearchCard {
  title: string;
  slug: string; // slug manga, mis. "ao-ashi"
  poster: string | null;
  url: string;
  type: string | null; // "Manga" | "Manhwa" | "Manhua" | null
  firstChapter: number | null; // chapter awal (dari kartu hasil cari)
  latestChapter: number | null; // chapter terbaru (dari kartu hasil cari)
}

export interface IKomikuChapterRef {
  chapter: number; // ternormalisasi: "06" -> 6, "1-1" -> 1.1
  chapterSlug: string; // mis. "ao-ashi-chapter-06" (dipakai di URL chapter)
  url: string;
  label: string; // mis. "Chapter 6"
}

export interface IKomikuMangaDetails {
  title: string;
  slug: string;
  altTitle: string | null;
  type: string | null; // "Manga" | "Manhwa" | "Manhua" | null
  status: string | null; // "Ongoing" | "Completed" | null
  author: string | null;
  poster: string | null;
  synopsis: string | null;
  genres: string[];
  totalChapters: number; // = chapters.length (daftar lengkap, 1 halaman)
  latestChapter: number; // nomor chapter terbesar
  chapters: IKomikuChapterRef[]; // terurut menaik
}

export interface IKomikuChapterImage {
  page: number; // urutan baca, 1..N
  url: string; // hotlink langsung ke img.komiku.org — JANGAN di-cache
}

export interface IKomikuChapterDetails {
  chapterSlug: string; // mis. "ao-ashi-chapter-1"
  chapter: number; // ternormalisasi (lihat IKomikuChapterRef)
  title: string; // mis. "Ao Ashi Chapter 1"
  mangaSlug: string | null; // slug manga (bisa beda dari prefix chapter,
  // mis. chapter "one-piece-..." -> manga "komik-one-piece-indo")
  mangaTitle: string | null;
  url: string;
  prevChapterSlug: string | null;
  nextChapterSlug: string | null;
  images: IKomikuChapterImage[]; // terurut sesuai urutan baca
}

/* Kartu katalog komik untuk home/popular/latest/ongoing/completed/
   genre. Sumber katalog saat ini Komikcast (Komiku 403 dari egress
   server; lihat controller) — slug yang sama diterima endpoint
   /komiku/manga/:slug lewat rantai fallback existing. */
export interface IKomikuCatalogCard {
  title: string;
  slug: string;
  poster: string | null;
  type: string | null; // "Manga" | "Manhwa" | "Manhua" | null
  status: string | null; // terisi pada endpoint ongoing/completed
  latestChapter: number | null;
  genres: string[]; // terisi pada endpoint genre
}

export interface IKomikuGenreRef {
  title: string;
  genreId: string;
}
