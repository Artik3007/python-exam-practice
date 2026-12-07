(() => {
  const DATA = window.EXAM_DATA;
  const LS = 'pyexam:';
  const EXAM_SECONDS = 90 * 60;
  const TIMEOUT_MS = 5000;
  const $ = (id) => document.getElementById(id);

  const store = {
    get(k, d) { try { const v = localStorage.getItem(LS + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(LS + k); } catch {} },
  };

  let vi = store.get('variant', 0);
  if (!DATA[vi]) vi = 0;
  let ti = store.get('task:' + vi, 0);

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = (s) => s.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
  const fmtPts = (p) => p.toFixed(2).replace('.', ',');

  // ---------- Python worker ----------
  let worker, ready = false, reqId = 0;
  const pending = new Map();
  function startWorker() {
    ready = false;
    $('py-status').textContent = 'Загружаю Python… (первый раз ~10 сек)';
    worker = new Worker('worker.js?v=3');
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.ready) { ready = true; $('py-status').textContent = 'Python готов ✓'; return; }
      if (m.fatal && m.id === undefined) { $('py-status').textContent = 'Не удалось загрузить Python: ' + m.fatal; return; }
      const p = pending.get(m.id);
      if (p) { pending.delete(m.id); clearTimeout(p.timer); m.fatal ? p.reject(new Error(m.fatal)) : p.resolve(m.results); }
    };
  }
  function runPy(code, inputs) {
    return new Promise((resolve, reject) => {
      const id = ++reqId;
      // таймаут считаем только после загрузки Python
      const limit = ready ? TIMEOUT_MS : TIMEOUT_MS + 60000;
      const timer = setTimeout(() => {
        pending.delete(id);
        worker.terminate();
        startWorker();
        reject(new Error('TIMEOUT'));
      }, limit);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ id, code, inputs });
    });
  }
  startWorker();

  // ---------- editor ----------
  const cm = CodeMirror.fromTextArea($('editor'), {
    mode: 'python', lineNumbers: true, indentUnit: 4, tabSize: 4, indentWithTabs: false,
    extraKeys: {
      Tab: (c) => c.somethingSelected() ? c.indentSelection('add') : c.replaceSelection('    ', 'end'),
      'Shift-Tab': (c) => c.indentSelection('subtract'),
      'Ctrl-Enter': () => check(), 'Cmd-Enter': () => check(),
    },
  });
  const codeKey = () => `code:${vi}:${ti}`;
  const resKey = () => `res:${vi}:${ti}`;
  cm.on('change', () => store.set(codeKey(), cm.getValue()));

  // ---------- render ----------
  function task() { return DATA[vi].tasks[ti]; }

  function renderVariants() {
    $('variants').innerHTML = DATA.map((v, i) => `<button data-v="${i}" class="${i === vi ? 'active' : ''}">${esc(v.name)}</button>`).join('');
    $('variants').querySelectorAll('button').forEach((b) => b.onclick = () => { vi = +b.dataset.v; store.set('variant', vi); ti = store.get('task:' + vi, 0); renderAll(); });
  }

  function renderNav() {
    const tasks = DATA[vi].tasks;
    const btn = (t, i) => {
      const r = store.get(`res:${vi}:${i}`, null);
      const cls = r === null ? '' : r === 1 ? 'ok' : 'partial';
      return `<button class="navbtn ${cls} ${i === ti ? 'current' : ''}" data-t="${i}" title="${esc(t.title)}">${t.num}</button>`;
    };
    const a = tasks.map((t, i) => [t, i]).filter(([t]) => t.num <= 6);
    const b = tasks.map((t, i) => [t, i]).filter(([t]) => t.num > 6);
    $('nav').innerHTML = `<h4>Часть A</h4><div class="navgrid">${a.map(([t, i]) => btn(t, i)).join('')}</div>`
      + `<h4>Часть B</h4><div class="navgrid">${b.map(([t, i]) => btn(t, i)).join('')}</div>`;
    $('nav').querySelectorAll('.navbtn').forEach((x) => x.onclick = () => go(+x.dataset.t));
    // score
    let s = 0, max = 0;
    tasks.forEach((t, i) => { max += t.points; s += t.points * (store.get(`res:${vi}:${i}`, 0) || 0); });
    $('score').textContent = fmtPts(Math.round(s * 100) / 100);
    $('score-max').textContent = fmtPts(max);
  }

  function renderTask() {
    const t = task();
    $('q-num').textContent = `Вопрос ${t.num}`;
    $('q-title').textContent = t.title;
    $('q-points').textContent = `Балл: ${fmtPts(t.points)}`;
    const r = store.get(resKey(), null);
    $('q-status').innerHTML = r === null ? 'Не завершено' : r === 1 ? '<span class="badge ok">Решено</span>' : `<span class="badge partial">Частично: ${Math.round(r * 100)}%</span>`;
    $('q-text').innerHTML = t.text;
    $('q-examples').innerHTML = t.examples.map((e) => `<tr><td><pre>${esc(e.input)}</pre></td><td><pre>${esc(e.output.replace(/\n$/, ''))}</pre></td></tr>`).join('');
    cm.setValue(store.get(codeKey(), t.starter));
    cm.clearHistory();
    $('output').innerHTML = '';
    $('solution').classList.add('hidden');
    $('solution-code').textContent = t.solution;
    $('custom-input').value = t.examples[0] ? t.examples[0].input : '';
    $('prev').disabled = ti === 0;
    $('next').disabled = ti === DATA[vi].tasks.length - 1;
    setTimeout(() => cm.refresh(), 0);
  }

  function renderAll() { renderVariants(); renderNav(); renderTask(); renderTimer(); }
  function go(i) { ti = i; store.set('task:' + vi, ti); renderNav(); renderTask(); window.scrollTo({ top: 0, behavior: 'smooth' }); }

  // ---------- checking ----------
  function requirementErrors(code, t) {
    const errs = [];
    const noComments = code.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
    for (const [kind, msg] of t.require) {
      if (kind === 'fstring' && !/(^|[^\w])[fF][rR]?['"]/.test(noComments)) errs.push(msg);
      if (kind === 'while' && !/\bwhile\b/.test(noComments)) errs.push(msg);
    }
    return errs;
  }

  function setBusy(b) { ['btn-check', 'btn-run', 'btn-run-go'].forEach((id) => $(id).disabled = b); }

  async function check() {
    const t = task();
    const code = cm.getValue();
    const tests = [...t.examples.map((e) => ({ ...e, open: true })), ...t.hidden.map((e) => ({ ...e, open: false }))];
    setBusy(true);
    $('output').innerHTML = `<div class="summary info">${ready ? 'Проверяю…' : 'Python ещё загружается, проверка начнётся автоматически…'}</div>`;
    let results;
    try {
      results = await runPy(code, tests.map((x) => x.input));
    } catch (e) {
      setBusy(false);
      $('output').innerHTML = e.message === 'TIMEOUT'
        ? '<div class="summary bad">Превышено время выполнения (5 сек). Возможно, бесконечный цикл?</div>'
        : `<div class="summary bad">Ошибка запуска: ${esc(e.message)}</div>`;
      return;
    }
    setBusy(false);
    const reqErr = requirementErrors(code, t);
    let passed = 0;
    const rows = tests.map((tst, i) => {
      const r = results[i];
      const ok = !r.error && norm(r.stdout) === norm(tst.output);
      if (ok) passed++;
      const name = tst.open ? `Тест ${i + 1} (из примера)` : `Тест ${i + 1} (скрытый)`;
      let body = '';
      if (!ok && tst.open) {
        body = `<div class="test-b"><div><div class="lbl">Ввод</div><pre class="io">${esc(tst.input)}</pre></div>`
          + `<div><div class="lbl">Ожидалось</div><pre class="io">${esc(tst.output) || '<i>(пусто)</i>'}</pre></div>`
          + `<div><div class="lbl">Получено</div><pre class="io">${esc(r.stdout) || '<i>(пусто)</i>'}</pre></div></div>`;
      }
      if (r.error && (tst.open || !results.slice(0, i).some((x) => x.error))) body += `<pre class="err">${esc(r.error)}</pre>`;
      return `<div class="test ${ok ? 'ok' : 'bad'}"><div class="test-h">${ok ? '✅' : '❌'} ${name}</div>${body}</div>`;
    });
    let frac = passed / tests.length;
    if (reqErr.length) frac = 0;
    store.set(resKey(), frac === 1 ? 1 : Math.round(frac * 100) / 100);
    const head = reqErr.length
      ? `<div class="summary bad">Не выполнено требование: ${reqErr.map(esc).join('; ')}. Пройдено тестов: ${passed}/${tests.length}, но баллы не засчитаны.</div>`
      : passed === tests.length
        ? `<div class="summary ok">Верно! Все ${tests.length} тестов пройдены. +${fmtPts(t.points)} балла</div>`
        : `<div class="summary bad">Пройдено ${passed} из ${tests.length} тестов</div>`;
    $('output').innerHTML = head + rows.join('');
    renderNav();
    const st = store.get(resKey(), null);
    $('q-status').innerHTML = st === 1 ? '<span class="badge ok">Решено</span>' : `<span class="badge partial">Частично: ${Math.round(st * 100)}%</span>`;
  }

  async function runCustom() {
    setBusy(true);
    $('output').innerHTML = `<div class="summary info">${ready ? 'Выполняю…' : 'Python ещё загружается…'}</div>`;
    try {
      const [r] = await runPy(cm.getValue(), [$('custom-input').value]);
      $('output').innerHTML = `<div class="summary info">Вывод программы:</div><pre class="io" style="background:#f6f8f8;padding:10px;border-radius:6px;border:1px solid var(--line)">${esc(r.stdout) || '<i>(пусто)</i>'}</pre>`
        + (r.error ? `<pre class="err">${esc(r.error)}</pre>` : '');
    } catch (e) {
      $('output').innerHTML = e.message === 'TIMEOUT'
        ? '<div class="summary bad">Превышено время выполнения (5 сек). Возможно, бесконечный цикл?</div>'
        : `<div class="summary bad">Ошибка запуска: ${esc(e.message)}</div>`;
    }
    setBusy(false);
  }

  $('btn-check').onclick = check;
  $('btn-run').onclick = () => $('custom-wrap').classList.toggle('hidden');
  $('btn-run-go').onclick = runCustom;
  $('btn-reset').onclick = () => { if (confirm('Сбросить код этой задачи к начальному?')) { store.del(codeKey()); cm.setValue(task().starter); } };
  $('btn-solution').onclick = () => {
    const box = $('solution');
    if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
    if (confirm('Показать эталонное решение? Лучше сначала попробуйте решить сами 🙂')) box.classList.remove('hidden');
  };
  $('prev').onclick = () => ti > 0 && go(ti - 1);
  $('next').onclick = () => ti < DATA[vi].tasks.length - 1 && go(ti + 1);
  $('reset-variant').onclick = () => {
    if (!confirm(`Стереть весь код и результаты для «${DATA[vi].name}» и сбросить таймер?`)) return;
    DATA[vi].tasks.forEach((_, i) => { store.del(`code:${vi}:${i}`); store.del(`res:${vi}:${i}`); });
    store.del('timer:' + vi);
    ti = 0; store.set('task:' + vi, 0);
    renderAll();
  };

  // ---------- timer (per variant) ----------
  // state: {left: seconds, endAt: ms|null}
  function timerState() { return store.get('timer:' + vi, { left: EXAM_SECONDS, endAt: null }); }
  function leftNow(s) { return s.endAt ? Math.max(0, Math.round((s.endAt - Date.now()) / 1000)) : s.left; }
  function renderTimer() {
    const s = timerState();
    const left = leftNow(s);
    const h = Math.floor(left / 3600), m = Math.floor(left % 3600 / 60), sec = left % 60;
    $('timer').textContent = `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    $('timer').classList.toggle('low', left <= 600);
    $('timer-toggle').textContent = s.endAt ? 'Пауза' : left === EXAM_SECONDS ? 'Старт' : 'Продолжить';
    if (s.endAt && left === 0) { store.set('timer:' + vi, { left: 0, endAt: null }); alert('Время вышло! Посмотрите, сколько баллов набрали.'); renderTimer(); }
  }
  $('timer-toggle').onclick = () => {
    const s = timerState();
    if (s.endAt) store.set('timer:' + vi, { left: leftNow(s), endAt: null });
    else if (s.left > 0) store.set('timer:' + vi, { left: s.left, endAt: Date.now() + s.left * 1000 });
    renderTimer();
  };
  $('timer-reset').onclick = () => { store.set('timer:' + vi, { left: EXAM_SECONDS, endAt: null }); renderTimer(); };
  setInterval(renderTimer, 1000);

  renderAll();
})();
