const form=document.getElementById("authForm"), fields=document.getElementById("registerFields"), message=document.getElementById("message"), submit=document.getElementById("submit");
const nameField=document.getElementById("name"), company=document.getElementById("company"), email=document.getElementById("email"), password=document.getElementById("password");
let mode="login";
function setMode(next){mode=next;fields.hidden=mode!=="register";nameField.required=company.required=mode==="register";password.autocomplete=mode==="register"?"new-password":"current-password";submit.textContent=mode==="register"?"Cadastrar":"Entrar";message.textContent="";}
document.getElementById("showLogin").onclick=()=>setMode("login");
document.getElementById("showRegister").onclick=()=>setMode("register");
async function call(path,body){const r=await fetch("/api/auth/"+path,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw new Error(data.error||"Falha na solicitação.");return data;}
async function signed(user){
  form.hidden=true;document.getElementById("controls").hidden=true;document.getElementById("signedIn").hidden=false;
  document.getElementById("welcome").textContent="Conta conectada: "+user.email;message.textContent="";
  const data=await call("tenants");
  const select=document.getElementById("tenantSelect");
  select.replaceChildren(...data.tenants.map(tenant=>{const option=document.createElement("option");option.value=tenant.id;option.textContent=tenant.name;option.selected=tenant.id===data.activeTenantId;return option;}));
  select.disabled=data.tenants.length<2;
}
form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;message.textContent="Processando...";try{const data=await call(mode,{email:email.value.trim(),password:password.value,...(mode==="register"?{name:nameField.value.trim(),company:company.value.trim()}: {})});password.value="";await signed(data.user);}catch(err){message.textContent=err.message;}finally{submit.disabled=false;}};
document.getElementById("tenantSelect").onchange=async event=>{
  const select=event.currentTarget;select.disabled=true;message.textContent="Alterando organização...";
  try{await call("tenant",{tenantId:select.value});message.textContent="Organização ativa atualizada.";}
  catch(err){message.textContent=err.message;call("me").then(data=>signed(data.user)).catch(()=>{});}
  finally{select.disabled=false;}
};
document.getElementById("logout").onclick=async()=>{try{await call("logout",{});location.reload();}catch(err){message.textContent=err.message;}};
call("me").then(data=>signed(data.user)).catch(()=>{});
