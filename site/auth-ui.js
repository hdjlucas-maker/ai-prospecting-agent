const form=document.getElementById("authForm"), fields=document.getElementById("registerFields"), message=document.getElementById("message"), submit=document.getElementById("submit");
const nameField=document.getElementById("name"), company=document.getElementById("company"), email=document.getElementById("email"), password=document.getElementById("password");
let mode="login";
function setMode(next){mode=next;fields.hidden=mode!=="register";nameField.required=company.required=mode==="register";password.autocomplete=mode==="register"?"new-password":"current-password";submit.textContent=mode==="register"?"Cadastrar":"Entrar";message.textContent="";}
document.getElementById("showLogin").onclick=()=>setMode("login");
document.getElementById("showRegister").onclick=()=>setMode("register");
async function call(path,body){const r=await fetch("/api/auth/"+path,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw new Error(data.error||"Falha na solicitação.");return data;}
function signed(user){form.hidden=true;document.getElementById("controls").hidden=true;document.getElementById("signedIn").hidden=false;document.getElementById("welcome").textContent="Conta conectada: "+user.email;message.textContent="";}
form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;message.textContent="Processando...";try{const data=await call(mode,{email:email.value.trim(),password:password.value,...(mode==="register"?{name:nameField.value.trim(),company:company.value.trim()}: {})});password.value="";signed(data.user);}catch(err){message.textContent=err.message;}finally{submit.disabled=false;}};
document.getElementById("logout").onclick=async()=>{try{await call("logout",{});location.reload();}catch(err){message.textContent=err.message;}};
call("me").then(data=>signed(data.user)).catch(()=>{});
