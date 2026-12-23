const $ = (id) => document.getElementById(id);
const NAMES = { destination: 'Going to', date: 'Day', time: 'Time', pickup: 'Pick up', passengers: 'People', wheelchair: 'Wheelchair', returnTrip: 'Taxi back' };
const PHASES = { gathering: 'Checking the details', dialing: 'Calling the company', talking: 'Talking to the company', done: 'Call ended' };
const base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/sim`;
let caller;
let callee;

const send = (socket, message) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));

function drawLog(side, turns) {
  const log = $(`${side}-log`);
  const mine = turns.filter((t) => t.side === side);
  for (const turn of mine.slice(log.children.length)) {
    const item = document.createElement('li');
    const who = document.createElement('b');
    item.className = turn.by;
    who.textContent = turn.by === 'assistant' ? 'Assistant' : side === 'caller' ? 'Caller' : 'Company';
    item.append(who, turn.text);
    log.append(item);
    log.scrollTop = log.scrollHeight;
  }
}

function drawFacts(facts) {
  $('facts').replaceChildren(
    ...facts.map((f) => {
      const item = document.createElement('li');
      const state = document.createElement('span');
      item.className = f.confirmed ? 'ok' : 'wait';
      state.textContent = f.confirmed ? 'Confirmed' : 'Not confirmed: kept private';
      item.append(`${NAMES[f.slot]}: ${f.value}`, state);
      return item;
    }),
  );
}

function speak(text) {
  if (!$('aloud').checked || !window.speechSynthesis) return;
  const words = new SpeechSynthesisUtterance(text);
  words.lang = 'en-US';
  words.rate = 0.9;
  speechSynthesis.speak(words);
}

function onCaller(event) {
  const message = JSON.parse(event.data);
  if (message.type === 'text') {
    speak(message.token);
    if (!message.token.startsWith('Sorry, all lines')) return;
    $('status').textContent = message.token;
  } else if (message.type === 'state' || message.type === 'dial') {
    drawLog('caller', message.transcript);
    drawLog('callee', message.transcript);
    drawFacts(message.facts);
    $('status').textContent = message.outcome
      ? `Call ended: ${message.outcome === 'unsure' ? 'please check with the company' : message.outcome}`
      : PHASES[message.phase];
    if (message.type === 'dial') {
      callee = new WebSocket(`${base}?side=callee&session=${encodeURIComponent(message.session)}`);
      $('callee-form').hidden = false;
      $('callee-text').focus();
    }
  }
}

function start() {
  caller?.close();
  callee?.close();
  callee = undefined;
  window.speechSynthesis?.cancel();
  $('caller-log').replaceChildren();
  $('callee-log').replaceChildren();
  $('facts').replaceChildren();
  $('callee-form').hidden = true;
  const socket = new WebSocket(`${base}?taxi=${document.querySelector('[name=taxi]:checked').value}`);
  caller = socket;
  socket.addEventListener('message', (event) => socket === caller && onCaller(event));
  socket.addEventListener('error', () => ($('status').textContent = 'Could not connect. Is the server running?'));
  $('caller-text').focus();
}

function speech(form, input, socket) {
  $(form).addEventListener('submit', (event) => {
    event.preventDefault();
    const voicePrompt = $(input).value.trim();
    if (!voicePrompt) return;
    window.speechSynthesis?.cancel();
    send(socket(), { type: 'prompt', voicePrompt, last: true });
    $(input).value = '';
  });
}

speech('caller-form', 'caller-text', () => caller);
speech('callee-form', 'callee-text', () => callee);
$('yes').addEventListener('click', () => (window.speechSynthesis?.cancel(), send(caller, { type: 'dtmf', digit: '1' })));
$('no').addEventListener('click', () => (window.speechSynthesis?.cancel(), send(caller, { type: 'dtmf', digit: '2' })));
$('start').addEventListener('click', start);
