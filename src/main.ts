import './style.css';
import { makeCard, pct } from './card';
import { type Challenge, decodeChallenge, encodeChallenge, roundCenter } from './challenge';
import { HALF, type Pt, clipPolyline, dist, distToSegment, makeProjection as project, square } from './geo';
import { forgetPlaces, playedPlaces, recordScore, samePlace } from './history';
import { type MapData, type Place, fetchMap, reversePlace, searchPlaces } from './osm';
import { MIN_QUESTIONS, MISSED, answerLine, combine, findSlip, pickQuestions, roundVerdict } from './quiz';
import {
  MIN_STREET_LENGTH,
  type NamedStreet,
  type Piece,
  type ScoreResult,
  highlights,
  scoreDrawing,
  scoreStreet,
  verdict,
} from './score';
import { INK, type Mode, drawAnswer, drawBase, drawLandmarks, drawPin, drawResult, drawStrokes, printedFor, toMetres } from './sheet';

type Screen = 'start' | 'loading' | 'draw' | 'result';

const MODE_CHIP: Record<Mode, string> = {
  quiz: 'One street at a time',
  landmarks: 'Landmarks given',
  roads: 'Main roads given',
  alleys: 'Side streets given',
  buildings: 'Buildings given',
};

const MODE_DESC: Record<Mode, string> = {
  quiz: 'Up to five named streets, asked one by one. Each answer stays on the sheet to help with the next.',
  landmarks: 'Stations, landmarks, parks and rivers are marked. Draw the streets people know by name; alleys you get right are a bonus.',
  roads: 'Landmarks plus the big roads.',
  alleys: 'Landmarks plus every side street. You draw the through roads between them.',
  buildings: 'Main roads plus every building, so the streets show as gaps.',
};

