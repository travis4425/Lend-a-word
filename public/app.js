import { clearCall, drawCall } from './view.js';

const $ = (id) => document.getElementById(id);
const base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/sim`;
let caller;
let callee;

const send = (socket, message) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));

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
    drawCall(message);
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
  clearCall();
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
