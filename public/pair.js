try {
  const inset=Number(localStorage.getItem('bedside.notch'));
  if([24,40,52,60,72].includes(inset))document.documentElement.style.setProperty('--notch-min',inset+'px');
}catch{}
const form = document.getElementById('pairForm');
const input = document.getElementById('code');
const button = document.getElementById('submit');
const guide = document.getElementById('guide');
const note = document.getElementById('note');
const remember = document.getElementById('remember');
let scanned = /^#\d{8}$/.test(location.hash) ? location.hash.slice(1) : '';
const requestedThread = /^#thread\/[a-zA-Z0-9_-]{1,100}$/.test(location.hash) ? location.hash : '';
if (scanned) history.replaceState(null, '', '/');
let mode;
let busy = false;

async function request(path, body) {
  const options = {cache:'no-store'};
  if (body !== undefined) Object.assign(options, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(path, {...options, signal:controller.signal});
    const data = await res.json();
    if (!res.ok) throw Object.assign(Error(data.error || '连接失败，请重试。'), {status:res.status});
    return data;
  } catch (err) {
    if (err.status) throw err;
    throw Error('暂时连不上电脑，请检查两台设备是否连接同一局域网。');
  } finally {
    clearTimeout(timeout);
  }
}

function showError(text = '') {
  note.hidden = !text;
  note.textContent = text;
}

function ready() {
  busy = false;
  button.hidden = button.disabled = false;
  input.disabled = input.hidden = !mode.pairCode;
  button.textContent = mode.pairCode ? '连接电脑' : '申请连接';
  guide.textContent = mode.pairCode
    ? '扫描电脑上的二维码即可自动连接。手动打开网址时，请输入电脑上显示的配对码。'
    : '在手机上发起申请，然后在电脑的「连接手机」页面允许这台设备连接。';
  remember.hidden = false;
  remember.textContent = (mode.remember ? '此浏览器会记住这台电脑。' : '本次连接仅在当前浏览器会话内有效。')
    + '重新配对后，之前连接的设备将退出。';
}

async function connect() {
  if (busy) return;
  busy = true;
  showError();
  input.disabled = button.disabled = true;
  button.textContent = mode.pairCode ? '正在连接…' : '正在申请…';
  try {
    let data = mode.pairCode
      ? await request('/pair', {code:input.value.trim()})
      : await request('/pair/request', {});
    while (!mode.pairCode && data.waiting) {
      guide.textContent = '申请已发送，请在 2 分钟内到电脑上允许连接。确认后，手机会自动进入对话。';
      button.textContent = '等待电脑确认…';
      await new Promise(resolve => setTimeout(resolve, 2000));
      data = await request('/pair/check', {});
    }
    if (!data.ok) throw Error('未能确认连接，请重试。');
    button.textContent = '连接成功';
    history.replaceState(null,'','/'+requestedThread);
    location.reload();
  } catch (err) {
    ready();
    showError(err.message);
    if (mode.pairCode) input.select();
    else button.textContent = '重新申请';
  }
}

async function loadMode() {
  showError();
  button.disabled = true;
  try {
    mode = await request('/pair/mode');
    ready();
    if (mode.pairCode && scanned) {
      input.value = scanned;
      scanned = '';
      await connect();
    }
  } catch (err) {
    guide.textContent = '未能获取连接方式。';
    showError(err.message);
    button.textContent = '重新连接';
    button.hidden = button.disabled = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (mode) connect();
  else loadMode();
});
loadMode();
