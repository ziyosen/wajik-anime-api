// Tes parser Komikindo dengan fixture sintetis pola /komik/<id>-<slug>/
// + /<slug>-chapter-<n>/ (HTML asli 403 dari jaringan uji).
// Jalankan: node test/test-komikindo.ts
import komikindoParser from "../src/parsers/komikindo.parser.ts";

let fail = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`);
  if (!cond) fail++;
};

const search = komikindoParser.parseSearchResults(
  `<div><a href="https://komikindo.sh/komik/123-one-piece/"><img src="https://img.example/op.jpg"></a><h3>One Piece</h3></div>`
);
check("search slug+title", search[0]?.slug === "123-one-piece" && search[0]?.title === "One Piece");

const detail = komikindoParser.parseMangaDetails(
  `<h1>One Piece</h1><div class="thumb"><img data-src="https://img.example/op.jpg"></div>
   <a href="/one-piece-chapter-2/">Chapter 2</a><a href="/one-piece-chapter-1/">Chapter 1</a>
   <a href="/genre/action/">Action</a>`,
  "123-one-piece"
);
check("detail chapters urut", detail.chapters.map((c) => c.chapter).join(",") === "1,2");
check("detail genre", detail.genres.includes("Action"));

const chapter = komikindoParser.parseChapterImages(
  `<h1>One Piece Chapter 1</h1><div id="readerarea">
   <img data-src="https://img.example/1.jpg"><img src="https://img.example/2.jpg">
   <img src="https://img.example/logo.png"></div>`,
  "one-piece-chapter-1"
);
check("chapter images", chapter.images.length === 2 && chapter.chapter === 1);

process.exit(fail ? 1 : 0);