/** Somewhere to start for a visitor who hasn't played yet. */
const SAMPLES: Place[] = [
  { name: 'Hongdae, Seoul', label: 'Seogyo-dong, Seoul', detail: '', center: { lat: 37.5568, lon: 126.9237 } },
  { name: 'Shibuya, Tokyo', label: 'Shibuya, Tokyo', detail: '', center: { lat: 35.6595, lon: 139.7005 } },
  { name: 'Le Marais, Paris', label: 'Le Marais, Paris', detail: '', center: { lat: 48.8566, lon: 2.3522 } },
  { name: 'Midtown, New York', label: 'Midtown, New York', detail: '', center: { lat: 40.7549, lon: -73.984 } },
];

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing`);
  return el as T;
};

const ui = {
  placeLabel: $('place-label'),
  modeChip: $('mode-chip'),
  change: $<HTMLButtonElement>('change'),
  start: $('start'),
  title: $('start-title'),
  lede: $('lede'),
  searchForm: $<HTMLFormElement>('search-form'),
  q: $<HTMLInputElement>('q'),
  searchBtn: $<HTMLButtonElement>('search-btn'),
  locate: $<HTMLButtonElement>('locate'),
  note: $('note'),
  results: $<HTMLUListElement>('results'),
  quick: $('quick'),
  quickTitle: $('quick-title'),
  quickList: $('quick-list'),
  forget: $<HTMLButtonElement>('forget'),
  modes: $('modes'),
  modeDesc: $('mode-desc'),
  startBtn: $<HTMLButtonElement>('start-btn'),
  ownPlace: $<HTMLButtonElement>('own-place'),
  play: $('play'),
  prompt: $('prompt'),
  promptCount: $('prompt-count'),
  promptText: $('prompt-text'),
  wrap: $('sheet-wrap'),
  canvas: $<HTMLCanvasElement>('sheet'),
  msg: $('sheet-msg'),
  legend: $('legend'),
  toolbar: $('toolbar'),
  undo: $<HTMLButtonElement>('undo'),
  clear: $<HTMLButtonElement>('clear'),
  reveal: $<HTMLButtonElement>('reveal'),
  panel: $('panel'),
  announce: $('announce'),
  pen: $<HTMLButtonElement>('pen'),
  score: $('score'),
  verdict: $('verdict'),
  compare: $('compare'),
  recall: $('recall'),
  precisionLabel: $('precision-label'),
  precision: $('precision'),
  best: $<HTMLUListElement>('best'),
  bestWrap: $('best-wrap'),
  streets: $('streets'),
  answers: $<HTMLOListElement>('answers'),
  forgot: $<HTMLUListElement>('forgot'),
  forgotWrap: $('forgot-wrap'),
  challenge: $<HTMLButtonElement>('challenge'),
  save: $<HTMLButtonElement>('save'),
  again: $<HTMLButtonElement>('again'),
  retry: $<HTMLButtonElement>('retry'),
  newPlace: $<HTMLButtonElement>('new-place'),
};

const ctx = ui.canvas.getContext('2d')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

interface Quiz {
  questions: NamedStreet[];
  /** One per question checked so far, with the lines drawn for it. */
  answers: { result: ScoreResult; strokes: Pt[][] }[];
  /** The current question has been checked and its answer is on the sheet. */
  checked: boolean;
  /** Only the streets missed last time, so the score isn't one for the whole place. */
  retry: boolean;
}

const newQuiz = (questions: NamedStreet[], retry = false): Quiz => ({ questions, answers: [], checked: false, retry });

const state = {
  screen: 'start' as Screen,
  place: null as Place | null,
  mode: 'quiz' as Mode,
  map: null as MapData | null,
  /** Side streets printed on the Side streets level. */
  printed: [] as Piece[],
  /** The round a link asked for, until the player picks a place of their own. */
  challenge: null as Challenge | null,
  /** The round on the one-street-at-a-time level. */
  quiz: null as Quiz | null,
  strokes: [] as Pt[][],
  history: [] as Pt[][][],
  tool: 'pen' as 'pen' | 'eraser',
  result: null as ScoreResult | null,
  /** Canvas side in CSS pixels. */
  size: 0,
  base: null as HTMLCanvasElement | null,
  revealFrame: 0,
};

function setScreen(screen: Screen): void {
  state.screen = screen;
  document.body.dataset.screen = screen;
  ui.start.hidden = screen !== 'start';
  ui.play.hidden = screen === 'start';
  ui.toolbar.hidden = screen !== 'draw';
  ui.prompt.hidden = screen !== 'draw' || !state.quiz;
  document.body.dataset.mode = state.mode;
  ui.panel.hidden = screen !== 'result';
  ui.legend.hidden = screen !== 'result';
  if (screen === 'start') showQuickPlaces();
  ui.placeLabel.textContent = screen === 'start' ? '' : (state.place?.label ?? '');
  ui.modeChip.textContent = screen === 'start' ? '' : MODE_CHIP[state.mode];
  ui.change.hidden = screen !== 'draw' && screen !== 'result';
  if (screen !== 'start') resize();
}

/* ---------- Start screen ---------- */

const LEDE = ui.lede.textContent;

/** Goes up when a place is picked or a round starts, so a search still under way then changes nothing. */
let lookup = 0;

function choosePlace(place: Place | null): void {
  lookup++;
  state.place = place;
  ui.startBtn.disabled = !place;
  ui.startBtn.textContent = place ? `Start drawing ${place.name}` : 'Pick a place first';
}

/** A line under the search box: what it is doing, or what went wrong. */
function note(text: string, error = true): void {
  ui.note.textContent = text;
  ui.note.classList.toggle('error', error);
}

/** Back on the start screen with the reason, which may be a scroll away from the Start button. */
function failStart(reason: string): void {
  setScreen('start');
  note(reason);
  ui.startBtn.focus({ preventScroll: true });
  ui.note.scrollIntoView({ block: 'center' });
}

function press(pressed: HTMLElement | null): void {
  for (const b of ui.start.querySelectorAll('[aria-pressed]')) b.setAttribute('aria-pressed', String(b === pressed));
}

function pickButton(className: string, place: Place, ...content: HTMLElement[]): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.setAttribute('aria-pressed', 'false');
  btn.append(...content);
  btn.addEventListener('click', () => {
    press(btn);
    note('', false);
    choosePlace(place);
  });
  return btn;
}

/** The places played last with their best scores, or a few to try before there are any. */
function showQuickPlaces(): void {
  const played = playedPlaces().slice(0, 4);
  ui.quickTitle.textContent = played.length ? 'Your places' : 'Or try one of these';
  ui.forget.hidden = !played.length;
  const buttons = played.length
    ? played.map(({ place, best }) =>
        pickButton('pill', place, span('', place.name), span('pill-score', String(Math.max(...Object.values(best))))),
      )
    : SAMPLES.map((place) => pickButton('pill', place, span('', place.name)));
  // Coming back from a round, its place is still the one picked.
  buttons.forEach((b, i) => {
    const place = played.length ? played[i]?.place : SAMPLES[i];
    if (place && state.place && samePlace(place, state.place)) b.setAttribute('aria-pressed', 'true');
  });
  ui.quickList.replaceChildren(...buttons);
}

ui.forget.addEventListener('click', () => {
  forgetPlaces();
  showQuickPlaces();
  ui.q.focus();
});

function showMode(): void {
  ui.modeDesc.textContent = MODE_DESC[pickedMode()];
}

function pickedMode(): Mode {
  const checked = document.querySelector<HTMLInputElement>('input[name="mode"]:checked');
  return (checked?.value as Mode | undefined) ?? 'quiz';
}

ui.modes.addEventListener('change', showMode);

function showResults(found: Place[]): void {
  // Nominatim often returns the same place twice: a district and its postcode area, say, or a
  // station and its other entrance.
  const places = found.filter(
    (p, i) =>
      found.findIndex((q) => q.name === p.name && dist(project(q.center)(p.center), { x: 0, y: 0 }) < 300) === i,
  );
  if (!places.length) {
    note('No place by that name. Try a district, a station or a full address.');
    return;
  }
  ui.results.replaceChildren(
    ...places.map((place) => {
      const li = document.createElement('li');
      li.append(pickButton('result', place, span('r-label', place.name), span('r-detail', place.detail)));
      return li;
    }),
  );
  // The first hit is usually the one meant.
  ui.results.querySelector('button')?.click();
  note(places.length === 1 ? 'Found it.' : `${places.length} places found.`, false);
}

ui.searchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = ui.q.value.trim();
  if (!q || ui.searchBtn.disabled) return;
  choosePlace(null);
  press(null);
  ui.results.replaceChildren();
  note('Searching…', false);
  ui.searchBtn.disabled = true;
  const mine = ++lookup;
  try {
    const found = await searchPlaces(q);
    if (mine === lookup) showResults(found);
  } catch (err) {
    if (mine !== lookup) return;
    note(`Search didn't go through: ${(err as Error).message}. Check your connection and try again.`);
  } finally {
    ui.searchBtn.disabled = false;
  }
});

