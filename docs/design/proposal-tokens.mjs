// Styles for the design document. Two layers:
//  1. document chrome (annotations, layout, table of contents);
//  2. the mock UI, scoped under `.m`, drawn only from direction tokens set by [data-dir].
import { readdirSync, readFileSync } from 'node:fs';

// Champion icons (Data Dragon, recompressed to JPEG for this document only), embedded once each as CSS backgrounds.
const artDir = new URL('./art/', import.meta.url);
export const artFiles = readdirSync(artDir).filter((f) => f.endsWith('.jpg')).sort();
export const artBytes = artFiles.reduce((n, f) => n + readFileSync(new URL(f, artDir)).length, 0);
const artCss = artFiles
  .map((f) => `.a-${f.replace('.jpg', '').replace(/\s/g, '')}{background-image:url(data:image/jpeg;base64,${readFileSync(new URL(f, artDir)).toString('base64')})}`)
  .join('\n');

export const A = {
  bg: '#14162F', sf: '#1E2145', sf2: '#2A2E5C', ln: '#4A4F8A', ln2: '#8A90D0', tx: '#F4F1E8', mu: '#BFC2E2',
  ac: '#FF7A66', acInk: '#14162F', pri: '#F4F1E8', priInk: '#14162F',
  t1: '#AEB3C9', t2: '#54D38E', t3: '#62AEFF', t4: '#BC96FF', t5: '#F6C844',
};
export const B = {
  bg: '#EFEDF7', sf: '#FFFFFF', sf2: '#F5F4FB', ln: '#C9C8DE', ln2: '#6A6D99', tx: '#1A1C3D', mu: '#4B4E76',
  ac: '#B8321C', acInk: '#FFFFFF', pri: '#2B2A8F', priInk: '#FFFFFF',
  t1: '#5C6178', t2: '#177A46', t3: '#1F5FD0', t4: '#6B38C8', t5: '#8A6200',
};
const vars = (d) =>
  `--bg:${d.bg};--sf:${d.sf};--sf2:${d.sf2};--ln:${d.ln};--ln2:${d.ln2};--tx:${d.tx};--mu:${d.mu};--ac:${d.ac};--aci:${d.acInk};--pri:${d.pri};--pii:${d.priInk};--t1:${d.t1};--t2:${d.t2};--t3:${d.t3};--t4:${d.t4};--t5:${d.t5}`;

