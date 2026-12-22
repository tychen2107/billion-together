'use strict';

function reportSections(snapshot) {
  const paymentRows = loan => ordered(loan.entries).flatMap(payment => [
    {date:payment.date,label:payment.extra?'額外還本':'繳款',amount:money(payment.amount),
      note:[hasPrincipal(payment)?'本金 '+money(principalNet(payment))+' ／ 利息 '+money(interestNet(payment)):'',
        loanRefunds(payment).length?'扣除已收退款後 '+money(paymentNet(payment)):'',payment.note].filter(Boolean).join('　')},
    ...ordered(loanRefunds(payment)).map(refund=>({date:refund.date,
      label:(refund.status==='received'?'已收退款':'待退款')+'・'+refundKinds.find(([key])=>key===refund.kind)[1],
      amount:money(refund.amount),note:refund.note}))
  ]);
  return [
    {title:'存錢專案',groups:snapshot.goals.map(goal=>{
      const available=goal.start+sum(goal.entries);
      const prepared=available-sum(goal.entries.filter(row=>row.home));
      return {title:goal.name+(closedGoal(goal)?'（已結案）':''),note:goal.note,
        summary:[closedGoal(goal)?'結案日期 '+rocDate(goal.closedOn):'','起始已存 '+money(goal.start),'手上可用 '+money(available),
          goal.target===null?(virtualGoal(goal)?'目前可用 ':'累積已存 ')+money(prepared):'目標 '+money(goal.target)+' ／ 距離目標剩下 '+money(Math.max(0,goal.target-prepared)),
          goal.deadline?'目標日期 '+rocDate(goal.deadline):''].filter(Boolean),
        rows:ordered(goal.entries).map(row=>({date:row.date,label:row.incomeSource?'連動存入':row.amount>0?'存入':row.home?'付購屋款':'取出',amount:money(row.amount),note:row.note}))};
    })},
    {title:'貸款',groups:snapshot.loans.map(loan=>({title:loan.name,note:loan.note,
      summary:[loan.kind+(loan.bank?'・'+loan.bank:''),'原貸款 '+money(loan.original),loan.repayment?'還款方式 '+repaymentLabel(loan):'',graceLabel(loan),
        '每月 '+loan.day+' 日 ／ 預計 '+money(loan.payment),loan.years?'年限 '+loan.years+' 年':'',
        loan.balanceDate?'剩餘本金 '+money(loan.balance)+'（'+rocDate(loan.balanceDate)+'）':'',
        loan.extraGoal?'額外還本目標 '+money(loan.extraGoal):''].filter(Boolean),
      rows:[...paymentRows(loan),...ordered(loan.rates).map(rate=>({date:rate.date,label:'年利率生效',amount:rate.rate+'%'}))]}))},
    {title:'購屋帳本',groups:snapshot.homes.map(home=>{
      const payments=snapshot.loans.filter(loan=>loan.home===home.id).flatMap(loan=>
        loan.entries.map(row=>({...row,label:loan.name+'・已繳實付',amount:paymentNet(row)})));
      const actual=sum(home.entries.filter(row=>row.status==='paid'))-sum(home.entries.filter(row=>row.status==='refund'))+sum(payments);
      return {title:home.name,note:home.note,summary:['實際已付 '+money(actual),
        '待付款 '+money(sum(home.entries.filter(row=>row.status==='pending')))],
        rows:[...ordered(home.entries.filter(row=>!row.parent)).flatMap(row=>[
          {...row,label:row.label+'・'+({paid:'已付',pending:'待付',cancelled:'已取消'}[row.status]),amount:money(row.amount)},
          ...ordered(home.entries.filter(child=>child.parent===row.id)).map(refund=>({...refund,
            label:row.label+'・'+(refund.status==='refund'?'已收退款':'待退款'),amount:money(refund.amount)}))
        ]),...ordered(payments).map(row=>({...row,amount:money(row.amount)}))]};
    })}
  ];
}