ui.locate.addEventListener('click', () => {
  if (!navigator.geolocation) {
    note('This browser cannot share your location. Search for the place instead.');
    return;
  }
  note('Finding you…', false);
  ui.locate.disabled = true;
  const mine = ++lookup;
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      // Rounded to about 100 m, so the pin, and any saved image, doesn't mark the player's door.
      const place = await reversePlace(roundCenter({ lat: pos.coords.latitude, lon: pos.coords.longitude }));
      ui.locate.disabled = false;
      if (mine === lookup) showResults([{ ...place, detail: 'Your current location' }]);
    },
    (err) => {
      ui.locate.disabled = false;
      if (mine !== lookup) return;
      note(
        err.code === err.PERMISSION_DENIED
          ? 'Location access is off for this site. Search for the place instead.'
          : 'Could not find your location. Search for the place instead.',
      );
    },
    { enableHighAccuracy: false, timeout: 10000 },
  );
});

/** Sets the start screen up for a round someone sent, or back to picking one's own. */
function showChallenge(c: Challenge | null): void {
  state.challenge = c;
  for (const el of [ui.searchForm, ui.results, ui.quick, ui.modes]) el.hidden = !!c;
  ui.ownPlace.hidden = !c;
  if (!c) {
    ui.title.textContent = 'How well do you know your streets?';
    ui.lede.textContent = LEDE;
    choosePlace(null);
    press(null);
    return;
  }
  ui.title.textContent = `Someone scored ${c.score} on ${c.label}. Beat it.`;
  ui.lede.textContent =
    c.mode === 'quiz'
      ? `Draw the same ${c.streets.length === 1 ? 'street' : `${c.streets.length} streets`} from memory, one at a time. The real map checks each one.`
      : `Draw the streets within 500\u00a0m from memory, then lay the real map over your drawing. ${MODE_CHIP[c.mode]}.`;
  choosePlace({ center: c.center, name: c.label, label: c.label, detail: '' });
  ui.startBtn.textContent = 'Take the challenge';
}

/** The payload of the challenge on the start screen, to tell when another link was opened. */
let shownLink: string | undefined;

/** Shows the challenge of the history entry the page is on, if it isn't the one shown already. */
function syncChallenge(): void {
  const link = entry()?.challenge;
  if (link === shownLink) return;
  const challenge = link === undefined ? null : decodeChallenge(link);
  showChallenge(challenge);
  note('', false);
  shownLink = link;
  if (link !== undefined && !challenge) {
    dropChallenge();
    note('That challenge link is damaged. Ask for it again, or pick a place of your own.');
  }
}

/** Back to picking one's own place, here and after a reload. */
function dropChallenge(): void {
  showChallenge(null);
  shownLink = undefined;
  history.replaceState(null, '');
  note('', false);
}

