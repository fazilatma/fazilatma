const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export const digest=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
export function phone(s){s=String(s||'').replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/[\s()-]/g,'');if(s.startsWith('0098'))s='+98'+s.slice(4);if(s.startsWith('09'))s='+98'+s.slice(1);return /^\+989\d{9}$/.test(s)?s:null;}
export async function passwordHash(password,salt){const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256));}
const reply=(v,status=200,cookie)=>Response.json(v,{status,headers:{'Cache-Control':'no-store',...(cookie?{'Set-Cookie':cookie}:{})}});
const cookie=(token,age)=>`__Host-shekarchi=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const tokenOf=r=>(r.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-shekarchi='))?.split('=')[1]||'';
export async function auth(request,env){
 if(!env.ACCOUNTS)return reply({error:'ثبت‌نام هنوز فعال نشده؛ مدیر باید D1 مستقل حساب‌ها را تنظیم کند.',enabled:false},503);
 const db=env.ACCOUNTS,p=new URL(request.url).pathname,now=Math.floor(Date.now()/1000);
 if(p==='/api/auth/me'&&request.method==='GET'){
 const t=tokenOf(request);const user=t?await db.prepare('SELECT u.id,u.first_name,u.last_name,u.email,u.mobile FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?').bind(await digest(t),now).first():null;
 return reply({user,contacts_verified:false});
 }
 if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin not allowed'},403);
 if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return reply({error:'JSON required'},415);
 if(p==='/api/auth/logout'){await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await digest(tokenOf(request))).run();return reply({ok:true},200,cookie('',0));}
 if(!['/api/auth/login','/api/auth/register'].includes(p))return reply({error:'Not found'},404);
 const reader=request.body?.getReader();if(!reader)return reply({error:'Body required'},400);let bytes=0,parts=[];while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>8192){await reader.cancel();return reply({error:'Payload too large'},413);}parts.push(value);}const buf=new Uint8Array(bytes);let at=0;for(const a of parts){buf.set(a,at);at+=a.length;}
 // Persistent, atomic per-IP throttle, including unsuccessful attempts.
 const bucket=Math.floor(now/900),key=await digest((request.headers.get('CF-Connecting-IP')||'local')+':'+bucket);
 const rate=await db.prepare('INSERT INTO auth_limits (key,count,expires) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(key,now+1800).first();
 if(rate.count>15)return reply({error:'تلاش بیش از حد؛ ۱۵ دقیقه دیگر امتحان کنید.'},429);
 await db.batch([db.prepare('DELETE FROM auth_limits WHERE expires<?').bind(now),db.prepare('DELETE FROM sessions WHERE expires<?').bind(now)]);
 let b;try{b=JSON.parse(new TextDecoder().decode(buf));}catch{return reply({error:'JSON نامعتبر'},400);}
 if(typeof b.password!=='string'||b.password.length<12||b.password.length>128)return reply({error:'رمز باید ۱۲ تا ۱۲۸ کاراکتر باشد.'},400);
 let user;
 if(p.endsWith('/register')){
 const email=String(b.email||'').trim().toLowerCase(),mobile=phone(b.mobile);
 const first=String(b.first_name||'').trim(),last=String(b.last_name||'').trim();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!mobile||![first,last].every(s=>s.length>=1&&s.length<=60&&!/[<>\x00-\x1f]/.test(s)))return reply({error:'نام، نام خانوادگی، ایمیل و موبایل ایران را صحیح وارد کنید.'},400);
 const salt=random(),hash=await passwordHash(b.password,salt),id=crypto.randomUUID();
 try{await db.prepare('INSERT INTO users (id,first_name,last_name,email,mobile,salt,password_hash,created) VALUES (?,?,?,?,?,?,?,?)').bind(id,first,last,email,mobile,salt,hash,now).run();}catch(e){if(String(e).includes('UNIQUE'))return reply({error:'ثبت‌نام با این مشخصات ممکن نیست؛ از ورود استفاده کنید.'},409);throw e;}
 user={id};
 }else{
 const identifier=String(b.identifier||'').trim();
 user=await db.prepare('SELECT id,salt,password_hash FROM users WHERE email=? OR mobile=?').bind(identifier.toLowerCase(),phone(identifier)||'').first();
 const hash=await passwordHash(b.password,user?.salt||'missing-account-dummy-salt');
 let diff=0;const expected=user?.password_hash||'0'.repeat(64);for(let i=0;i<64;i++)diff|=hash.charCodeAt(i)^expected.charCodeAt(i);
 if(!user||diff)return reply({error:'شناسه یا رمز اشتباه است.'},401);
 }
 const token=random();await db.prepare('INSERT INTO sessions (token_hash,user_id,expires) VALUES (?,?,?)').bind(await digest(token),user.id,now+86400).run();
 return reply({ok:true,contacts_verified:false},200,cookie(token,86400));
}
