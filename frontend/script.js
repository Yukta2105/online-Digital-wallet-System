// Frontend script for AETERNO Wallet (local) — polished & functional
const API = "http://localhost:4000/api";
let token = "";

// UI helpers
function show(id){
  document.querySelectorAll('.panel').forEach(p=>p.classList.add('hide'));
  const el = document.getElementById(id);
  if(el) el.classList.remove('hide');
  window.scrollTo({top:0,behavior:'smooth'});
}
function toast(msg,timeout=2200){
  const t=document.getElementById('toast');
  t.innerText=msg; t.classList.remove('hide');
  setTimeout(()=>t.classList.add('hide'), timeout);
}
function setBalanceText(val){
  const el=document.getElementById('balance');
  const db=document.getElementById('dashboardBalance');
  const v = (val===undefined||val===null) ? '—' : `₹ ${Number(val).toFixed(2)}`;
  if(el) el.innerText=v;
  if(db) db.innerText=v;
}

// init: wire top buttons
window.addEventListener('load', ()=>{
  document.getElementById('btnOpenRegister').addEventListener('click', ()=>{ show('register'); });
  document.getElementById('btnOpenLogin').addEventListener('click', ()=>{ show('login'); });
  // restore token if available
  const saved = localStorage.getItem('token');
  if(saved){ token = saved; afterLoginUI(); getBalance(); loadLinked(); loadTxs(); }
  else show('home');
});

