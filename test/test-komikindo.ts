// Tes parser Komikindo/Komikstation dengan fixture sintetis pola
// /komik/<id>-<slug>/ + /<slug>-chapter-<n>/ (HTML asli Komikindo
// 403 dari jaringan uji; struktur .genxed/.mgen/#readerarea dari
// probe Komikstation + API live 2026-12-19).
// Jalankan: node test/test-komikindo.ts
import komikindoParser from "../src/parsers/komikindo.parser.ts";

let fail = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`);
  if (!cond) fail++;
};

const search = komikindoParser.parseSearchResults(
  `<div><a href="https://komikindo.sh/komik/123-one-piece/"><img src="https://img.example/op.jpg"></a><h3>One Piece</h3></div>
   <div><a href="https://komikindo.sh/komik/boruto-two-blue-vortex/"><h3>Boruto</h3></a></div>`,
  "one piece",
);
check("search slug+title", search[0]?.slug === "123-one-piece" && search[0]?.title === "One Piece");
check("search rekomendasi tersaring query", search.length === 1);

const detail = komikindoParser.parseMangaDetails(
  `<h1>One Piece</h1><div class="thumb"><img data-src="https://img.example/op cover.jpg"></div>
   <div class="genxed"><a href="/genre/action/">Action</a><a href="/genre/adventure/">Adventure</a></div>
   <div class="rekomendasi"><a href="/genre/horror/">Horror</a>
   <a href="/naruto-chapter-1/">Naruto Chapter 1</a></div>
   <div class="entry-content-single"><p>Sinopsis One Piece.</p></div>
   <a href="/one-piece-chapter-2/">Chapter 2</a><a href="/one-piece-chapter-1-1/">Chapter 1.1</a><a href="/one-piece-chapter-001/">Chapter 1</a>`,
  "123-one-piece",
);
check("detail chapters urut + desimal", detail.chapters.map((c) => c.chapter).join(",") === "1,1.1,2");
check("detail genre scoped .genxed saja", detail.genres.join(",") === "Action,Adventure");
check("detail poster spasi ter-encode", detail.poster === "https://img.example/op%20cover.jpg");
check("detail sinopsis", detail.synopsis === "Sinopsis One Piece.");

const stationDetail = komikindoParser.parseMangaDetails(
  `<h1>Eleceed</h1><span class="mgen"><a href="https://komikstation.org/genres/action/">Action</a></span>
   <a href="/genre/romance/">Romance rekomendasi</a>`,
  "eleceed",
);
check("detail genre scoped .mgen saja", stationDetail.genres.join(",") === "Action");

const chapter = komikindoParser.parseChapterImages(
  `<h1>One Piece Chapter 1</h1><div id="readerarea">
   <img src="https://blogger.googleusercontent.com/img/b/xyz/s1600/Ci2tu58QjrSN.gif">
   <img data-src="https://bukansiapasiapa.lol/media/1/chapter-1/001 page.jpg">
   <img src="https://amatipolanyatirudesainnya.lol/media/1/chapter-1/002.jpg">
   <img src="https://img.example/logo.png"></div>`,
  "one-piece-chapter-001",
);
check(
  "chapter banner GIF blogger dibuang + spasi encode",
  chapter.images.length === 2 &&
    chapter.chapter === 1 &&
    chapter.images[0]?.url === "https://bukansiapasiapa.lol/media/1/chapter-1/001%20page.jpg",
);

process.exit(fail ? 1 : 0);
