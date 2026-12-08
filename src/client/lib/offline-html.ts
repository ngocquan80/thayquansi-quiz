// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Exports a 100% self-contained single .html self-practice file (0 server, 0 external CDN, XSS-safe DOM textContent).

import { parseDataImageUrl } from '../../shared/cqa';
import type { QuizDeck } from '../../shared/types';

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

export function buildStandalonePracticeHtml(deck: QuizDeck): string {
  const safeData = {
    title: deck.title,
    description: deck.description,
    questions: deck.questions.map((q) => ({
      type: q.type,
      question: q.question,
      time: q.time,
      answers: q.answers,
      image: typeof q.image === 'string' && parseDataImageUrl(q.image) ? q.image.trim() : null,
      explanation: q.explanation ?? '',
    })),
  };

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(deck.title)} — Tự luyện ngoại tuyến</title>
<style>
  :root{--bg:#FAF8F4;--card:#FFFFFF;--ink:#1E3A5F;--text:#1F2933;--muted:#4F5D6B;--line:#DDD6C8}
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.55}
  .wrap{max-width:780px;margin:0 auto;padding:20px 16px 48px}
  .banner{background:var(--ink);color:#fff;padding:10px 14px;border-radius:10px;font-size:14px;margin-bottom:16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px;box-shadow:0 2px 10px rgba(0,0,0,.04)}
  h1{font-size:clamp(22px,4vw,30px);color:var(--ink);margin:0 0 8px}
  .meta{color:var(--muted);font-size:14px;margin-bottom:14px}
  .qimg{max-width:100%;max-height:300px;border-radius:10px;border:1px solid var(--line);display:block;margin:12px auto}
  .grid{display:grid;grid-template-columns:1fr;gap:10px;margin-top:16px}
  @media(min-width:600px){.grid{grid-template-columns:1fr 1fr}}
  .tile{min-height:56px;border:2px solid transparent;border-radius:12px;color:#fff;font-size:16px;font-weight:600;padding:12px 14px;text-align:left;cursor:pointer;display:flex;gap:10px;align-items:center}
  .tile:focus-visible{outline:3px solid #1E3A5F;outline-offset:2px}
  .t0{background:#B8292F}.t1{background:#155799}.t2{background:#8A5300}.t3{background:#166B43}.t4{background:#5B2E90}.t5{background:#0F6270}
  .tile.dim{opacity:.42}.tile.ok{box-shadow:0 0 0 4px #166B43}.tile.sel{box-shadow:0 0 0 4px #122031}
  .btn{min-height:46px;padding:10px 18px;border-radius:10px;border:1px solid var(--ink);background:var(--ink);color:#fff;font-size:15px;font-weight:600;cursor:pointer;margin-top:14px}
  .btn.sec{background:#fff;color:var(--ink)}
  .inp{width:100%;min-height:48px;font-size:17px;padding:10px 14px;border:2px solid var(--line);border-radius:10px;margin-top:12px}
  .ord{display:flex;align-items:center;justify-content:space-between;gap:8px;background:#F4F1EA;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-top:8px}
  .ord button{min-width:40px;min-height:40px;border-radius:8px;border:1px solid var(--ink);background:#fff;color:var(--ink);font-weight:700;cursor:pointer}
  .fb{margin-top:14px;padding:12px 14px;border-radius:10px;font-weight:600;border:1px solid var(--line);background:#F4F1EA}
  .fb.good{background:#E8F6EE;border-color:#166B43;color:#0F4C2F}
  .fb.bad{background:#FDECEC;border-color:#B8292F;color:#7C1A1F}
  footer{margin-top:24px;font-size:13px;color:var(--muted);text-align:center}
</style>
</head>
<body>
<div class="wrap">
  <div class="banner">Tự luyện ngoại tuyến 0đ · Chạy ngay trên máy, không gửi dữ liệu lên mạng · Nguồn: quiz.thayquansi.id.vn (MPL-2.0)</div>
  <main class="card" id="app"></main>
  <footer>Xuất từ Trò chơi Trắc nghiệm 0đ (thayquansi.id.vn) · Kế thừa chuẩn ClassQuiz (MPL-2.0)</footer>
</div>
<script id="quiz-data" type="application/json">${escapeJsonForScript(safeData)}</script>
<script>
(function(){
  const DECK = JSON.parse(document.getElementById('quiz-data').textContent);
  const SYMS = ['▲','◆','●','■','★','✚'];
  const app = document.getElementById('app');
  let idx = -1, score = 0, gradedTotal = 0, locked = false, selectedSet = new Set(), orderArr = [];

  function el(tag, attrs, text){
    const n = document.createElement(tag);
    if(attrs){for(const [k,v] of Object.entries(attrs)){if(k==='class')n.className=v;else if(k==='onclick')n.addEventListener('click',v);else n.setAttribute(k,String(v));}}
    if(text!==undefined)n.textContent=text;
    return n;
  }
  function norm(s,cs){const c=String(s||'').normalize('NFC').trim().replace(/\\s+/g,' ');return cs?c:c.toLocaleLowerCase('vi-VN');}
  function shuffle(a){const b=a.slice();for(let i=b.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[b[i],b[j]]=[b[j],b[i]];}return b;}

  function render(){
    app.textContent='';
    if(idx<0){
      app.appendChild(el('h1',null,DECK.title));
      if(DECK.description) app.appendChild(el('p',{class:'meta'},DECK.description));
      app.appendChild(el('p',{class:'meta'},'Tổng số câu: '+DECK.questions.length+' câu · Có thể làm lại nhiều lần, không cần kết nối mạng.'));
      app.appendChild(el('button',{class:'btn',onclick:()=>{idx=0;score=0;gradedTotal=0;prep();render();}},'Bắt đầu tự luyện'));
      return;
    }
    if(idx>=DECK.questions.length){
      app.appendChild(el('h1',null,'Hoàn thành bài tự luyện!'));
      app.appendChild(el('p',{style:'font-size:22px;font-weight:700;color:#1E3A5F'},'Kết quả: '+score+' / '+gradedTotal+' câu chấm điểm đúng'));
      app.appendChild(el('button',{class:'btn',onclick:()=>{idx=0;score=0;gradedTotal=0;prep();render();}},'Làm lại từ đầu'));
      return;
    }
    const q=DECK.questions[idx];
    app.appendChild(el('div',{class:'meta'},'Câu '+(idx+1)+' / '+DECK.questions.length+' · Dạng: '+q.type));
    app.appendChild(el('h1',null,q.question));
    if(q.image && /^data:image\\/(?:jpeg|png|webp|gif);base64,/.test(q.image)){
      app.appendChild(el('img',{class:'qimg',src:q.image,alt:'Hình minh họa câu '+(idx+1)}));
    }
    const fbBox = el('div');
    function showFb(kind,msg){
      fbBox.textContent='';
      const box=el('div',{class:'fb '+(kind||'')},msg);
      if(q.explanation){box.appendChild(el('div',{style:'font-weight:400;margin-top:6px'},'Giải thích: '+q.explanation));}
      fbBox.appendChild(box);
      fbBox.appendChild(el('button',{class:'btn',onclick:()=>{idx++;prep();render();}},idx+1<DECK.questions.length?'Câu tiếp theo →':'Xem kết quả'));
    }

    if(q.type==='ABCD' || q.type==='VOTING'){
      const g=el('div',{class:'grid'});
      q.answers.forEach((a,i)=>{
        const b=el('button',{class:'tile t'+(i%6),type:'button'},SYMS[i%6]+'  '+a.answer);
        b.addEventListener('click',()=>{
          if(locked)return; locked=true;
          Array.from(g.children).forEach((btn,bi)=>{
            if(q.type==='ABCD'){if(q.answers[bi].right)btn.classList.add('ok');else if(bi!==i)btn.classList.add('dim');}
            else if(bi!==i)btn.classList.add('dim');
          });
          if(q.type==='VOTING'){showFb('','Đã ghi nhận lựa chọn của bạn (câu bình chọn không tính điểm).');}
          else{gradedTotal++; if(a.right){score++;showFb('good','Chính xác!');}else{showFb('bad','Chưa đúng. Đáp án đúng đã được tô viền xanh.');}}
        });
        g.appendChild(b);
      });
      app.appendChild(g);
    }else if(q.type==='CHECK'){
      const g=el('div',{class:'grid'});
      q.answers.forEach((a,i)=>{
        const b=el('button',{class:'tile t'+(i%6)+(selectedSet.has(i)?' sel':''),type:'button'},(selectedSet.has(i)?'☑ ':'☐ ')+SYMS[i%6]+'  '+a.answer);
        b.addEventListener('click',()=>{if(locked)return; if(selectedSet.has(i))selectedSet.delete(i);else selectedSet.add(i); render();});
        g.appendChild(b);
      });
      app.appendChild(g);
      const sub=el('button',{class:'btn',type:'button',onclick:()=>{
        if(locked)return; locked=true; gradedTotal++;
        const ok=q.answers.every((a,i)=>Boolean(a.right)===selectedSet.has(i));
        Array.from(g.children).forEach((btn,bi)=>{if(q.answers[bi].right)btn.classList.add('ok');else btn.classList.add('dim');});
        if(ok){score++;showFb('good','Chính xác trọn bộ!');}else{showFb('bad','Chưa khớp hết đáp án đúng (các ô viền xanh là đáp án đúng).');}
      }},'Kiểm tra đáp án');
      app.appendChild(sub);
    }else if(q.type==='TEXT'){
      const inp=el('input',{class:'inp',type:'text',placeholder:'Nhập câu trả lời của bạn...'});
      app.appendChild(inp);
      app.appendChild(el('button',{class:'btn',type:'button',onclick:()=>{
        if(locked)return; locked=true; gradedTotal++;
        const ok=q.answers.some(a=>norm(inp.value,a.case_sensitive)===norm(a.answer,a.case_sensitive));
        const list=q.answers.map(a=>a.answer).join(' | ');
        if(ok){score++;showFb('good','Chính xác!');}else{showFb('bad','Chưa đúng. Đáp án chấp nhận: '+list);}
      }},'Kiểm tra'));
    }else if(q.type==='ORDER'){
      orderArr.forEach((item,pos)=>{
        const row=el('div',{class:'ord'});
        row.appendChild(el('span',null,(pos+1)+'. '+item.answer));
        const ctl=el('span',{style:'display:flex;gap:6px'});
        const up=el('button',{type:'button','aria-label':'Lên',onclick:()=>{if(locked||pos===0)return;[orderArr[pos-1],orderArr[pos]]=[orderArr[pos],orderArr[pos-1]];render();}},'↑');
        const dn=el('button',{type:'button','aria-label':'Xuống',onclick:()=>{if(locked||pos===orderArr.length-1)return;[orderArr[pos+1],orderArr[pos]]=[orderArr[pos],orderArr[pos+1]];render();}},'↓');
        ctl.appendChild(up);ctl.appendChild(dn);row.appendChild(ctl);app.appendChild(row);
      });
      app.appendChild(el('button',{class:'btn',type:'button',onclick:()=>{
        if(locked)return; locked=true; gradedTotal++;
        const ok=orderArr.every((it,pos)=>it.orig===pos);
        const rightText=q.answers.map((a,i)=>(i+1)+'. '+a.answer).join(' → ');
        if(ok){score++;showFb('good','Thứ tự hoàn toàn chính xác!');}else{showFb('bad','Chưa đúng. Thứ tự đúng: '+rightText);}
      }},'Kiểm tra thứ tự'));
    }
    app.appendChild(fbBox);
  }
  function prep(){
    locked=false; selectedSet=new Set();
    const q=DECK.questions[idx];
    if(q && q.type==='ORDER'){orderArr=shuffle(q.answers.map((a,i)=>({answer:a.answer,orig:i})));}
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