export const css = `${artCss}
:root{--dbg:#ECEAF4;--dsf:#F8F7FC;--dink:#17193A;--dmu:#484B72;--dln:#C3C2DA;--dac:#3D2FC0;
--fda:Bahnschrift,"DIN Alternate","Avenir Next Condensed","Roboto Condensed","Arial Narrow",system-ui,sans-serif;
--fdb:ui-rounded,"SF Pro Rounded","Hiragino Maru Gothic ProN","Arial Rounded MT Bold",Nunito,system-ui,sans-serif;
--ft:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:72px;-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--dbg);color:var(--dink);font:16px/1.6 var(--ft);overflow-wrap:anywhere}
a{color:var(--dac);text-underline-offset:.2em}
:focus-visible{outline:3px solid var(--dac);outline-offset:3px}
.skip{position:absolute;left:16px;top:-5rem;z-index:20;padding:12px 16px;background:var(--dink);color:#fff;font-weight:700}
.skip:focus{top:16px}
.vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
svg.i{width:1em;height:1em;flex:none;vertical-align:-.12em;fill:currentColor}
.wrap{display:grid;grid-template-columns:236px minmax(0,1fr)}
.side{position:sticky;top:0;align-self:start;height:100vh;overflow:auto;padding:16px 16px 32px;background:var(--dsf);border-right:1px solid var(--dln);font-size:14px;line-height:1.35}
.gsw{margin:0 0 16px;padding-bottom:14px;border-bottom:1px solid var(--dln)}
.gsw p{margin:0 0 6px;font-size:12px;line-height:1.35;color:var(--dmu)}
.gsw p b{color:var(--dink)}
.gsw div{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px}
.gsw button,.tg2 button{min-height:44px;padding:6px 8px;font:700 13px/1.2 var(--ft);background:var(--dsf);color:var(--dink);border:2px solid var(--dink);cursor:pointer}
.gsw button[aria-pressed=true],.tg2 button[aria-pressed=true]{background:var(--dink);color:#fff}
.toc strong{display:block;font:700 19px/1.1 var(--fda);font-stretch:85%;margin-bottom:14px}
.toc ol{list-style:none;margin:0;padding:0}
.toc>ol>li{margin-bottom:10px}
.toc a{display:block;padding:5px 8px;color:var(--dink);text-decoration:none;border-left:3px solid transparent}
.toc a:hover{text-decoration:underline}
.toc a[aria-current]{border-left-color:var(--dac);font-weight:700;background:#E4E1F4}
.toc ol ol a{padding:3px 8px 3px 18px;color:var(--dmu);font-size:13px}
main{min-width:0;max-width:1220px;padding:0 clamp(16px,4vw,48px) 48px}
h1,h2,h3,h4{font-family:var(--fda);font-stretch:85%;line-height:1.1;margin:0;text-wrap:balance}
h2{font-size:clamp(1.8rem,4vw,2.5rem);padding-top:56px;margin-bottom:12px}
h3{font-size:1.55rem;margin:44px 0 10px}
h4{font-size:1.25rem}
h5{font:700 14px/1.3 var(--ft);margin:14px 0 2px;color:var(--dmu)}
p,ul,ol{margin:0 0 12px}
.lead{font-size:1.125rem;max-width:68ch}
.prose{max-width:74ch}
code{font:.9em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#DFDCEF;padding:1px 4px;border-radius:3px}
pre{margin:0 0 12px;padding:14px;background:var(--dink);color:#F4F1E8;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:auto;white-space:pre-wrap}
pre code{background:none;padding:0;font-size:inherit}
.hero{margin:0 calc(-1*clamp(16px,4vw,48px));padding:clamp(28px,5vw,56px) clamp(16px,4vw,48px) 0;overflow:hidden}
.hero h1{font-size:clamp(2.4rem,7vw,4.6rem);line-height:.95;letter-spacing:-.01em;max-width:14ch}
.hero .lead{color:var(--mu);margin:16px 0 0;max-width:60ch}
.hero dl{display:flex;flex-wrap:wrap;gap:6px 28px;margin:20px 0 0;font-size:14px;color:var(--mu)}
.hero dl div{display:flex;gap:6px}.hero dt{font-weight:700;color:var(--tx);white-space:nowrap;overflow-wrap:normal}.hero dd{margin:0}
.hand{display:flex;gap:12px;margin-top:32px;padding:14px 4px 0;overflow-x:auto}
.hand{padding-bottom:28px}
.hand .cw{flex:0 0 160px}
.read{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px 28px;margin:28px 0 0;padding:0;list-style:none;font-size:15px}
.read li{border-top:3px solid var(--dink);padding-top:8px}
.read b{display:block}
.dirs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,430px),1fr));gap:24px;margin:20px 0}
.dir{background:var(--dsf);border:1px solid var(--dln);padding:18px;min-width:0}
.dir.rec{border:3px solid var(--dink)}
.dir h3{margin:0 0 4px}
.rectag{display:inline-block;margin-bottom:8px;padding:2px 10px;background:var(--dink);color:#fff;font:700 13px var(--ft)}
.sw{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin:12px 0;padding:0;list-style:none;font-size:12px;line-height:1.3}
.sw i{display:block;height:38px;border:1px solid var(--dln)}
.sw b{display:block;margin-top:3px}
.spec{font-size:14px;width:100%;border-collapse:collapse;margin:8px 0 14px}
.spec th,.spec td{text-align:left;vertical-align:top;padding:6px 8px 6px 0;border-bottom:1px solid var(--dln)}
.spec thead th{font-size:13px;color:var(--dmu);border-bottom:2px solid var(--dink)}
.spec td.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.spec tbody th{white-space:nowrap;padding-right:14px}
.spec code{white-space:nowrap}
.m code{background:var(--sf2);color:inherit}
.tw{overflow-x:auto}
.pc{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;font-size:14px}
.pc ul{padding-left:18px;margin:0}
.type-a{font-family:var(--fda);font-stretch:75%}.type-b{font-family:var(--fdb)}
.tsp{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;margin:4px 0}
.tsp span{font-weight:700;line-height:1}
.smp{padding:14px;display:grid;gap:10px;max-width:360px;margin:12px 0}
.smp .bo{grid-template-columns:1fr 1fr}
.lab{padding:20px;margin:16px 0 8px}
.lab h4{color:var(--tx);font-family:var(--fd);margin:22px 0 4px}
.lab h4:first-child{margin-top:0}
.lab>p{color:var(--mu);font-size:14px;max-width:70ch;margin-bottom:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:22px 12px}
.grid>.cw{max-width:176px}
.rows{display:grid;gap:8px;max-width:380px}
.tg2{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}
.tg2 button{padding:8px 16px;font-size:15px}
.scr{display:grid;grid-template-columns:minmax(0,376px) minmax(0,1fr);gap:8px 36px;align-items:start;padding:28px 0;border-top:1px solid var(--dln)}
.scr>header{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;margin-bottom:8px}
.scr .code{font:700 1.25rem var(--fda);color:var(--dmu)}
.ms{font:700 12px/1.2 var(--ft);padding:3px 8px;border:1.5px solid var(--dink)}
.ms.m3{border-style:dashed}
.scr.multi{grid-template-columns:minmax(0,1fr)}
.frs{display:flex;flex-wrap:wrap;gap:22px 28px;align-items:flex-start}
.scr.multi .nts{max-width:none;columns:2 320px;column-gap:36px;margin-top:10px}
.scr.multi .nts>div{break-inside:avoid}
.fr{margin:0;min-width:0;max-width:100%}
.fr figcaption{margin-top:12px;font-size:13px;color:var(--dmu);max-width:360px}
.nts{font-size:15px;max-width:68ch}
.nts h5:first-child{margin-top:0}
.nts ul{padding-left:18px}
.nts li{margin-bottom:3px}
.ph{width:360px;max-width:100%;margin:6px;border-radius:22px;overflow:hidden;box-shadow:0 0 0 6px #0B0C1C}
.ph.cut{border-radius:22px 22px 0 0;-webkit-mask:linear-gradient(#000 calc(100% - 40px),transparent);mask:linear-gradient(#000 calc(100% - 40px),transparent)}
.dk{margin:6px;border-radius:12px;box-shadow:0 0 0 6px #0B0C1C;overflow:auto;max-width:100%}
.dki{min-width:1010px}
.sbd{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;width:100%;margin:0;padding:0;list-style:none;counter-reset:s}
.sbd li{counter-increment:s;font-size:13px;line-height:1.4}
.sbd .st{height:232px;padding:12px 8px;display:grid;place-content:center;justify-items:center;gap:8px;margin-bottom:8px;overflow:hidden}
.sbd li>b::before{content:counter(s) ". "}
.dfoot{margin-top:56px;padding-top:16px;border-top:1px solid var(--dln);font-size:13px;color:var(--dmu);max-width:74ch}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:20px 36px}
.steps ol{padding-left:20px}.steps li{margin-bottom:6px}
.stt{display:inline-block;padding:1px 8px;border:1.5px solid var(--dink);font-weight:700;font-size:13px;white-space:nowrap}
.stt.ok{background:var(--dink);color:#fff}.stt.op{border-style:dashed}
.dlog tbody th{white-space:normal;font-weight:400;min-width:16em}
.pair{padding:26px 0 8px;border-top:1px solid var(--dln)}
.ab{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px 28px;align-items:start;margin:14px 0 10px}
.ab>div{min-width:0}
.abh{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px;padding-bottom:6px;border-bottom:3px solid var(--dink);font:700 1.2rem/1.2 var(--fda)}
.abh span{padding:2px 8px;background:var(--dink);color:#fff;font:700 12px/1.4 var(--ft)}
.abp{padding:16px}
.abp .grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
.diff{columns:2 320px;column-gap:36px;max-width:none;padding-left:18px;font-size:15px}
.diff li{break-inside:avoid;margin-bottom:6px}
.which td,.which th{font-size:14px}
.which td:last-child,.which th:last-child{white-space:nowrap;overflow-wrap:normal}
.rate{display:block;font-weight:700}
.win{box-shadow:inset 4px 0 var(--dink);padding-left:10px!important}
@media (max-width:900px){.ab{grid-template-columns:minmax(0,1fr)}}
.note{border-left:4px solid var(--dink);padding:6px 0 6px 12px;font-size:15px;max-width:74ch}

[data-dir=a]{${vars(A)};--fd:var(--fda);--bgi:none;--rd:0px;--ra:0px;--rb:2px;--sh:none;--kn:var(--sf);--cut:9px;color-scheme:dark}
[data-dir=b]{${vars(B)};--fd:var(--fdb);--bgi:radial-gradient(color-mix(in srgb,var(--ln) 60%,transparent) 1px,transparent 1.6px) 0 0/16px 16px;--rd:12px;--ra:10px;--rb:999px;--sh:0 2px 8px rgba(26,28,61,.14);--kn:var(--sf);--cut:0px;color-scheme:light}
.m{background:var(--bgi,none) var(--bg);color:var(--tx);font:16px/1.45 var(--ft);--er:color-mix(in srgb,var(--ac) 14%,var(--sf))}
.m p{margin:0}
.t1{--tc:var(--t1);--n:1}.t2{--tc:var(--t2);--n:2}.t3{--tc:var(--t3);--n:3}.t4{--tc:var(--t4);--n:4}.t5{--tc:var(--t5);--n:5}
.top{display:flex;align-items:center;gap:8px;min-height:52px;padding:8px 16px;background:var(--sf);border-bottom:1px solid var(--ln)}
.bm{display:grid;place-items:center;width:24px;height:24px;background:linear-gradient(225deg,transparent 6px,var(--tx) 0);color:var(--bg);font:700 12px/1 var(--ft)}
.top>b{font:700 18px/1 var(--fd)}
.top .lnk{margin-left:auto;font-size:14px;font-weight:600;text-decoration:underline;text-underline-offset:.2em}
.av{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:var(--sf2);border:1px solid var(--ln2);font:700 12px var(--ft)}
.av.lg{width:56px;height:56px;font-size:20px}
.cx{padding:16px 16px 0}
.h1{font:700 30px/1.05 var(--fd);font-stretch:85%;text-wrap:balance}
.h1 small{display:block;margin-top:4px;font:400 15px/1.3 var(--ft);color:var(--mu)}
.h2{font:700 20px/1.2 var(--fd);margin-top:6px}
.bd{padding:14px 16px 22px;display:grid;gap:12px}
.bd>*{min-width:0}
.mu{color:var(--mu)}.sm{font-size:14px}
.m .a{text-decoration:underline;text-underline-offset:.2em;font-weight:600}
.lk,.nt,.sc,.rw,.it,.pn{border-radius:var(--rd);box-shadow:var(--sh)}
.lk{display:grid;grid-template-columns:1fr auto;gap:2px 12px;align-items:end;padding:12px 14px;background:var(--sf);border:1px solid var(--ln);border-left:6px solid var(--tx)}
.lk small{display:block;font-size:13px;color:var(--mu)}
.lk b{font-size:16px}
.lk .cdn{font:700 34px/1 var(--fd);font-variant-numeric:tabular-nums;text-align:right;display:block}
.lk.hot{background:var(--ac);border-color:var(--ac);color:var(--aci)}.lk.hot small{color:inherit}
.lk.shut{border-left-color:var(--ln2)}
.pn{padding:14px;background:var(--sf);border:1px solid var(--ln);display:grid;gap:10px}
.bt{display:flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:8px 16px;font:700 16px/1.2 var(--ft);text-align:center;color:var(--tx);border:2px solid var(--tx);border-radius:var(--rb)}
.bt-p{border:0;color:var(--pii);background:linear-gradient(225deg,transparent var(--cut),var(--pri) 0)}
.bt-d{border-color:var(--ac);color:var(--ac)}
.bt-s{min-height:44px;font-size:14px;border:1px solid var(--ln2)}
.bt.off{border:2px dashed var(--ln2);color:var(--mu);background:none}
.btr{display:grid;gap:10px}
.nt{display:grid;grid-template-columns:20px 1fr;gap:10px;padding:10px 12px;background:var(--sf);border:1px solid var(--ln2);font-size:15px}
.nt>.i{width:20px;height:20px;margin-top:1px}
.nt b{display:block}
.nt ul{margin:4px 0 0;padding-left:18px}
.nt-w{border:2px dashed var(--ac)}.nt-w>.i,.nt-e>.i{color:var(--ac)}
.nt-e{border:2px solid var(--ac);background:var(--er)}
.bo{display:grid;grid-template-columns:1fr 1fr;gap:16px 10px}
.cw{display:grid;grid-template-rows:1fr;gap:6px;min-width:0}
.cw>.cd,.cw>.es{grid-area:1/1}
.cw::before{content:"";grid-area:1/1;pointer-events:none}
.cw.sel::before{outline:3px solid var(--tx);outline-offset:1px}
.cw.foc::before{outline:3px solid #fff;outline-offset:5px;box-shadow:0 0 0 5px var(--bg)}
[data-dir=b] .cw.foc::before{outline-color:var(--pri)}
.cw.flg::before{outline:3px dashed var(--ac);outline-offset:1px}
.cw.err::before{outline:3px solid var(--ac);outline-offset:1px}
.cd{min-height:204px;--tl:0px;--tr:0px;--br:0px;--bl:0px;--bw:1px;--fc:color-mix(in srgb,var(--tc) 9%,var(--sf));
--poly:polygon(var(--tl) 0,calc(100% - var(--tr)) 0,100% var(--tr),100% calc(100% - var(--br)),calc(100% - var(--br)) 100%,var(--bl) 100%,0 calc(100% - var(--bl)),0 var(--tl));
display:flex;padding:var(--bw);background:var(--tc);clip-path:var(--poly)}
.cd.t2{--tr:11px;--bw:2px}.cd.t3{--tr:11px;--bl:11px;--bw:2px}.cd.t4,.cd.t5{--tl:11px;--tr:11px;--br:11px;--bl:11px;--bw:2px}
.ci{flex:1;min-width:0;position:relative;isolation:isolate;display:flex;flex-direction:column;gap:3px;padding:9px 10px 8px;background:var(--fc);clip-path:var(--poly);overflow:hidden}
.t3 .ci::before,.t4 .ci::before,.t5 .ci::before{content:"";position:absolute;inset:3px;z-index:-3;background:var(--tc);clip-path:var(--poly)}
.t3 .ci::after,.t4 .ci::after,.t5 .ci::after{content:"";position:absolute;inset:4px;z-index:-2;background:var(--fc);clip-path:var(--poly)}
.art{display:block;flex:none;width:64px;height:64px;background-color:var(--sf2);background-size:cover;background-position:center;box-shadow:inset 0 0 0 2px var(--tc,var(--ln2));border-radius:var(--ra)}
.art.s{width:44px;height:44px}.art.xs{width:36px;height:36px}
.art.gl{display:grid;place-items:center;color:var(--tc,var(--mu));background-image:repeating-linear-gradient(135deg,var(--sf2) 0 4px,var(--sf) 4px 8px)}
.art.gl .i{width:54%;height:54%}
.ar{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px;align-items:start;margin-top:2px}
.th{display:flex;justify-content:space-between;align-items:center;gap:6px;font:700 13px/1.2 var(--ft);color:var(--tc)}
.th span{display:flex;align-items:center;gap:5px}
.pp{width:33px;height:8px;flex:none;background:linear-gradient(90deg,var(--tc) calc(var(--n)*20%),var(--ln) 0);-webkit-mask:repeating-linear-gradient(90deg,#000 0 5px,transparent 5px 7px);mask:repeating-linear-gradient(90deg,#000 0 5px,transparent 5px 7px)}
.t5 .th{margin:-9px -10px 2px;padding:8px 12px 5px;background:var(--tc);color:var(--bg)}
.t5 .pp{background:linear-gradient(90deg,var(--bg) calc(var(--n)*20%),transparent 0)}
.ro{display:flex;align-items:center;gap:5px;font:700 13px/1.3 var(--ft);color:var(--mu)}
.ro .co{margin-left:auto;font-weight:400}.ro .co b{color:var(--tx)}
.ro,.ro .co{white-space:nowrap}
.ch .ro{font-size:12px;gap:4px;margin:0 -10px;padding:3px 10px;background:var(--sf2);border-block:1px solid var(--ln)}
.nm{font:700 23px/1.05 var(--fd);font-stretch:75%;margin-top:2px!important}
.nm{overflow-wrap:normal}.nm.l{font-size:19px}
.cs{font-size:12px;line-height:1.3;color:var(--mu)}
.ch .nm{font-size:20px}
.t4 .nm,.t5 .nm{padding-bottom:4px;border-bottom:5px solid;border-image:repeating-linear-gradient(135deg,var(--tc) 0 2px,transparent 2px 5px) 5}
.tm{font-size:13px;line-height:1.3;color:var(--mu)}
.tm span{display:block;margin-top:3px}
.tm b,.rn i,.tb i{display:inline-block;margin-right:4px;padding:0 5px;border:1px solid var(--ln2);font:700 12px/1.5 var(--ft);color:var(--tx)}
.fl{display:flex;gap:5px;align-items:flex-start;margin:2px -10px 0!important;padding:3px 10px;background:var(--ac);color:var(--aci);font:700 12px/1.3 var(--ft)}
.pt{margin-top:auto!important;font-size:13px;color:var(--mu)}
.pt b{font:700 26px/1 var(--fd);color:var(--tx);font-variant-numeric:tabular-nums}
.sl{display:flex;align-items:center;gap:4px;font-size:12px;color:var(--mu)}
.sl i{width:16px;height:12px;border:1.5px solid var(--tc);border-radius:3px}
.sl i.f{background:var(--tc)}
.sl i:last-of-type{margin-right:3px}
.lkd .ci{--fc:var(--sf)}
.dis .cd{background:var(--ln)}.dis .ci{--fc:var(--bg)}.dis .nm,.dis .pt b{color:var(--mu)}.dis .art{filter:grayscale(1);opacity:.55}
.tg{display:flex;align-items:center;gap:5px;font:700 13px/1.3 var(--ft)}
.tg.w{color:var(--ac)}
.es{min-height:204px;display:grid;place-content:center;justify-items:center;gap:2px;padding:10px;text-align:center;border:2px dashed var(--ln2);color:var(--mu);font-size:14px;border-radius:var(--rd)}
.es .i{width:38px;height:38px;margin-bottom:4px}
.es b{color:var(--tx);font:700 18px var(--fd)}
.rw{display:grid;grid-template-columns:20px 44px 1fr auto;gap:10px;align-items:center;min-height:62px;padding:8px 10px 8px 9px;background:var(--sf);border:1px solid var(--ln);border-left:5px solid var(--tc)}
.rw.nr{grid-template-columns:44px 1fr auto}
.rd{width:20px;height:20px;border:2px solid var(--ln2);border-radius:50%}
.rw.on{border-color:var(--tx);border-left-color:var(--tc);outline:2px solid var(--tx)}
.rw.on .rd{border-color:var(--tx);background:radial-gradient(var(--tx) 42%,transparent 48%)}
.rt{display:flex;align-items:center;gap:4px;font:700 12px/1.3 var(--ft);color:var(--tc)}
.rn{min-width:0}
.rn b{display:block;font:700 18px/1.15 var(--fd)}
.rn small{display:block;font-size:13px;line-height:1.35;color:var(--mu)}
.rp{text-align:right}
.rp b{display:block;font:700 20px/1 var(--fd);font-variant-numeric:tabular-nums}
.rp small{font-size:12px;color:var(--mu)}
.rw.dis{background:none;border-style:dashed;border-left-style:solid}
.rw.dis .rn b,.rw.dis .rp b{color:var(--mu)}.rw.dis .art{filter:grayscale(1);opacity:.55}
.tabs{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--sf);border-top:1px solid var(--ln)}
.tabs span{white-space:nowrap;position:relative;display:grid;justify-items:center;gap:2px;min-height:56px;padding:7px 2px 8px;border-top:3px solid transparent;font-size:12px;color:var(--mu)}
.tabs .i{width:20px;height:20px}
.tabs .on{color:var(--tx);font-weight:700;border-top-color:var(--tx)}
.bdg{position:absolute;top:3px;left:calc(50% + 5px);min-width:17px;padding:0 4px;border-radius:9px;background:var(--ac);color:var(--aci);font:700 11px/17px var(--ft);text-align:center}
.sc{display:grid;grid-template-columns:1fr auto;gap:0 12px;align-items:end;padding:12px 14px;background:var(--sf);border:1px solid var(--ln)}
.sc small{display:block;font-size:13px;color:var(--mu)}
.sc .big{font:700 48px/.95 var(--fd);font-variant-numeric:tabular-nums}
.sc .rk{font:700 22px/1 var(--fd);text-align:right;display:block}
.stb{display:inline-flex;align-items:center;gap:6px;justify-self:start;padding:3px 10px;border:2px solid var(--tx);font:700 14px/1.4 var(--ft)}
.stb.fin{background:var(--tx);color:var(--bg)}
.tb{width:100%;border-collapse:collapse;font-size:15px}
.tb caption{text-align:left;font-weight:700;padding-bottom:4px}
.tb th,.tb td{padding:9px 6px;border-bottom:1px solid var(--ln);text-align:left;vertical-align:top;font-weight:400}
.tb thead th{font-size:13px;font-weight:700;color:var(--mu);border-bottom:2px solid var(--ln2)}
.tb tbody th{font-weight:700;white-space:nowrap;overflow-wrap:normal}
.tb .n{text-align:right;white-space:nowrap;font:700 19px/1.2 var(--fd);font-variant-numeric:tabular-nums}
.tb .n.nd{font:400 13px/1.4 var(--ft);color:var(--mu);white-space:normal}
.tb small{display:block;font-size:13px;color:var(--mu)}
.cl{display:grid;grid-template-columns:36px minmax(0,1fr);gap:8px;align-items:start}
.tb tfoot th,.tb tfoot td{border-top:2px solid var(--tx);border-bottom:0;font-weight:700}
.tb .you th,.tb .you td{background:var(--sf2);font-weight:700}
.tb .you th{box-shadow:inset 5px 0 var(--tx)}
.tb .rkn{font:700 19px/1.2 var(--fd);padding-left:12px}
.wkl{display:flex;flex-wrap:wrap;gap:6px}
.wkl span,.chp span{display:inline-flex;align-items:center;min-height:36px;padding:4px 12px;border:1px solid var(--ln2);font-size:14px;border-radius:var(--rb)}
.wkl .on,.chp .on{background:var(--tx);color:var(--bg);font-weight:700;border-color:var(--tx)}
.chp{display:flex;flex-wrap:wrap;gap:6px}
.mt{display:grid;gap:5px;font-size:14px}
.mt>p{display:flex;justify-content:space-between;gap:8px}
.mt b{font:700 18px/1 var(--fd);font-variant-numeric:tabular-nums}
.mtb{height:12px;background:var(--sf2);border:1px solid var(--ln2);overflow:hidden}
.mtb i{display:block;height:100%;background:var(--tx)}
.mt.nr .mtb i{background:repeating-linear-gradient(90deg,var(--tx) 0 6px,transparent 6px 8px)}
.mt.ov .mtb{border:2px solid var(--ac)}
.mt.ov .mtb i{background:repeating-linear-gradient(135deg,var(--ac) 0 4px,transparent 4px 8px)}
.mt.ov b,.mt.ov .x{color:var(--ac);font-weight:700}
.lb{font-weight:700}
.in{display:flex;align-items:center;min-height:48px;padding:0 12px;background:var(--bg);border:2px solid var(--ln2);border-radius:var(--rd)}
.in.bad{border:2px dashed var(--ac)}
.hint{font-size:14px;color:var(--mu)}
.ft{display:grid;gap:8px;padding:16px;border-top:1px solid var(--ln);font-size:13px;color:var(--mu)}
.ft .a{color:var(--tx)}
.ft .lg{display:flex;gap:16px;font-size:14px}
.fs{padding:10px 16px;border-top:1px dashed var(--ln2);font-size:12px;font-style:italic;color:var(--mu)}
.scrim{padding:12px 16px;opacity:.4;display:grid;gap:8px}
.sh{display:grid;gap:10px;padding:8px 14px 16px;background:var(--sf);border-top:2px solid var(--ln2);border-radius:16px 16px 0 0}
.sh .rw,.sh .it{background:var(--sf2)}
.sh .rw.dis,.sh .it.dis{background:none}
.grab{width:40px;height:4px;margin:0 auto;border-radius:2px;background:var(--ln2)}
.shh{display:flex;justify-content:space-between;align-items:center;gap:8px}
.dlg{display:grid;gap:10px;margin:0 14px 16px;padding:16px;background:var(--sf2);border:2px solid var(--tx)}
.it{display:grid;grid-template-columns:1fr auto;gap:2px 10px;align-items:center;padding:10px 10px 10px 11px;background:var(--sf);border:1px solid var(--ln);border-left:5px solid var(--tc)}
.it .th{justify-content:flex-start;grid-column:1/-1}
.it b.nm2{font:700 18px/1.15 var(--fd)}
.it small{display:block;font-size:13px;color:var(--mu)}
.it .bn{text-align:right;font:700 24px/1 var(--fd)}
.it .bn small{font:400 12px var(--ft)}
.it .bt,.it .why{grid-column:1/-1;margin-top:6px}
.it.dis{border-style:dashed;border-left-style:solid}
.why{font-size:13px;font-weight:700;color:var(--mu)}
.pk{position:relative;width:132px;height:184px;margin:0 auto;display:grid;align-content:space-between;padding:26px 10px 14px;text-align:center;background:linear-gradient(225deg,transparent 14px,var(--sf2) 0);border-bottom:6px double var(--tx);font-size:13px;color:var(--mu)}
.pk::before{content:"";position:absolute;inset:0 14px auto 0;height:9px;background:repeating-linear-gradient(90deg,var(--tx) 0 5px,transparent 5px 10px)}
.pk b{display:block;font:700 18px/1.1 var(--fd);color:var(--tx);overflow-wrap:normal}
.pk.sm{width:92px;height:128px;padding:20px 6px 8px}.pk.sm b{font-size:12.5px}
.pk.open{border-bottom-style:dashed;transform:rotate(-4deg)}
.cbk{display:grid;place-items:center;border:2px solid var(--ln2);background:repeating-linear-gradient(45deg,var(--sf2) 0 6px,var(--sf) 6px 12px);border-radius:var(--rd)}
.mini{display:flex;gap:5px;justify-content:center}
.mini .cbk,.mini .mf{width:38px;height:54px}
.mini .mf{display:grid;place-items:center;align-content:center;gap:3px;border:2px solid var(--tc);background:var(--sf);color:var(--tc);font-size:11px}
.mini .mf .art{width:28px;height:28px;box-shadow:none}
.sbl{display:grid;gap:3px;width:130px;font-size:11px;text-align:left}
.sbl span{padding:2px 5px;border-left:4px solid var(--tc);background:var(--sf)}
.dup{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center}
.dup .arr{font:700 26px var(--fd)}
.stk{display:grid}
.stk>*{grid-area:1/1}
.stk>:nth-child(1){transform:translate(-8px,-8px);opacity:.55}.stk>:nth-child(2){transform:translate(-4px,-4px);opacity:.8}
.rv{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:8px;padding:14px}
.rv>div{display:grid}
.rv>div>*{grid-area:1/1;min-height:176px}
.rv .cd{min-height:176px}.rv .nm{font-size:18px}.rv .pt{display:none}
.rv>div:nth-child(1){--d:.1s}.rv>div:nth-child(2){--d:.6s}.rv>div:nth-child(3){--d:1.1s}.rv>div:nth-child(4){--d:1.6s}
.rv .fr2{transform:scaleX(0)}
.rv.go .cbk{animation:fo .2s var(--d) forwards}
.rv.go .fr2{animation:fi .22s calc(var(--d) + .2s) forwards}
.rv.done .cbk{display:none}.rv.done .fr2{transform:none;animation:none}
@keyframes fo{to{transform:scaleX(0)}}
@keyframes fi{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.demo{max-width:720px;border-radius:12px;overflow:hidden;box-shadow:0 0 0 6px #0B0C1C;margin:6px}
.demo .ctl{display:flex;flex-wrap:wrap;gap:8px;padding:0 14px 14px}
.demo button{min-height:44px;padding:8px 16px;font:700 15px var(--ft);cursor:pointer;color:var(--tx);background:none;border:2px solid var(--tx)}
.demo button.p{background:var(--pri);color:var(--pii);border-color:var(--pri)}
.demo button:focus-visible{outline:3px solid var(--tx);outline-offset:3px}
.demo .say{padding:0 14px 14px;font-size:14px;color:var(--mu);min-height:3em}
.dgrid{display:grid;grid-template-columns:1fr 250px;gap:16px;padding:16px 20px 20px}
.dgrid .bo{grid-template-columns:repeat(6,minmax(0,1fr));grid-column:1/-1}
.dnav{display:flex;gap:22px;padding:0 20px;border-bottom:1px solid var(--ln);font-size:15px}
.dnav span{padding:12px 0 10px;border-bottom:3px solid transparent;color:var(--mu)}
.dnav .on{color:var(--tx);font-weight:700;border-bottom-color:var(--tx)}
.dpick{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.strip{display:flex;gap:10px;padding:16px 16px 6px;overflow:hidden}
.strip .cw{flex:0 0 152px}
.es.cod{min-height:150px}.es.cod b{font-size:58px;line-height:1}
.pn.dz{border:2px dashed var(--ac)}
.cbk.lg{width:132px;height:184px;margin:0 auto}
.pkr{grid-template-columns:auto 1fr;gap:12px;align-items:center}
[data-dir=b] .cd{clip-path:none;padding:0;background:none;border:calc(var(--bw) + 1px) solid var(--tc);border-radius:14px;box-shadow:0 0 0 3px #fff,0 5px 12px rgba(26,28,61,.2)}
[data-dir=b] .ci{clip-path:none;border-radius:10px}
[data-dir=b] .ci::before,[data-dir=b] .ci::after{clip-path:none;border-radius:8px}
[data-dir=b] .cw::before{border-radius:16px}
[data-dir=b] .lk{border-left-width:1px}
[data-dir=b] .lk.hot{border-color:var(--ac)}
@media (forced-colors:active){.cd{border:2px solid CanvasText}.fl{border:1px solid CanvasText}}
@media (max-width:1099px){html{scroll-padding-top:128px}.wrap{display:block}.side{z-index:10;height:auto;overflow:visible;padding:8px 12px 0;border-right:0;border-bottom:1px solid var(--dln)}.gsw{margin:0;padding:0;border:0}.gsw p{display:none}.gsw div{margin:0}.toc{display:flex;align-items:center;gap:12px;overflow-x:auto;white-space:nowrap}.toc strong{display:none}.toc>ol{display:flex;gap:2px}.toc>ol>li{margin:0}.toc ol ol{display:none}.toc a{padding:8px 10px;border-left:0;border-bottom:3px solid transparent}.toc a[aria-current]{border-bottom-color:var(--dac)}}
@media (max-width:860px){.lab{padding:16px 12px}.scr{grid-template-columns:minmax(0,1fr)}.pc{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.rv .cbk{display:none}.rv .fr2{transform:none;animation:none!important}}
`;
