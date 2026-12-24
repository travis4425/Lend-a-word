/** Draws one call: what each side said and which details are confirmed. Used by both pages. */
const $ = (id) => document.getElementById(id);
const NAMES = { destination: 'Going to', date: 'Day', time: 'Time', pickup: 'Pick up', passengers: 'People', wheelchair: 'Wheelchair', returnTrip: 'Taxi back' };
const PHASES = { gathering: 'Checking the details', dialing: 'Calling the company', talking: 'Talking to the company', done: 'Call ended' };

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

export function drawCall(state) {
  drawLog('caller', state.transcript);
  drawLog('callee', state.transcript);
  drawFacts(state.facts);
  $('status').textContent = state.outcome
    ? `Call ended: ${state.outcome === 'unsure' ? 'please check with the company' : state.outcome}`
    : PHASES[state.phase];
  $('summary').textContent = state.summary ?? '';
}

export function clearCall() {
  ['caller-log', 'callee-log', 'facts'].forEach((id) => $(id).replaceChildren());
  $('summary').textContent = '';
}