async function drawReport(sections, today) {
  const width=595, height=842, margin=42, right=width-margin, bottom=782;
  const canvas=document.createElement('canvas');
  canvas.width=width*3;canvas.height=height*3;
  const ctx=canvas.getContext('2d',{alpha:false});
  if (!ctx) throw new Error('此裝置無法產生 PDF');
  ctx.scale(3,3);
  const pages=[];
  let page=0,y;
  const font=(size,bold=false)=>{ctx.font=(bold?'700 ':'')+size+'px "Noto Sans TC", "Noto Sans CJK TC", sans-serif';};
  function text(value,x,at,{size=11,bold=false,color='#383337',align='left'}={}) {
    font(size,bold);ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(String(value),x,at);
  }
  function box(x,at,w,h,color) {ctx.fillStyle=color;ctx.fillRect(x,at,w,h);}
  function wrap(value,max,size=11,bold=false) {
    font(size,bold);
    return String(value??'').split(/\r?\n/).flatMap(paragraph=>{
      const lines=[''];
      for (const ch of paragraph){
        const last=lines.length-1;
        if(lines[last] && ctx.measureText(lines[last]+ch).width>max) lines.push(ch);
        else lines[last]+=ch;
      }
      return lines;
    });
  }
  function startPage(){
    page+=1;y=104;
    box(0,0,width,height,'#fff');
    box(margin,33,right-margin,51,'#f2e8f7');
    box(margin,33,6,51,'#d9b8d8');
    text('億起有錢',margin+16,58,{size:20,bold:true,color:'#563b37'});
    text('帳本備份',margin+127,58,{size:12,color:'#705965'});
    text('匯出日期 民國 '+rocDate(today),right-12,71,{size:10,align:'right',color:'#605559'});
    box(margin,797,right-margin,1,'#e6dce8');
    text('億起有錢  ／  新台幣',margin,814,{size:9,color:'#605559'});
    text('第 '+page+' 頁',right,814,{size:9,align:'right',color:'#605559'});
  }
  async function finishPage(){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.93));
    if(!blob) throw new Error('無法建立 PDF 頁面');
    pages.push(new Uint8Array(await blob.arrayBuffer()));
  }
  function tableHeading(){
    box(margin,y,right-margin,23,'#f4eef6');
    text('日期・民國',margin+7,y+15,{bold:true});
    text('項目・狀態',margin+100,y+15,{bold:true});
    text('金額／比率',right-7,y+15,{bold:true,align:'right'});
    y+=23;
  }
  async function space(needed,section='',group='',table=false){
    if(y+needed<=bottom)return;
    await finishPage();startPage();
    if(section){text(section+'（續）',margin,y+13,{bold:true,size:12,color:'#563b37'});y+=23;}
    if(group){
      const line=wrap(group,right-margin-20)[0];
      text(line===group?line:line+'…',margin,y+12,{bold:true});y+=20;
    }
    if(table)tableHeading();
  }
  startPage();
  for (const section of sections){
    await space(72);
    text(section.title,margin,y+17,{size:17,bold:true,color:'#563b37'});
    box(margin,y+25,right-margin,1,'#dcc8e2');y+=37;
    if(!section.groups.length){text('尚無紀錄',margin,y+12,{color:'#605559'});y+=34;}
    for (const group of section.groups){
      await space(78,section.title);
      const title=wrap(group.title,right-margin,14,true);
      for(const line of title){await space(19,section.title);text(line,margin,y+13,{size:14,bold:true});y+=19;}
      for(const value of [...group.summary,...(group.note?['備註 '+group.note]:[])]){
        for(const line of wrap(value,right-margin,10)){
          await space(15,section.title,group.title);
          text(line,margin,y+11,{size:10,color:'#605559'});y+=15;
        }
      }
      y+=6;
      if(!group.rows.length){await space(20,section.title,group.title);text('尚無明細',margin,y+12,{color:'#605559'});y+=26;continue;}
      await space(49,section.title,group.title);
      tableHeading();
      for(const row of group.rows){
        const label=wrap(row.label,250);
        const notes=row.note?wrap(row.note,right-margin-16,10):[];
        await space(Math.min(36+notes.length*14+label.length*15,130),section.title,group.title,true);
        text(rocDate(row.date),margin+7,y+15,{size:10,color:'#605559'});
        text(row.amount,right-7,y+15,{bold:true,align:'right'});
        for(const line of label){
          await space(16,section.title,group.title,true);
          text(line,margin+100,y+15);y+=16;
        }
        for(const line of notes){
          await space(14,section.title,group.title,true);
          text(line,margin+7,y+11,{size:10,color:'#605559'});y+=14;
        }
        box(margin,y+4,right-margin,0.5,'#e8dfe9');y+=10;
      }
      y+=17;
    }
  }
  await finishPage();
  return makeReportPdf(pages,canvas.width,canvas.height);
}

function makeReportPdf(images,pixelsWide,pixelsHigh){
  const encoder=new TextEncoder();
  const chunks=[];
  const offsets=[0];
  let length=0;
  function add(value){
    const bytes=typeof value==='string'?encoder.encode(value):value;
    chunks.push(bytes);length+=bytes.length;
  }
  function object(number,...parts){
    offsets[number]=length;
    add(number+' 0 obj\n');
    for(const part of parts)add(part);
    add('\nendobj\n');
  }
  add('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+images.length+' /Kids ['+images.map((_,index)=>(3+index*3)+' 0 R').join(' ')+'] >>');
  images.forEach((image,index)=>{
    const n=3+index*3;
    object(n,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Sheet '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R >>');
    object(n+1,'<< /Type /XObject /Subtype /Image /Width '+pixelsWide+' /Height '+pixelsHigh+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+image.length+' >>\nstream\n',image,'\nendstream');
    const content='q\n595.28 0 0 841.89 0 0 cm\n/Sheet Do\nQ\n';
    object(n+2,'<< /Length '+content.length+' >>\nstream\n'+content+'endstream');
  });
  const xref=length;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1))add(String(offset).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}

const pdfButton=document.querySelector('#export-pdf');
pdfButton.onclick=async()=>{
  if(locked){alert('目前無法讀取帳本，請先確認可還原的資料備份。');return;}
  if(pdfButton.disabled)return;
  pdfButton.disabled=true;
  pdfButton.textContent='製作 PDF…';
  try {
    const today=date();
    const blob=await drawReport(reportSections(data),today);
    const url=URL.createObjectURL(blob);
    const anchor=document.createElement('a');
    anchor.href=url;anchor.download='億起有錢-帳本備份-'+rocDate(today).replaceAll('/','-')+'.pdf';
    document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  } catch(error) {
    alert(error.message || '無法匯出 PDF');
  } finally {
    pdfButton.disabled=false;
    pdfButton.textContent='匯出 PDF';
  }
};
