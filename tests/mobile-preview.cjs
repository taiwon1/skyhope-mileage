// Local design review. Replace both Firebase modules with in-memory fixtures.
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const port=Number(process.env.SKYHOPE_PREVIEW_PORT || 8810);
const host=process.argv[2]||"127.0.0.1";
if(host!=="127.0.0.1" && !(require("node:net").isIPv4(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host))) throw Error("Private IPv4 required");
if(host!=="127.0.0.1") setTimeout(()=>process.exit(0),7200000).unref();
const roles=["student","teacher","manager","admin"];
function seed(role) {
  const now=new Date();
  const sunday=new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()));
  sunday.setUTCDate(sunday.getUTCDate()-sunday.getUTCDay());
  const date=days=>new Date(+sunday-days*86400000).toISOString().slice(0,10);
  const uid="demo-"+role;
  sessionStorage.setItem("test-user",JSON.stringify({uid,email:role+"@preview.example"}));
  const names="한서윤 강시우 고지율 곽도현 권서진 김다연 김태오 남수빈 노은재 류예원 문준서 박수아 배재윤 서연수 송지안 신가온 안준희 오하율 윤나경 이가은 이정우 장은우 전하람 정다운 최이준 한예림 홍민서".split(" ");
  const staff={"demo-admin":{name:"박태원",role:"admin"},"demo-teacher":{name:"김하늘",role:"teacher",teacher:"김하늘T"},"demo-manager":{name:"정다은",role:"manager"}};
  const accounts={"demo-student":{name:names[0],status:"approved",qrToken:"a".repeat(32)},pending001:{status:"pending",name:"김태오"},pending002:{status:"pending",name:"남수빈"}};
  const teachers=["김하늘T","박태원T","박선희T","황인혁T"];
  const qrSecrets={},students={},records={},attendanceQueue={},scores={},monthly={};
  let count=0;
  function add(name,days,activity,pts,earlybird=false) {
    const d=date(days);
    if(d.slice(0,4)!==date(0).slice(0,4))return;
    records[++count]={name,date:d,activity,pts,earlybird,createdAt:Date.parse(d)+count,etcName:"",authorUid:"demo-teacher",authorName:"김하늘"};
    scores["all|"+name]=(scores["all|"+name]||0)+pts;
    const key=d.slice(5,7)+"|"+name;
    monthly[key]=(monthly[key]||0)+pts;
  }
  names.forEach((name,i)=>{
    const token=i===0?"a".repeat(32):String(i).padStart(32,"0");
    students[name]={name,grade:1+i%3+"학년",teacher:teachers[i%4],gender:i%2?"남":"여",qrToken:null,qrVersion:name};qrSecrets[name]={token,version:name};
    if (!i) students[name].accountUid="demo-student";
    for(let week=0;week<46;week++){
      if(week===0?i>=22 || i===20:(week*2+i)%7===5) continue;
      const early=week===0 ? i<9 : (week+i)%2===0;
      add(name,week*7,"주일예배 출석",early?150:100,early);
      if(week%3===1)add(name,week*7,"주일예배 찬양팀 섬김",50);
      if(week%4===0)add(name,week*7+2,"금요기도회 참석",50);
    }
    if(i>=22 && i<25){
      const key="activity-"+encodeURIComponent(JSON.stringify([name,date(0),"주일예배 출석",""]));
      attendanceQueue[key]={name,token:null,qrVersion:name,date:date(0),scannedAt:Date.now()-i*60000,localTime:i===22?"10:02:18":"09:5"+(i-20)+":11",cutoff:"10:00",scanId:String(i)};
    }
  });
  const notices={one:{title:"이번 주 주일예배 안내",content:"주일 오전 10시, 고등부실에서 만나요. 입구에서 출석 QR을 보여주세요.",type:"notice",studentVisible:true,createdAt:Date.now()}};
  window.__seed={qrSecrets,students,staff,accounts,records,attendanceQueue,notices,hiddenNewcomers:{},newcomers:{one:{name:"윤서하",guide:"한서윤",grade:"1학년",week1:date(7),week2:date(0),gender:"여",createdAt:Date.now()}},system:{settings:{year:date(0).slice(0,4),revision:1,cutoff:"10:00",ranking:false,summary:false}},boards:{ranking:{scores,year:date(0).slice(0,4)},summary:{scores:monthly,year:date(0).slice(0,4)}}};
}
http.createServer((req,res)=>{
  if(req.headers.host!==host+":"+port) return res.writeHead(403).end();
  let url;
  try {url=new URL(req.url,"http://"+host+":"+port)} catch {return res.writeHead(400).end()}
  const p=url.pathname;
  const send=(body,type)=>{res.writeHead(200,{"Cache-Control":"no-store","Content-Type":type,"Content-Security-Policy":"default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'"});res.end(body);};
  const read=file=>fs.readFileSync(path.join(root,file),"utf8");
  if(p==="/")return send(read("tests/mobile-review.html"),"text/html; charset=utf-8");
  if(p==="/year"){
    const preview='('+seed.toString()+')("admin");window.__seed.attendanceQueue={};window.addEventListener("load",()=>{const timer=setInterval(()=>{if(!document.getElementById("year-open").onclick)return;clearInterval(timer);document.getElementById("year-open").click();document.getElementById("year-preview").open=true;document.getElementById("year-preview").scrollIntoView();},100)});';
    return send(read("index.html").replace("</head>","<script>"+preview+"</script></head>").replace("새 학년도 시작 · 명단 미리보기","가상 명단 · 새로고침 시 초기화"),"text/html; charset=utf-8");
  }
  if(p==="/demo"){
    const role=roles.includes(url.searchParams.get("role"))?url.searchParams.get("role"):"student";
    return send(read("index.html").replace("</head>","<script>("+seed.toString()+")("+JSON.stringify(role)+")</script></head>"),"text/html; charset=utf-8");
  }
  if(p==="/scripts/firebase.js")return send("export const db={};","text/javascript; charset=utf-8");
  if(p==="/auth-mock.js"||p==="/firestore-mock.js"||p==="/functions-mock.js")return send(read("tests"+p),"text/javascript; charset=utf-8");
  if(/^\/scripts\/[a-z-]+\.js$/.test(p)&&fs.existsSync(root+p)){
    const body=read(p).replaceAll("https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js","/firestore-mock.js").replaceAll("https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js","/auth-mock.js").replaceAll("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js","/functions-mock.js");
    return send(body,"text/javascript; charset=utf-8");
  }
  if(/^\/styles\/[a-z-]+\.(css|woff2|svg)$/.test(p)&&fs.existsSync(root+p))
    return send(fs.readFileSync(root+p),{".css":"text/css; charset=utf-8",".woff2":"font/woff2",".svg":"image/svg+xml"}[path.extname(p)]);
  res.writeHead(404).end();
}).listen(port,host,()=>console.log("SkyHope mobile preview · http://"+host+":"+port));
