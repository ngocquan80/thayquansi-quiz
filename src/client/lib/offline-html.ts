// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Exports a 100% self-contained single .html self-practice file (0 server, 0 external CDN, XSS-safe DOM textContent + static MathML <template> cloning, zero innerHTML).

import katex from 'katex';
import { parseDataImageUrl } from '../../shared/cqa';
import type { ABCDAnswer, QuizDeck, TextAnswer } from '../../shared/types';
import { STANDALONE_FONT_FACE_CSS } from './standalone-fonts';

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

type RichPart = string | { m: number; d?: 1; f: string };
type RichText = string | RichPart[];

const MATH_SPLIT_RE = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
const UNSAFE_TAG_RE = /<\/?(?:script|template|iframe|object|embed|svg)\b/i;
const UNSAFE_ATTR_RE = /\bon[a-z]+\s*=/i;
const ANNOTATION_TAG_RE = /<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi;

function createMathCollector() {
  const indexByKey = new Map<string, number>();
  const templates: string[] = [];

  const toRich = (input: string): RichText => {
    if (!input.includes('$')) return input;
    MATH_SPLIT_RE.lastIndex = 0;
    const parts: RichPart[] = [];
    let last = 0;
    let hasMath = false;
    let match: RegExpExecArray | null;

    while ((match = MATH_SPLIT_RE.exec(input)) !== null) {
      if (match.index > last) {
        parts.push(input.slice(last, match.index));
      }
      const isDisplay = match[1] !== undefined;
      const expr = (isDisplay ? match[1] : match[2]) ?? '';
      const rawToken = isDisplay ? `$$${expr}$$` : `$${expr}$`;
      const key = `${isDisplay ? 'D' : 'I'}:${expr}`;

      let id = indexByKey.get(key);
      if (id === undefined) {
        try {
          const rendered = katex.renderToString(expr, {
            displayMode: isDisplay,
            output: 'mathml',
            throwOnError: false,
            trust: false,
            strict: 'ignore',
            maxSize: 10,
            maxExpand: 200,
          });
          const withoutAnnotations = rendered.replace(ANNOTATION_TAG_RE, '');
          if (!UNSAFE_TAG_RE.test(rendered) && !UNSAFE_ATTR_RE.test(withoutAnnotations)) {
            id = templates.length;
            indexByKey.set(key, id);
            templates.push(`<template id="tqs-m-${id}">${rendered}</template>`);
          }
        } catch {
          id = undefined;
        }
      }

      if (id !== undefined) {
        hasMath = true;
        parts.push(isDisplay ? { m: id, d: 1, f: rawToken } : { m: id, f: rawToken });
      } else {
        parts.push(rawToken);
      }
      last = MATH_SPLIT_RE.lastIndex;
    }

    if (!hasMath) return input;
    if (last < input.length) {
      parts.push(input.slice(last));
    }
    return parts;
  };

  return { toRich, templates };
}

