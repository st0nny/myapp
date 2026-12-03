import admin from "firebase-admin";
admin.initializeApp({credential:admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))});
const db=admin.firestore();
function nowIn(tz){
 const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:tz,hourCycle:"h23",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 return {date:`${p.year}-${p.month}-${p.day}`,min:Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute)/60000,mod:+p.hour*60+ +p.minute};
}
const lab=m=>m===0?"시간이에요":(m%60===0?`${m/60}시간 전`:`${m}분 전`);
const users=await db.collection("users").listDocuments();
for(const u of users){
 const col=u.collection("items");
 const tokens=(await u.collection("devices").get()).docs.map(d=>d.id);
 if(!tokens.length)continue;
 const send=async(title,body)=>{
  const r=await admin.messaging().sendEachForMulticast({tokens,data:{title,body},webpush:{headers:{Urgency:"high",TTL:"3600"}}});
  const bad=[];
  r.responses.forEach((x,i)=>{const c=x.error?.code||"";if(/not-registered|invalid-argument|invalid-registration/.test(c))bad.push(tokens[i]);});
  for(const t of bad)await u.collection("devices").doc(t).delete();
 };
 const todos=(await col.where("kind","==","todo").get()).docs;
 // 1) 할 일 알림 (n분/n시간 전, 최대 3개)
 for(const d of todos){
  const x=d.data();
  if(x.done||x.status==="done"||!x.due||!x.time)continue;
  const alerts=x.alerts===undefined?[0]:x.alerts;
  const sent=x.sent||(x.notified?[0]:[]);
  const n=nowIn(x.tz||"Asia/Seoul");
  const [y,mo,da]=x.due.split("-").map(Number),[h,mi]=x.time.split(":").map(Number);
  const dueMin=Date.UTC(y,mo-1,da,h,mi)/60000;
  let changed=false;
  for(const m of alerts){
   if(sent.includes(m))continue;
   const diff=n.min-(dueMin-m);
   if(diff>=0&&diff<=180){await send("⏰ "+x.text,`${lab(m)} · ${x.time}`);sent.push(m);changed=true;console.log("alert:",x.text,m);}
  }
  if(changed)await d.ref.update({sent});
 }
 // 2) 일일 알림 (오늘 할 일 요약)
 const sd=await col.doc("settings").get();
 if(sd.exists){
  const s=sd.data(),ds=s.dailySent||{},n=nowIn(s.tz||"Asia/Seoul");
  let ch=false;
  for(const t of (s.daily||[])){
   const [h,mi]=t.split(":").map(Number),tm=h*60+mi;
   if(n.mod>=tm&&n.mod-tm<=180&&ds[t]!==n.date){
    const today=todos.map(d=>d.data()).filter(x=>x.due===n.date&&!(x.done||x.status==="done")).sort((a,b)=>(a.time||"99").localeCompare(b.time||"99"));
    const body=today.length?today.slice(0,5).map(x=>(x.time?x.time+" ":"")+x.text).join(" · ")+(today.length>5?` 외 ${today.length-5}개`:""):"오늘 할 일이 없어요 🎉";
    await send(`📋 오늘 할 일 ${today.length}개`,body);ds[t]=n.date;ch=true;console.log("daily:",t);
   }
  }
  if(ch)await sd.ref.update({dailySent:ds});
 }
}
