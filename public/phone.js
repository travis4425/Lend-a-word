import { clearCall, drawCall } from './view.js';

const $ = (id) => document.getElementById(id);
let current;
let watching;
let shown;

async function device(key) {
  const res = await fetch('call-token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(key === undefined ? {} : { key }),
  });
  if (res.status === 404) throw new Error('Calls from the browser are not set up on this server.');
  if (res.status === 403) throw new Error('That staff key is not right.');
  if (!res.ok) throw new Error('The server did not answer. Please try again.');
  return new Twilio.Device((await res.json()).token);
}

function follow(call, status, onEnd) {
  current = call;
  call.on('accept', () => (status.textContent = 'Connected.'));
  call.on('error', (error) => (status.textContent = `The call failed: ${error.message}`));
  const over = () => {
    if (current !== call) return;
    current = undefined;
    onEnd();
  };
  ['disconnect', 'cancel', 'reject', 'error'].forEach((name) => call.on(name, over));
}

$('call').addEventListener('click', async () => {
  if (current) return current.disconnect();
  $('call').disabled = true;
  $('line').textContent = 'Connecting...';
  try {
    const phone = await device();
    follow(await phone.connect(), $('line'), () => {
      $('call').textContent = 'Call now';
      $('keys').hidden = true;
      if ($('line').textContent === 'Connected.') $('line').textContent = 'The call has ended.';
      if ($('line').textContent === 'Connecting...') $('line').textContent = 'The line is busy. Please try again later.';
      phone.destroy();
    });
    $('call').textContent = 'Hang up';
    $('keys').hidden = false;
  } catch (error) {
    $('line').textContent = error.message;
  } finally {
    $('call').disabled = false;
  }
});
$('yes').addEventListener('click', () => current?.sendDigits('1'));
$('no').addEventListener('click', () => current?.sendDigits('2'));

async function answerAsTaxi(key) {
  const status = $('staff-status');
  const phone = await device(key);
  phone.on('registered', () => (status.textContent = 'Ready. Calls to the taxi company ring here.'));
  phone.on('error', (error) => (status.textContent = `Not ready: ${error.message}`));
  phone.on('incoming', (call) => {
    follow(call, status, () => (status.textContent = 'The call has ended. Ready for the next one.'));
    call.accept();
  });
  await phone.register();
}

function watch(key) {
  watching?.close();
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`);
  watching = socket;
  let accepted = false;
  socket.addEventListener('open', () => socket.send(key));
  socket.addEventListener('message', (event) => {
    const state = JSON.parse(event.data);
    if (state.type === 'watching') {
      accepted = true;
      $('watch').hidden = false;
      $('staff-status').textContent = 'Watching. The next call shows below.';
      return;
    }
    if (state.session !== shown) clearCall();
    shown = state.session;
    drawCall(state);
  });
  socket.addEventListener('close', () => {
    if (socket === watching) $('staff-status').textContent = accepted ? 'Connection lost. Press the button again.' : 'Could not watch. Check the staff key.';
  });
}

$('staff').addEventListener('submit', async (event) => {
  event.preventDefault();
  const key = $('key').value.trim();
  if (event.submitter?.value !== 'taxi') return watch(key);
  try {
    await answerAsTaxi(key);
  } catch (error) {
    $('staff-status').textContent = error.message;
  }
});