export function buildStandalonePracticeHtml(deck: QuizDeck): string {
  const math = createMathCollector();

  const safeData = {
    title: deck.title,
    titleRich: math.toRich(deck.title),
    description: deck.description,
    descriptionRich: deck.description ? math.toRich(deck.description) : '',
    questions: deck.questions.map((q) => {
      let answers: unknown[];
      if (q.type === 'ABCD' || q.type === 'CHECK') {
        answers = (q.answers as ABCDAnswer[]).map((a) => ({
          answer: a.answer,
          rich: math.toRich(a.answer),
          right: a.right === true,
        }));
      } else if (q.type === 'TEXT') {
        answers = (q.answers as TextAnswer[]).map((a) => ({
          answer: a.answer,
          case_sensitive: a.case_sensitive === true,
        }));
      } else {
        answers = q.answers.map((a) => ({
          answer: a.answer,
          rich: math.toRich(a.answer),
        }));
      }
      return {
        type: q.type,
        question: q.question,
        questionRich: math.toRich(q.question),
        time: q.time,
        answers,
        image: typeof q.image === 'string' && parseDataImageUrl(q.image) ? q.image.trim() : null,
        explanation: q.explanation ?? '',
        explanationRich: q.explanation ? math.toRich(q.explanation) : '',
      };
    }),
  };

  const templateBlock = math.templates.length > 0 ? `\n${math.templates.join('\n')}` : '';

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(deck.title)} | Tự luyện ngoại tuyến</title>
<style>
  ${STANDALONE_FONT_FACE_CSS}
  :root{--bg:#FAF8F4;--card:#FFFFFF;--soft:#F3EFE7;--heading:#18202B;--ink:#124E96;--ink-hover:#0B3970;--focus:#1B66C9;--text:#343D4B;--muted:#555F6E;--line:#DFDCD4;--line-strong:#C7C2B7;--ok-bg:#EAF4F4;--ok-line:#85CED1;--ok-fg:#0D5F66;--bronze-bg:#F5EFE3;--bronze-line:#CFC1A3;--bronze:#6E5423;--bronze-ink:#523E18}
  *{box-sizing:border-box}
  body{margin:0;font-family:"Be Vietnam Pro",sans-serif;font-size:1rem;font-weight:400;background:var(--bg);color:var(--text);line-height:1.55}
  .wrap{max-width:780px;margin:0 auto;padding:12px 12px 24px}
  .banner{background:var(--ink);color:#FFFFFF;padding:8px 12px;border-radius:6px;font-size:1rem;margin-bottom:10px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;box-shadow:0 2px 10px rgba(24,32,43,.05)}
  h1,h2{font-family:"Lora",serif;font-weight:700;color:var(--heading);margin:0 0 8px;line-height:1.25}
  h1{font-size:clamp(1.35rem,3vw,1.85rem)}
  h2{font-size:1.35rem}
  .meta{color:var(--muted);font-size:1rem;margin:0 0 10px}
  .qimg{max-width:100%;max-height:220px;border-radius:10px;border:1px solid var(--line);display:block;margin:8px auto;background:#FFFFFF}
  .grid{display:grid;grid-template-columns:1fr;gap:8px;margin-top:10px}
  @media(min-width:600px){.grid{grid-template-columns:1fr 1fr}}
  .tile{min-height:48px;border:1.5px solid transparent;border-radius:6px;color:#FFFFFF;font-family:inherit;font-size:1rem;font-weight:400;padding:10px 12px;text-align:left;cursor:pointer;display:flex;gap:10px;align-items:center;transition:opacity 160ms ease,transform 160ms ease}
  .tile:disabled{cursor:default}
  .tile-sym{flex-shrink:0}
  .tile-body{flex:1;min-width:0}
  .tile:focus-visible,.btn:focus-visible,.ord button:focus-visible,.inp:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
  .t0{background:#124E96}.t1{background:#0D5F66}.t2{background:#6E5423}.t3{background:#343D4B}.t4{background:#0B3970}.t5{background:#523E18}
  .tile.dim{opacity:.42}.tile.ok{outline:3px solid var(--ok-fg);outline-offset:2px}.tile.sel{outline:3px solid var(--heading);outline-offset:2px}
  .btn{min-height:44px;padding:8px 16px;border-radius:6px;border:1px solid var(--ink);background:var(--ink);color:#FFFFFF;font-family:inherit;font-size:1rem;font-weight:400;cursor:pointer;margin-top:10px;transition:background-color 160ms ease}
  .btn:hover:not(:disabled){background:var(--ink-hover)}
  .btn:disabled{opacity:.6;cursor:default}
  .btn.sec{background:#FFFFFF;color:var(--ink);border-color:var(--line-strong)}
  .btn.sec:hover:not(:disabled){background:#EDF3FA;border-color:var(--ink)}
  .inp-label{display:block;font-weight:400;font-size:1rem;color:var(--ink);margin-top:10px}
  .inp{width:100%;min-height:46px;font-family:inherit;font-size:1rem;padding:8px 12px;border:1.5px solid #767066;border-radius:6px;margin-top:6px;background:#FFFFFF;color:var(--text)}
  .ord{display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--soft);border:1px solid var(--line);border-radius:6px;padding:8px 10px;margin-top:6px}
  .ord-text{flex:1;min-width:0}
  .ord button{min-width:44px;min-height:44px;border-radius:6px;border:1px solid var(--line-strong);background:#FFFFFF;color:var(--ink);font-family:inherit;font-weight:400;font-size:1rem;cursor:pointer;transition:background-color 160ms ease}
  .ord button:hover:not(:disabled){background:#EDF3FA;border-color:var(--ink)}
  .ord button:disabled{opacity:.4;cursor:default}
  .fb{margin-top:10px;padding:10px 12px;border-radius:6px;font-weight:400;border:1px solid var(--line);background:var(--soft)}
  .fb.good{background:var(--ok-bg);border-color:var(--ok-line);color:var(--ok-fg)}
  .fb.bad{background:var(--bronze-bg);border-color:var(--bronze-line);color:var(--bronze-ink)}
  .fb.warn{background:var(--bronze-bg);border-color:var(--bronze-line);color:var(--bronze-ink)}
  .katex math{font-size:1.06em}
  .katex annotation{display:none}
  .math-display{display:block;margin:6px 0;text-align:center}
  footer{margin-top:12px;font-size:1rem;color:var(--muted);text-align:center}
  @media(max-width:600px){.wrap{padding:6px 10px 12px}.banner{padding:5px 10px;margin-bottom:6px;line-height:1.35}.card{padding:10px 12px}.meta{margin-bottom:6px}.qimg{max-height:130px}h1{font-size:1.35rem;line-height:1.2;margin-bottom:6px}.grid{gap:6px;margin-top:8px}.tile{min-height:44px;padding:7px 10px;line-height:1.3}footer{margin-top:8px;line-height:1.35}}
  @media(max-height:460px){.wrap{padding:6px 10px 12px}.banner{padding:4px 10px;margin-bottom:6px}.card{padding:10px 14px}.meta{margin-bottom:6px}.qimg{max-height:110px}footer{margin-top:8px}}
  @media(prefers-reduced-motion:reduce){*{transition:none!important;transform:none!important}}
</style>
</head>
<body>
<div class="wrap">
  <div class="banner">Tự luyện ngoại tuyến 0đ · Chạy ngay trên máy, không gửi dữ liệu lên mạng · Nguồn: quiz.thayquansi.id.vn (MPL-2.0)</div>
  <main class="card" id="app"></main>
  <footer>Xuất từ Trò chơi Trắc nghiệm 0đ (thayquansi.id.vn) · Kế thừa chuẩn ClassQuiz (MPL-2.0)</footer>
</div>${templateBlock}
<script id="quiz-data" type="application/json">${escapeJsonForScript(safeData)}</script>
<script>
(function(){
  const DECK = JSON.parse(document.getElementById('quiz-data').textContent);
  const TYPE_VI = {ABCD:'Trắc nghiệm (1 đáp án)',CHECK:'Chọn nhiều đáp án',TEXT:'Trả lời ngắn',VOTING:'Bình chọn nhanh',ORDER:'Sắp xếp thứ tự'};
  const SYMS = ['▲','◆','●','■','★','✚'];
  const app = document.getElementById('app');
  let idx = -1, score = 0, gradedTotal = 0, locked = false, selectedSet = new Set(), orderArr = [];

  function el(tag, attrs, text){
    const n = document.createElement(tag);
    if(attrs){for(const [k,v] of Object.entries(attrs)){if(k==='class')n.className=v;else if(k==='onclick')n.addEventListener('click',v);else n.setAttribute(k,String(v));}}
    if(text!==undefined)n.textContent=text;
    return n;
  }
  function appendRich(parent, richVal, fallback){
    if(Array.isArray(richVal)){
      for(const part of richVal){
        if(typeof part==='string'){
          parent.appendChild(document.createTextNode(part));
        }else if(part && typeof part.m==='number'){
          const tpl=document.getElementById('tqs-m-'+part.m);
          if(tpl && tpl.content){
            if(part.d){
              const wrap=el('span',{class:'math-display'});
              wrap.appendChild(tpl.content.cloneNode(true));
              parent.appendChild(wrap);
            }else{
              parent.appendChild(tpl.content.cloneNode(true));
            }
          }else{
            parent.appendChild(document.createTextNode(part.f||''));
          }
        }
      }
      return;
    }
    parent.appendChild(document.createTextNode(String(richVal!==undefined&&richVal!==null?richVal:fallback||'')));
  }
  function norm(s,cs){const c=String(s||'').normalize('NFC').trim().replace(/\\s+/g,' ');return cs===true?c:c.toLocaleLowerCase('vi-VN');}
  function shuffleNonIdentity(a){
    const b=a.slice();
    if(b.length<2)return b;
    const allSame=b.every(x=>x.answer===b[0].answer);
    for(let tries=0;tries<10;tries++){
      for(let i=b.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[b[i],b[j]]=[b[j],b[i]];}
      if(allSame || b.some((x,i)=>x.orig!==i))return b;
    }
    if(!allSame){const t=b[0];b[0]=b[1];b[1]=t;}
    return b;
  }

  function render(){
    app.textContent='';
    if(idx<0){
      const h=el('h1'); appendRich(h,DECK.titleRich,DECK.title); app.appendChild(h);
      if(DECK.description){const p=el('p',{class:'meta'}); appendRich(p,DECK.descriptionRich,DECK.description); app.appendChild(p);}
      app.appendChild(el('p',{class:'meta'},'Tổng số câu: '+DECK.questions.length+' câu · Có thể làm lại nhiều lần, không cần kết nối mạng.'));
      app.appendChild(el('button',{class:'btn',type:'button',onclick:()=>{idx=0;score=0;gradedTotal=0;prep();render();}},'Bắt đầu tự luyện'));
      return;
    }
    if(idx>=DECK.questions.length){
      app.appendChild(el('h1',null,'Hoàn thành bài tự luyện!'));
      app.appendChild(el('p',{style:'font-size:1.5rem;font-weight:700;color:#124E96'},'Kết quả: '+score+' / '+gradedTotal+' câu chấm điểm đúng'));
      app.appendChild(el('button',{class:'btn',type:'button',onclick:()=>{idx=0;score=0;gradedTotal=0;prep();render();}},'Làm lại từ đầu'));
      return;
    }
    const q=DECK.questions[idx];
    app.appendChild(el('div',{class:'meta'},'Câu '+(idx+1)+' / '+DECK.questions.length+' · '+(TYPE_VI[q.type]||q.type)));
    const qh=el('h1'); appendRich(qh,q.questionRich,q.question); app.appendChild(qh);
    if(q.image && /^data:image\\/(?:jpeg|png|webp|gif);base64,/.test(q.image)){
      app.appendChild(el('img',{class:'qimg',src:q.image,alt:'Hình minh họa câu '+(idx+1)}));
    }
    const fbBox = el('div',{'aria-live':'polite'});
    function showFb(kind,msg,appendBody){
      fbBox.textContent='';
      const box=el('div',{class:'fb '+(kind||'')});
      if(msg)box.appendChild(document.createTextNode(msg));
      if(typeof appendBody==='function')appendBody(box);
      if(q.explanation){
        const ex=el('div',{style:'font-weight:400;margin-top:6px'});
        ex.appendChild(document.createTextNode('Giải thích: '));
        appendRich(ex,q.explanationRich,q.explanation);
        box.appendChild(ex);
      }
      fbBox.appendChild(box);
      const nextBtn=el('button',{class:'btn',type:'button',onclick:()=>{idx++;prep();render();}},idx+1<DECK.questions.length?'Câu tiếp theo →':'Xem kết quả');
      fbBox.appendChild(nextBtn);
    }

    if(q.type==='ABCD' || q.type==='VOTING'){
      const g=el('div',{class:'grid'});
      q.answers.forEach((a,i)=>{
        const b=el('button',{class:'tile t'+(i%6),type:'button'});
        b.appendChild(el('span',{class:'tile-sym','aria-hidden':'true'},SYMS[i%6]));
        const body=el('span',{class:'tile-body'}); appendRich(body,a.rich,a.answer); b.appendChild(body);
        b.addEventListener('click',()=>{
          if(locked)return; locked=true;
          Array.from(g.children).forEach((btn,bi)=>{
            btn.disabled=true;
            if(q.type==='ABCD'){if(q.answers[bi].right===true)btn.classList.add('ok');else if(bi!==i)btn.classList.add('dim');}
            else if(bi!==i)btn.classList.add('dim');
          });
          if(q.type==='VOTING'){showFb('','Đã ghi nhận lựa chọn của bạn (câu bình chọn không tính điểm).');}
          else{gradedTotal++; if(a.right===true){score++;showFb('good','Chính xác!');}else{showFb('bad','Chưa đúng. Đáp án đúng đã được tô viền xanh.');}}
        });
        g.appendChild(b);
      });
      app.appendChild(g);
    }else if(q.type==='CHECK'){
      const g=el('div',{class:'grid'});
      q.answers.forEach((a,i)=>{
        const isSel=selectedSet.has(i);
        const b=el('button',{class:'tile t'+(i%6)+(isSel?' sel':''),type:'button','aria-pressed':String(isSel)});
        const sym=el('span',{class:'tile-sym','aria-hidden':'true'},(isSel?'☑ ':'☐ ')+SYMS[i%6]);
        const body=el('span',{class:'tile-body'}); appendRich(body,a.rich,a.answer);
        b.appendChild(sym); b.appendChild(body);
        b.addEventListener('click',()=>{
          if(locked)return;
          if(selectedSet.has(i))selectedSet.delete(i);else selectedSet.add(i);
          const nowSel=selectedSet.has(i);
          b.classList.toggle('sel',nowSel);
          b.setAttribute('aria-pressed',String(nowSel));
          sym.textContent=(nowSel?'☑ ':'☐ ')+SYMS[i%6];
        });
        g.appendChild(b);
      });
      app.appendChild(g);
      const sub=el('button',{class:'btn',type:'button',onclick:()=>{
        if(locked)return; locked=true; gradedTotal++;
        sub.disabled=true;
        const ok=q.answers.every((a,i)=>(a.right===true)===selectedSet.has(i));
        Array.from(g.children).forEach((btn,bi)=>{
          btn.disabled=true;
          if(q.answers[bi].right===true)btn.classList.add('ok');else btn.classList.add('dim');
        });
        if(ok){score++;showFb('good','Chính xác trọn bộ!');}else{showFb('bad','Chưa khớp hết đáp án đúng (các ô viền xanh là đáp án đúng).');}
      }},'Kiểm tra đáp án');
      app.appendChild(sub);
    }else if(q.type==='TEXT'){
      app.appendChild(el('label',{class:'inp-label',for:'ans-input'},'Câu trả lời của bạn:'));
      const inp=el('input',{id:'ans-input',class:'inp',type:'text',placeholder:'Nhập câu trả lời của bạn...','aria-label':'Câu trả lời của bạn'});
      const warn=el('div',{class:'fb warn',role:'alert'});
      warn.hidden=true;
      const sub=el('button',{class:'btn',type:'button'},'Kiểm tra');
      const submitText=()=>{
        if(locked)return;
        if(!inp.value.trim()){
          warn.textContent='Vui lòng nhập câu trả lời trước khi kiểm tra.';
          warn.hidden=false;
          inp.focus();
          return;
        }
        warn.hidden=true;
        locked=true; gradedTotal++;
        inp.disabled=true; sub.disabled=true;
        const ok=q.answers.some(a=>norm(inp.value,a.case_sensitive)===norm(a.answer,a.case_sensitive));
        const list=q.answers.map(a=>a.answer).join(' | ');
        if(ok){score++;showFb('good','Chính xác!');}else{showFb('bad','Chưa đúng. Đáp án chấp nhận: '+list);}
      };
      inp.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();submitText();}});
      sub.addEventListener('click',submitText);
      app.appendChild(inp);
      app.appendChild(warn);
      app.appendChild(sub);
    }else if(q.type==='ORDER'){
      const listWrap=el('div');
      const renderOrderRows=(focusTarget)=>{
        listWrap.textContent='';
        const rowBtns=[];
        orderArr.forEach((item,pos)=>{
          const row=el('div',{class:'ord'});
          const txt=el('span',{class:'ord-text'});
          txt.appendChild(document.createTextNode((pos+1)+'. '));
          appendRich(txt,item.rich,item.answer);
          row.appendChild(txt);
          const ctl=el('span',{style:'display:flex;gap:6px'});
          const up=el('button',{type:'button','aria-label':'Đưa mục '+(pos+1)+' lên'},'↑');
          const dn=el('button',{type:'button','aria-label':'Đưa mục '+(pos+1)+' xuống'},'↓');
          if(locked||pos===0)up.disabled=true;
          if(locked||pos===orderArr.length-1)dn.disabled=true;
          up.addEventListener('click',()=>{
            if(locked||pos===0)return;
            [orderArr[pos-1],orderArr[pos]]=[orderArr[pos],orderArr[pos-1]];
            renderOrderRows({pos:pos-1,dir:'up'});
          });
          dn.addEventListener('click',()=>{
            if(locked||pos===orderArr.length-1)return;
            [orderArr[pos+1],orderArr[pos]]=[orderArr[pos],orderArr[pos+1]];
            renderOrderRows({pos:pos+1,dir:'dn'});
          });
          ctl.appendChild(up);ctl.appendChild(dn);row.appendChild(ctl);listWrap.appendChild(row);
          rowBtns.push({up,dn});
        });
        if(focusTarget && rowBtns[focusTarget.pos]){
          const pair=rowBtns[focusTarget.pos];
          const primary=focusTarget.dir==='up'?pair.up:pair.dn;
          const fallback=focusTarget.dir==='up'?pair.dn:pair.up;
          if(!primary.disabled)primary.focus();
          else if(!fallback.disabled)fallback.focus();
        }
      };
      renderOrderRows(null);
      app.appendChild(listWrap);
      const sub=el('button',{class:'btn',type:'button',onclick:()=>{
        if(locked)return; locked=true; gradedTotal++;
        sub.disabled=true;
        renderOrderRows(null);
        const ok=orderArr.every((it,pos)=>it.orig===pos);
        if(ok){score++;showFb('good','Thứ tự hoàn toàn chính xác!');}
        else{
          showFb('bad','Chưa đúng. Thứ tự đúng: ',(box)=>{
            q.answers.forEach((a,i)=>{
              if(i>0)box.appendChild(document.createTextNode(' → '));
              box.appendChild(document.createTextNode((i+1)+'. '));
              appendRich(box,a.rich,a.answer);
            });
          });
        }
      }},'Kiểm tra thứ tự');
      app.appendChild(sub);
    }
    app.appendChild(fbBox);
  }
  function prep(){
    locked=false; selectedSet=new Set();
    const q=DECK.questions[idx];
    if(q && q.type==='ORDER'){orderArr=shuffleNonIdentity(q.answers.map((a,i)=>({answer:a.answer,rich:a.rich,orig:i})));}
  }
  render();
})();
</script>
</body>
</html>`;
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