ui.ownPlace.addEventListener('click', () => {
  dropChallenge();
  ui.q.focus();
});

ui.startBtn.addEventListener('click', () => void startRound());

async function startRound(): Promise<void> {
  if (!state.place) return;
  lookup++;
  state.mode = state.challenge?.mode ?? pickedMode();
  state.map = null;
  resetDrawing();
  state.quiz = null;
  note('', false);
  ui.announce.textContent = '';
  setScreen('loading');
  ui.msg.textContent = `Fetching the streets around ${state.place.label}…`;
  let failure = '';
  try {
    state.map = await fetchMap(state.place.center, HALF);
  } catch (err) {
    failure = `Couldn't load the map: ${(err as Error).message}. The map server may be busy; try again in a moment.`;
  }
  // Another challenge link was opened meanwhile.
  if (entry()?.challenge !== shownLink) {
    setScreen('start');
    syncChallenge();
    return;
  }
  if (!state.map) {
    failStart(failure);
    return;
  }
  const scoreable = state.map.roads
    .filter((r) => printedFor(state.mode) !== 'major' || r.cls === 'minor')
    .reduce((sum, r) => sum + r.pts.slice(1).reduce((s, p, i) => s + dist(r.pts[i]!, p), 0), 0);
  if (scoreable < MIN_STREET_LENGTH) {
    failStart(
      printedFor(state.mode) !== 'major'
        ? 'OpenStreetMap has almost no streets mapped here. Pick a spot closer to a town centre.'
        : 'Apart from the main roads there are almost no streets mapped here. Pick another spot, or choose Landmarks.',
    );
    return;
  }
  // The Side streets level prints whatever isn't asked for, which only scoring knows.
  state.printed =
    state.mode === 'alleys' ? scoreDrawing(state.map.roads, [], 'alleys', state.map.named, state.map.tunnels).printed : [];
  if (state.mode === 'quiz') {
    const questions = askedQuestions();
    if (questions.length < (state.challenge ? 1 : MIN_QUESTIONS)) {
      failStart(
        state.challenge
          ? "The map has changed since, and the streets in this challenge aren't on it any more."
          : 'Too few named streets here for one at a time. Pick a spot closer to a town centre, or choose Landmarks.',
      );
      return;
    }
    state.quiz = newQuiz(questions);
  }
  ui.msg.textContent = '';
  setScreen('draw');
  showQuestion();
  // A history entry for the round, so the browser's back button (a phone's back gesture) returns
  // to the start screen instead of leaving the game. Reused if Forward or a reload left one here.
  if (inRoundEntry()) history.replaceState(roundEntry(), '');
  else history.pushState(roundEntry(), '');
  ui.pen.focus({ preventScroll: true });
}

interface Entry {
  round?: boolean;
  /** The payload of a challenge link, so a reload keeps it. Put there by the script in index.html. */
  challenge?: string;
}
const entry = () => history.state as Entry | null;
const inRoundEntry = () => !!entry()?.round;
const roundEntry = (): Entry => ({ round: true, ...(shownLink !== undefined && { challenge: shownLink }) });

/** Whether leaving now would lose something. */
function unsaved(): boolean {
  // Undo can bring back a cleared drawing, so a cleared one still counts, and so does a round of
  // questions under way.
  return (
    state.screen === 'draw' &&
    (state.strokes.length > 0 || state.history.length > 0 || (state.quiz?.answers.length ?? 0) > 0)
  );
}

/** Back to the start screen, with the place and help level still picked. False if the player stays. */
function leaveRound(): boolean {
  // Like Undo, Clear and Reveal, nothing happens mid-stroke.
  if (active || erasing) return false;
  if (unsaved() && !confirm('Leave this drawing? It will be lost.')) return false;
  resetDrawing();
  ui.announce.textContent = '';
  setScreen('start');
  // Not the search box: on a phone that would pop the keyboard up after a back gesture.
  ui.startBtn.focus({ preventScroll: true });
  return true;
}

/** Set between history.back() and its popstate, so a double click doesn't go back twice. */
let backPending = false;

/** Leaves through the round's history entry when there is one, so Back doesn't go round again. */
function goBack(): void {
  if (backPending) return;
  if (inRoundEntry()) {
    backPending = true;
    history.back();
  } else if (leaveRound()) arrive();
}

/** "New place" was pressed, so a challenge is over and not to be shown again. */
let wantsNewPlace = false;

function arrive(): void {
  if (wantsNewPlace && state.challenge) dropChallenge();
  else syncChallenge();
  wantsNewPlace = false;
}

