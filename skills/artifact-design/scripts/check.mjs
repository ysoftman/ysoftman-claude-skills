// 발행 전 점검: 금지 패턴 검색, 렌더 실측, 스크린샷 한 장.
// 사용: bun check.mjs <페이지 폴더>/index.html [폭=1280]
// 실측 항목: 가로 넘침, 꺾인 표 머리글, 문장 칸의 폭, 가장 작은 글자.
// 문제가 하나라도 있으면 종료 코드 1.
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const MIN_EM = 20; // 문장 칸의 최소 폭 (한글 약 20자)
const MIN_FONT = 13; // 가장 작은 글자 (px)

const arg = process.argv[2];
if (!arg || !existsSync(arg)) {
	console.error("사용: bun check.mjs <페이지 폴더>/index.html [폭=1280]");
	process.exit(2);
}
const src = resolve(arg);
const width = Number(process.argv[3] ?? 1280);
const html = readFileSync(src, "utf8");
const problems = [];

// 1. 금지 패턴: 페이지에 직접 쓴 CSS(style 블록과 style 속성)만 본다.
const FORBIDDEN = [
	[/[0-9]{2,}ch\s*[;,)}"]/, "ch 단위 폭 (한글은 px 나 em)"],
	[/word-break:\s*break-all/, "word-break: break-all"],
	[/overflow-wrap:\s*anywhere/, "overflow-wrap: anywhere"],
	[/text-wrap:\s*balance/, "text-wrap: balance (제목은 base.css 가 처리)"],
	[/font-size:\s*(1[0-2]|[0-9])(\.[0-9]+)?px/, "13px 보다 작은 글자"],
];
const css = [
	...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g),
	...html.matchAll(/\sstyle="([^"]*)"/g),
]
	.map((m) => m[1])
	.join("\n");
for (const [re, label] of FORBIDDEN) {
	const m = css.match(re);
	if (m) problems.push(`금지 패턴: ${label} → "${m[0].trim()}"`);
}

// 2. 렌더 실측: 페이지 사본에 측정 스크립트를 붙여 headless Chrome 으로 연다.
const PROBE = `
addEventListener("load", () => setTimeout(() => {
  const INLINE = new Set(["CODE","B","STRONG","SPAN","A","EM","I","S","BR","KBD","SMALL","MARK"]);
  const vis = e => e.offsetParent !== null && e.getClientRects().length > 0;
  const leaf = e => [...e.children].every(c => INLINE.has(c.tagName));
  const lines = e => {
    const cs = getComputedStyle(e);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const r = document.createRange(); r.selectNodeContents(e);
    const mids = [...r.getClientRects()].filter(b => b.width > 0.5).map(b => b.top + b.height / 2).sort((a, b) => a - b);
    let n = mids.length ? 1 : 0, last = mids[0];
    for (const m of mids) if (m - last > lh * 0.5) { n++; last = m; }
    return n;
  };
  const text = e => e.textContent.replace(/\\s+/g, " ").trim();
  const narrow = [...document.querySelectorAll("p, td, dd, li, div, span")]
    .filter(e => vis(e) && leaf(e) && getComputedStyle(e).display !== "inline")
    .map(e => {
      const cs = getComputedStyle(e);
      const w = e.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { em: w / parseFloat(cs.fontSize), n: lines(e), len: text(e).length, head: text(e).slice(0, 16) };
    })
    .filter(r => r.len >= 40 && r.n >= 3 && r.em < ${MIN_EM})
    .sort((a, b) => a.em - b.em);
  const wrappedTh = [...document.querySelectorAll("thead th")].filter(e => vis(e) && lines(e) > 1).map(text);
  const small = [...document.querySelectorAll("body *")]
    .filter(e => vis(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
    .map(e => ({ px: parseFloat(getComputedStyle(e).fontSize), head: text(e).slice(0, 16) }))
    .filter(r => r.px < ${MIN_FONT})
    .sort((a, b) => a.px - b.px);
  const bs = getComputedStyle(document.body);
  const out = {
    overflow: document.documentElement.scrollWidth - innerWidth,
    wrappedTh, narrow: narrow.slice(0, 5), narrowCount: narrow.length,
    small: small.slice(0, 5), smallCount: small.length,
    wordBreak: bs.wordBreak, tables: document.querySelectorAll("table").length,
  };
  const pre = document.createElement("pre");
  pre.id = "__check"; pre.hidden = true; pre.textContent = JSON.stringify(out);
  document.body.appendChild(pre);
}, 600));`;

const chrome =
	process.env.CHROME ??
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(chrome)) {
	console.log(
		"Chrome 을 찾지 못해 렌더 실측을 건너뜁니다 (CHROME 환경 변수로 경로 지정).",
	);
} else {
	const work = join(tmpdir(), "artifact-design-check");
	mkdirSync(work, { recursive: true });
	// base.css 를 상대 경로로 읽을 수 있게 사본은 페이지 폴더에 둔다. 밝은 테마로 고정한다.
	const copy = join(dirname(src), "_check.html");
	const themed = html.replace(/<html\b/i, '<html data-theme="light"');
	const shot = join(work, "page.png");
	const base = [
		"--headless=new",
		"--disable-gpu",
		"--no-first-run",
		"--hide-scrollbars",
		`--user-data-dir=${join(work, "chrome-profile")}`,
		"--virtual-time-budget=15000",
	];
	try {
		writeFileSync(copy, `${themed}\n<script>${PROBE}</script>\n`);
		const dump = spawnSync(
			chrome,
			[...base, `--window-size=${width},2000`, "--dump-dom", `file://${copy}`],
			{ encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
		);
		const m = dump.stdout?.match(/<pre id="__check"[^>]*>([\s\S]*?)<\/pre>/);
		if (!m) {
			problems.push(
				"렌더 실측 결과를 읽지 못했습니다 (페이지 스크립트 오류 확인).",
			);
		} else {
			const r = JSON.parse(
				m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"),
			);
			if (r.wordBreak !== "keep-all")
				problems.push(
					`body 의 word-break 가 ${r.wordBreak} (base.css 가 걸렸는지 확인)`,
				);
			if (r.overflow > 1)
				problems.push(`페이지가 옆으로 ${Math.round(r.overflow)}px 넘칩니다`);
			if (r.wrappedTh.length)
				problems.push(
					`꺾인 표 머리글 ${r.wrappedTh.length}개: ${r.wrappedTh.join(", ")}`,
				);
			for (const c of r.narrow)
				problems.push(
					`좁은 문장 칸: 폭 ${c.em.toFixed(1)}em, ${c.n}줄 → "${c.head}…"`,
				);
			if (r.narrowCount > r.narrow.length)
				problems.push(
					`좁은 문장 칸이 ${r.narrowCount - r.narrow.length}개 더 있습니다`,
				);
			for (const c of r.small)
				problems.push(`작은 글자: ${c.px}px → "${c.head}…"`);
			if (r.smallCount > r.small.length)
				problems.push(
					`작은 글자가 ${r.smallCount - r.small.length}곳 더 있습니다`,
				);
			console.log(`실측: 폭 ${width}px, 표 ${r.tables}개`);
		}
		writeFileSync(copy, themed);
		spawnSync(chrome, [
			...base,
			`--window-size=${width},2400`,
			`--screenshot=${shot}`,
			`file://${copy}`,
		]);
		if (existsSync(shot)) console.log(`스크린샷: ${shot}`);
	} finally {
		rmSync(copy, { force: true });
	}
}

if (problems.length) {
	console.log(`문제 ${problems.length}건`);
	for (const p of problems) console.log(`- ${p}`);
	process.exit(1);
}
console.log("통과");