// ---------------- AUTH ----------------
async function registerUser(){
  const body = { name: regName.value, email: regEmail.value, mobile: regMobile.value, password: "abc@123" };
  try{
    const res = await fetch(`${API}/auth/register`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const data = await res.json();
    regMsg.innerText = data.message || data.error || "Registered!";
    if(data.message){ toast("Account created — Use email + abc@123 to login"); show('login'); }
  }catch(e){ regMsg.innerText = "Network error"; }
}

async function loginUser(){
  const body = { email: logEmail.value, password: logPassword.value };
  try{
    const res = await fetch(`${API}/auth/login`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const data = await res.json();
    if(data.token){
      token = data.token; localStorage.setItem('token', token);
      logMsg.innerText = "Login successful";
      afterLoginUI();
      await getBalance(); loadLinked(); loadTxs();
      show('dashboard');
      toast("Welcome back!");
    } else logMsg.innerText = data.error || "Login failed";
  }catch(e){ logMsg.innerText = "Network error"; }
}

function afterLoginUI(){
  document.getElementById('guest-actions').classList.add('hide');
  document.getElementById('user-actions').classList.remove('hide');
  // show name if token contains it (optionally decode)
  document.getElementById('topUserName').innerText = "You";
}

// logout
function logout(){
  token=""; localStorage.removeItem('token');
  document.getElementById('guest-actions').classList.remove('hide');
  document.getElementById('user-actions').classList.add('hide');
  toast("Logged out");
  show('home');
}

// ---------------- USER ----------------
async function updateProfile(){
  const body={ name: upName.value, mobile: upMobile.value };
  const res = await fetch(`${API}/user/profile`, { method:'PUT', headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body:JSON.stringify(body)});
  const data = await res.json();
  upMsg.innerText = data.message || data.error;
  if(data.message) toast("Profile updated");
  loadLinked();
}

// add account
async function addAccount(){
  const body={ type: accType.value, number: accNumber.value, ifsc: accIFSC.value, expiry: accExpiry.value };
  const res = await fetch(`${API}/user/accounts`, { method:'POST', headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body:JSON.stringify(body)});
  const data = await res.json();
  accMsg.innerText = data.message || data.error;
  if(data.message){ toast("Linked"); loadLinked(); }
}

// ---------------- WALLET ----------------
async function addFunds(){
  const amount = fundAmount.value;
  if(!amount || isNaN(Number(amount))){ fundMsg.innerText="Enter valid amount"; return; }
  const res = await fetch(`${API}/wallet/add`, { method:'POST', headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body:JSON.stringify({ amount })});
  const data = await res.json();
  fundMsg.innerText = data.newBalance ? `Added ₹${amount}. New balance ₹${data.newBalance}` : data.error;
  if(data.newBalance){ setBalanceText(data.newBalance); toast("Funds added"); loadTxs(); }
}

// make payment (final behavior: succeed even if recipient not registered)
async function makePayment(){
  const toMobile = (document.getElementById('payMobile') || {}).value;
  const amount = (document.getElementById('payAmount') || {}).value;
  if(!toMobile || !amount){ payMsg.innerText = "Enter mobile & amount"; return; }
  const res = await fetch(`${API}/wallet/pay`, { method:'POST', headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body:JSON.stringify({ toMobile, amount })});
  const data = await res.json();
  if(data.newBalance !== undefined){
    payMsg.innerText = `${data.message} New Balance ₹${data.newBalance}`;
    setBalanceText(data.newBalance); toast("Payment successful");
    // clear quick inputs
    if(document.getElementById('quickMobile')) document.getElementById('quickMobile').value='';
    if(document.getElementById('quickAmount')) document.getElementById('quickAmount').value='';
    loadTxs();
  } else {
    payMsg.innerText = data.error || "Payment failed";
    toast("Payment failed");
  }
}

// quick pay from dashboard
async function quickPay(){
  const m = document.getElementById('quickMobile').value;
  const a = document.getElementById('quickAmount').value;
  document.getElementById('quickMsg').innerText = '';
  if(!m || !a){ document.getElementById('quickMsg').innerText="Enter mobile & amount"; return; }
  document.getElementById('payMobile').value = m; document.getElementById('payAmount').value = a;
  await makePayment();
}

// get balance
async function getBalance(){
  if(!token) return;
  try{
    const res = await fetch(`${API}/wallet/balance`, { headers:{ Authorization:'Bearer '+token }});
    const data = await res.json();
    if(data.balance!==undefined){ setBalanceText(data.balance); }
  }catch(e){ console.error(e); }
}

// linked accounts (simple viewer)
async function loadLinked(){
  if(!token) return;
  try{
    const res = await fetch(`${API}/user/accounts`, { headers:{ Authorization:'Bearer '+token }});
    // backend may not have this route; if missing, skip gracefully
    if(res.status===404) return;
    const data = await res.json();
    const el = document.getElementById('linkedList');
    if(Array.isArray(data)) el.innerHTML = data.map(a=>`<div class="small">${a.type.toUpperCase()} • ${a.number}</div>`).join(''); 
  }catch(e){}
}

// ---------------- TRANSACTIONS ----------------
async function loadTxs(){
  if(!token) return;
  try{
    const res = await fetch(`${API}/transactions/recent`, { headers:{ Authorization:'Bearer '+token }});
    // if backend route not present, show DB transactions from server admin route fallback
    if(res.status===200){
      const data = await res.json();
      const el = document.getElementById('txList');
      if(Array.isArray(data)) el.innerHTML = data.map(t=>`<div class="row"><div>${t.note||t.type}</div><div>₹${t.amount}</div></div>`).join('');
    }
  }catch(e){}
}

// ---------------- ADMIN ----------------
async function viewUsers(){
  if(!token) { toast("Login as admin"); return; }
  const res = await fetch(`${API}/admin/users`, { headers:{ Authorization:'Bearer '+token }});
  const data = await res.json();
  if(Array.isArray(data)){
    userList.innerHTML = data.map(u=>`<div class="row"><div><strong>${u.name}</strong><div class="small">${u.email} • ${u.mobile}</div></div><div>₹${u.wallet}</div></div>`).join('');
    toast("Users loaded");
  } else userList.innerText = data.error || "Failed";
}

async function generateReport(){
  const body={ fromDate:null, toDate:null };
  const res = await fetch(`${API}/admin/transactions/report`, { method:'POST', headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body:JSON.stringify(body)});
  const data = await res.json();
  if(data.count!==undefined){
    report.innerText = `Transactions: ${data.count} • Total: ₹${data.total}`;
    toast("Report ready");
  } else report.innerText = data.error || "Failed";
}

// ---------------- extra utilities ----------------
function goHome(){ show('home'); }