window.addEventListener('popstate', () => {
  backPending = false;
  if (state.screen === 'loading') return;
  // On the start screen this is another challenge link, opened or gone back to.
  if (state.screen === 'start' || leaveRound()) {
    arrive();
    return;
  }
  // Staying. A link turned down for that shouldn't be waiting under the round when it ends.
  if (entry()?.challenge !== shownLink) history.replaceState(shownLink === undefined ? null : { challenge: shownLink }, '');
  history.pushState(roundEntry(), '');
});

// A reload, which a phone does on a pull too far down.
window.addEventListener('beforeunload', (e) => {
  if (unsaved()) e.preventDefault();
});

ui.change.addEventListener('click', goBack);

/* ---------- Drawing ---------- */

function resetDrawing(): void {
  cancelAnimationFrame(state.revealFrame);
  state.strokes = [];
  state.history = [];
  state.result = null;
  setTool('pen');
  syncButtons();
}

function syncButtons(): void {
  const checked = !!state.quiz?.checked;
  ui.undo.disabled = checked || state.history.length === 0;
  ui.clear.disabled = checked || state.strokes.length === 0;
  for (const b of ui.toolbar.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.disabled = checked;
  const q = state.quiz;
  // Giving up shouldn't be the loudest button on the screen.
  const skip = !!q && !q.checked && !state.strokes.length;
  ui.reveal.classList.toggle('primary', !skip);
  ui.reveal.classList.toggle('secondary', skip);
  if (!q) {
    ui.reveal.textContent = 'Reveal the real map';
    ui.reveal.disabled = state.strokes.length === 0;
    return;
  }
  // A question can be skipped by checking it with nothing drawn.
  ui.reveal.disabled = false;
  if (!q.checked) ui.reveal.textContent = skip ? 'Skip' : 'Check';
  else ui.reveal.textContent = q.answers.length < q.questions.length ? 'Next street' : 'See how you did';
}

function setTool(tool: 'pen' | 'eraser'): void {
  state.tool = tool;
  document.body.dataset.tool = tool;
  for (const b of ui.toolbar.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
  }
}

function snapshot(): void {
  state.history.push(state.strokes.map((s) => s.slice()));
}

function resize(): void {
  const size = ui.wrap.clientWidth;
  if (!size) return;
  const dpr = window.devicePixelRatio || 1;
  state.size = size;
  ui.canvas.width = Math.round(size * dpr);
  ui.canvas.height = Math.round(size * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const base = document.createElement('canvas');
  base.width = ui.canvas.width;
  base.height = ui.canvas.height;
  const bctx = base.getContext('2d')!;
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBase(bctx, size, state.screen === 'loading' ? null : state.map, state.mode, state.printed, answeredNames());
  state.base = base;
  render();
}

function render(): void {
  const size = state.size;
  if (!size) return;
  if (state.screen === 'result' && state.map && state.result) {
    drawResult(ctx, size, state.map, state.mode, state.strokes, state.result);
    return;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (state.base) ctx.drawImage(state.base, 0, 0);
  ctx.restore();
  if (state.screen === 'loading') return;
  const last = state.quiz?.checked ? state.quiz.answers[state.quiz.answers.length - 1] : undefined;
  // Darker than the forgotten grey of the reveal, so a missed answer stands out from the streets
  // already answered.
  if (last) {
    drawAnswer(ctx, size, last.result, last.strokes, 1, INK.label);
    if (state.map) drawLandmarks(ctx, size, state.map, false);
  } else drawStrokes(ctx, size, state.strokes);
  drawPin(ctx, size);
}

/* ---------- One street at a time ---------- */

/** Streets already asked and checked, printed on the base so the next can be placed by them. */
function answeredNames(): string[] {
  const q = state.quiz;
  if (!q) return [];
  const done = q.checked ? q.answers.slice(0, -1) : q.answers;
  return done.map((a) => a.result.streets[0]!.name);
}

function showQuestion(): void {
  const q = state.quiz;
  ui.prompt.hidden = !q;
  if (q?.checked) document.body.dataset.checked = '';
  else delete document.body.dataset.checked;
  if (!q) {
    syncButtons();
    return;
  }
  const n = q.answers.length + (q.checked ? 0 : 1);
  ui.promptCount.textContent = `${n} / ${q.questions.length}`;
  if (!q.checked) {
    const name = q.questions[q.answers.length]!.name;
    ui.promptText.replaceChildren(span('prompt-ask', `Draw ${name}`));
    ui.announce.textContent = `Street ${n} of ${q.questions.length}: draw ${name}.`;
  } else {
    const { result, strokes } = q.answers[q.answers.length - 1]!;
    const toCome = q.questions.slice(q.answers.length).map((s) => s.name);
    const slip = findSlip(q.questions[q.answers.length - 1]!, strokes, questionPool(), toCome);
    const line = answerLine(result, result.strokePieces.length === 0, slip);
    ui.promptText.replaceChildren(
      span('prompt-name', result.streets[0]!.name),
      span('prompt-score', String(result.score)),
      span('prompt-line', line),
    );
    ui.announce.textContent = `${result.streets[0]!.name}: ${result.score}. ${line}`;
  }
  syncButtons();
}

function span(className: string, text: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

/**
 * When the primary button last moved the round on. Check, Next and Skip share the button, so a
 * double click or a double tap would otherwise answer a question nobody has seen.
 */
let steppedAt = -Infinity;
const STEP_GUARD = 500;

/** The primary button on the one-street-at-a-time level: check, then move on. */
function stepQuiz(q: Quiz): void {
  const now = performance.now();
  if (now - steppedAt < STEP_GUARD) return;
  steppedAt = now;
  if (!q.checked) {
    const street = q.questions[q.answers.length]!;
    q.answers.push({ result: scoreStreet(street, state.strokes), strokes: state.strokes });
    q.checked = true;
    showQuestion();
    render();
    return;
  }
  if (q.answers.length < q.questions.length) {
    q.checked = false;
    state.strokes = [];
    state.history = [];
    setTool('pen');
    showQuestion();
    // The answered street joins the base.
    resize();
    // The button now reads Skip; a stray Enter shouldn't skip the question just asked.
    ui.pen.focus({ preventScroll: true });
    return;
  }
  const result = combine(q.answers.map((a) => a.result));
  state.strokes = q.answers.flatMap((a) => a.strokes);
  showResult(result);
}

new ResizeObserver(() => resize()).observe(ui.wrap);

function pointerMetres(e: PointerEvent): Pt {
  const rect = ui.canvas.getBoundingClientRect();
  return toMetres(e.clientX - rect.left, e.clientY - rect.top, state.size);
}

let active: Pt[] | null = null;
let erasing = false;
/** The one pointer drawing or erasing; a second finger or a resting palm is ignored. */
let pointerId: number | null = null;

// On the wrapper, which reaches a little past the sheet (style.css): streets run off the edge, and a
// stroke begun a pixel outside would otherwise be lost.
ui.wrap.addEventListener('pointerdown', (e) => {
  // A checked question's answer is on the sheet; the next one starts on a fresh page.
  if (state.screen !== 'draw' || state.quiz?.checked || e.button !== 0 || pointerId !== null) return;
  pointerId = e.pointerId;
  ui.wrap.setPointerCapture(e.pointerId);
  if (state.tool === 'pen') {
    snapshot();
    active = [pointerMetres(e)];
    state.strokes.push(active);
  } else {
    erasing = true;
    snapshot();
    eraseAt(pointerMetres(e));
  }
  render();
});

ui.wrap.addEventListener('pointermove', (e) => {
  if (e.pointerId !== pointerId) return;
  if (active) {
    // Coalesced events keep fast strokes smooth on high-rate pointers.
    for (const ev of e.getCoalescedEvents?.() ?? [e]) {
      const p = pointerMetres(ev);
      const last = active[active.length - 1]!;
      if (dist(p, last) >= (1.5 * 2 * HALF) / state.size) active.push(p);
    }
    render();
  } else if (erasing) {
    for (const ev of e.getCoalescedEvents?.() ?? [e]) eraseAt(pointerMetres(ev));
  }
});

function endGesture(e: PointerEvent): void {
  if (e.pointerId !== pointerId) return;
  pointerId = null;
  if (active) {
    // Past the edge there is no map to match, so what runs over is cut off rather than marked wrong.
    const kept = clipPolyline(active, square(HALF));
    state.strokes.splice(-1, 1, ...kept);
    // A tap leaves a single point; it isn't a street.
    if (!kept.length) state.history.pop();
    active = null;
  }
  if (erasing) {
    erasing = false;
    const before = state.history[state.history.length - 1];
    if (before && before.length === state.strokes.length) state.history.pop();
  }
  syncButtons();
  render();
}

ui.wrap.addEventListener('pointerup', endGesture);
ui.wrap.addEventListener('pointercancel', endGesture);

function eraseAt(p: Pt): void {
  const reach = (14 * 2 * HALF) / state.size;
  const touches = (s: Pt[]) =>
    s.length === 1 ? dist(p, s[0]!) <= reach : s.some((q, i) => i > 0 && distToSegment(p, s[i - 1]!, q) <= reach);
  const kept = state.strokes.filter((s) => !touches(s));
  if (kept.length !== state.strokes.length) {
    state.strokes = kept;
    render();
  }
}

ui.toolbar.addEventListener('click', (e) => {
  const tool = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tool]')?.dataset.tool;
  if (tool === 'pen' || tool === 'eraser') setTool(tool);
});

function undo(): void {
  // Mid-gesture, the live stroke would keep growing in an array that is no longer on the sheet.
  if (active || erasing || state.quiz?.checked) return;
  const prev = state.history.pop();
  if (!prev) return;
  state.strokes = prev;
  syncButtons();
  render();
}

ui.undo.addEventListener('click', undo);
ui.clear.addEventListener('click', () => {
  if (active || erasing) return;
  snapshot();
  state.strokes = [];
  syncButtons();
  render();
});

document.addEventListener('keydown', (e) => {
  if (state.screen === 'draw' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
  }
});

/* ---------- Result ---------- */

ui.reveal.addEventListener('click', () => {
  if (!state.map || active || erasing) return;
  if (state.quiz) {
    stepQuiz(state.quiz);
    return;
  }
  if (!state.strokes.length) return;
  const result = scoreDrawing(
    state.map.roads,
    state.strokes,
    printedFor(state.mode),
    state.map.named,
    state.map.tunnels,
  );
  showResult(result);
});

function showResult(result: ScoreResult): void {
  // Ink the real streets outward from the pin.
  const r2 = (p: { a: Pt; b: Pt }) => (p.a.x + p.b.x) ** 2 + (p.a.y + p.b.y) ** 2;
  result.roadPieces.sort((x, y) => r2(x) - r2(y));
  state.result = result;
  fillPanel(result);
  ui.compare.textContent = compareLine(result);
  setScreen('result');
  // The toolbar holding the focused Reveal button is gone; put focus on the result.
  ui.panel.focus({ preventScroll: true });
  animateReveal(result);
}

/** The verdict line for a result: the round's own on the one-street-at-a-time level. */
function verdictFor(r: ScoreResult): string {
  return state.quiz ? roundVerdict(r) : verdict(r, state.strokes.length > 0);
}

/** How the score sits against the one to beat, or the player's own best here. Records the round. */
function compareLine(r: ScoreResult): string {
  if (!state.place) return '';
  if (state.quiz?.retry) return "Only the streets you missed, so your best here stays as it was.";
  const before = recordScore(state.place, state.mode, r.score);
  if (state.challenge) {
    const theirs = state.challenge.score;
    if (r.score === theirs) return `A draw, at ${theirs} each.`;
    return r.score > theirs ? `You beat them, ${r.score} to ${theirs}.` : `They still have it, ${theirs} to ${r.score}.`;
  }
  if (before === undefined) return '';
  return r.score > before ? `Your best here, up from ${before}.` : `Your best here is ${before}.`;
}

function fillPanel(r: ScoreResult): void {
  ui.verdict.textContent = verdictFor(r);
  ui.recall.textContent = pct(r.recall);
  ui.precision.textContent = pct(r.precision);
  const q = state.quiz;
  ui.streets.hidden = !!q;
  ui.answers.hidden = !q;
  ui.again.textContent = q && !state.challenge ? 'Play again' : 'Draw it again';
  ui.retry.hidden = !q || missedQuestions(q).length === 0;
  // A retry's score isn't one for the place, so there is nothing fair to beat.
  ui.challenge.hidden = !!q?.retry;
  ui.precisionLabel.textContent = q ? 'Your lines on the asked streets' : 'Your lines on real streets';
  if (q) {
    ui.answers.replaceChildren(
      ...q.answers.map(({ result }) => {
        const li = document.createElement('li');
        const skipped = result.strokePieces.length === 0;
        li.classList.toggle('skipped', skipped);
        li.append(span('a-name', result.streets[0]!.name), span('a-score', skipped ? 'skipped' : String(result.score)));
        return li;
      }),
    );
    return;
  }
  const { best, forgot } = highlights(r);
  fillList(ui.best, ui.bestWrap, best);
  fillList(ui.forgot, ui.forgotWrap, forgot);
}

function fillList(list: HTMLUListElement, wrap: HTMLElement, names: string[]): void {
  list.replaceChildren(
    ...names.map((n) => {
      const li = document.createElement('li');
      li.textContent = n;
      li.title = n;
      return li;
    }),
  );
  wrap.hidden = names.length === 0;
}

function animateReveal(r: ScoreResult): void {
  cancelAnimationFrame(state.revealFrame);
  // Screen readers hear the result once, not every frame of the count-up.
  const announce = () => {
    ui.announce.textContent = `Score ${r.score} out of 100. ${ui.verdict.textContent} ${ui.compare.textContent}`;
  };
  if (reducedMotion.matches) {
    ui.score.textContent = String(r.score);
    render();
    announce();
    return;
  }
  const duration = 1400;
  const t0 = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - t0) / duration);
    const eased = 1 - (1 - t) ** 3;
    if (state.map && state.size) drawResult(ctx, state.size, state.map, state.mode, state.strokes, r, eased);
    ui.score.textContent = String(Math.round(r.score * eased));
    if (t < 1) state.revealFrame = requestAnimationFrame(step);
    else announce();
  };
  state.revealFrame = requestAnimationFrame(step);
}

