// index.html 옆의 base.css 를 <style> 로 넣어 파일 하나짜리 single.html 을 만든다.
// 사용: bun inline.mjs <페이지 폴더>/index.html
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// <link rel="stylesheet" href="base.css"> 와 끝에 / 가 붙은 형태를 모두 받는다.
const LINK = /<link\s+rel="stylesheet"\s+href="base\.css"\s*\/?>/;
const src = process.argv[2];
if (!src) {
	console.error("사용: bun inline.mjs <페이지 폴더>/index.html");
	process.exit(1);
}
const dir = dirname(src);
const html = readFileSync(src, "utf8");
if (!LINK.test(html)) {
	console.error(`${src} 에 base.css 를 거는 link 태그가 없습니다.`);
	process.exit(1);
}
const css = readFileSync(join(dir, "base.css"), "utf8");
const out = join(dir, "single.html");
// 치환 함수로 넣어 CSS 안의 $ 가 치환 패턴으로 해석되지 않게 한다.
writeFileSync(
	out,
	html.replace(LINK, () => `<style>\n${css}</style>`),
);
console.log(out);