/** Another round on the same map; `quiz` is its questions on the one-street-at-a-time level. */
function replay(quiz: Quiz | null): void {
  resetDrawing();
  ui.announce.textContent = '';
  state.quiz = quiz;
  setScreen('draw');
  showQuestion();
  ui.pen.focus({ preventScroll: true });
}

ui.again.addEventListener('click', () => replay(state.quiz && newQuiz(askedQuestions())));
ui.retry.addEventListener('click', () => {
  if (state.quiz) replay(newQuiz(missedQuestions(state.quiz), true));
});

const missedQuestions = (q: Quiz) => q.questions.filter((_, i) => q.answers[i]!.result.score < MISSED);

/** The questions for a round: the challenge's own, or picked afresh. */
function askedQuestions(): NamedStreet[] {
  const pool = questionPool();
  if (!state.challenge) return pickQuestions(pool);
  return state.challenge.streets.flatMap((name) => pool.find((s) => s.name === name) ?? []);
}

/** Every key named street on the map, which the questions are picked from. */
function questionPool(): NamedStreet[] {
  if (!state.map) return [];
  return scoreDrawing(state.map.roads, [], 'none', state.map.named, state.map.tunnels).streets;
}

ui.newPlace.addEventListener('click', () => {
  wantsNewPlace = true;
  goBack();
});

const onPhone = matchMedia('(pointer: coarse)').matches;

/** Phones get the share sheet, which can also save to the photo album; a download there is a file to hunt for. */
const sharesImages =
  onPhone && !!navigator.canShare?.({ files: [new File([], 'memory-lane.png', { type: 'image/png' })] });
if (sharesImages) ui.save.textContent = 'Share image';

async function share(data: ShareData): Promise<void> {
  try {
    await navigator.share(data);
  } catch (err) {
    // Closing the share sheet isn't a failure.
    if ((err as Error).name !== 'AbortError') throw err;
  }
}

ui.save.addEventListener('click', async () => {
  const r = state.result;
  if (!r || !state.map || !state.place) return;
  ui.save.disabled = true;
  try {
    const blob = await makeCard(state.map, state.mode, state.strokes, r, state.place.label, verdictFor(r));
    const filename = `memory-lane-${r.score}.png`;
    if (sharesImages) {
      await share({ files: [new File([blob], filename, { type: 'image/png' })] });
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    ui.compare.textContent = `Couldn't save the image: ${(err as Error).message}`;
    ui.announce.textContent = ui.compare.textContent;
  } finally {
    ui.save.disabled = false;
  }
});

const CHALLENGE = ui.challenge.textContent;

ui.challenge.addEventListener('click', async () => {
  const r = state.result;
  if (!r || !state.place) return;
  const payload = encodeChallenge({
    center: state.place.center,
    label: state.place.label,
    mode: state.mode,
    score: r.score,
    streets: state.quiz?.questions.map((s) => s.name) ?? [],
  });
  const url = `${location.origin}${location.pathname}#c=${payload}`;
  const text = `I scored ${r.score} drawing ${state.place.label} from memory. Beat me.`;
  try {
    if (onPhone && 'share' in navigator) {
      await share({ text, url });
      return;
    }
    await navigator.clipboard.writeText(url);
    ui.challenge.textContent = 'Link copied';
    ui.announce.textContent = 'Link copied.';
    setTimeout(() => (ui.challenge.textContent = CHALLENGE), 2000);
  } catch {
    // Sharing and the clipboard can both be blocked; the player can still copy it by hand.
    prompt('Copy this link:', url);
  }
});

syncChallenge();
showMode();
setScreen('start');
