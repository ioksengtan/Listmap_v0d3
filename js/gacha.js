(function () {
  'use strict';

  var STORAGE_KEY = 'listmap_gachapon_collected_v1';
  var DATA_URL = 'data/gacha-itineraries.json';
  var CAPSULE_SPOTS = [
    [108, 150], [140, 142], [172, 150],
    [96, 168], [124, 164], [156, 164], [184, 168],
    [112, 182], [140, 178], [168, 182], [140, 158]
  ];

  var state = {
    data: null,
    machine: 'all',
    lastId: '',
    current: null,
    collected: [],
    muted: false,
    spinning: false,
    audio: null
  };

  function $(id) { return document.getElementById(id); }

  function loadCollected() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(function (id) { return typeof id === 'string'; }) : [];
    } catch (e) {
      return [];
    }
  }

  function saveCollected() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.collected));
  }

  function machineById(id) {
    return (state.data.machines || []).find(function (machine) { return machine.id === id; });
  }

  function pool() {
    var items = state.data.itineraries || [];
    if (state.machine === 'all') return items.slice();
    return items.filter(function (item) { return item.machine === state.machine; });
  }

  function pickItem() {
    var items = pool();
    if (!items.length) return null;
    var choices = items.filter(function (item) { return item.id !== state.lastId; });
    if (!choices.length) choices = items;
    return choices[Math.floor(Math.random() * choices.length)];
  }

  function ensureAudio() {
    if (state.muted) return null;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!state.audio) state.audio = new Ctx();
    if (state.audio.state === 'suspended') state.audio.resume();
    return state.audio;
  }

  function clickNoise(duration, freq, gainValue) {
    var ctx = ensureAudio();
    if (!ctx) return;
    var buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    var src = ctx.createBufferSource();
    var filter = ctx.createBiquadFilter();
    var gain = ctx.createGain();
    src.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    gain.gain.value = gainValue;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  }

  function playSpinSound() {
    var ctx = ensureAudio();
    if (!ctx) return;
    var start = ctx.currentTime;
    for (var i = 0; i < 10; i += 1) {
      (function (index) {
        setTimeout(function () { clickNoise(0.05, 900 + index * 40, 0.08); }, index * 70);
      }(i));
    }
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(180, start);
    osc.frequency.linearRampToValueAtTime(90, start + 0.7);
    gain.gain.setValueAtTime(0.03, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.75);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.76);
  }

  function playPopSound() {
    var ctx = ensureAudio();
    if (!ctx) return;
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(720, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  }

  function renderCapsules() {
    var group = $('gacha-capsules');
    var items = pool();
    group.innerHTML = '';
    CAPSULE_SPOTS.forEach(function (spot, index) {
      var item = items[index % items.length];
      var top = item ? item.shellTop : '#B5523A';
      var bottom = item ? item.shellBottom : '#F3E2C8';
      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'gacha-capsule');
      g.setAttribute('transform', 'translate(' + spot[0] + ' ' + spot[1] + ')');
      g.innerHTML = '<circle r="11" fill="' + bottom + '"/><path d="M-11 0 A11 11 0 0 1 11 0 Z" fill="' + top + '"/><circle r="11" fill="none" stroke="#fff" stroke-opacity=".45"/>';
      group.appendChild(g);
    });
  }

  function renderMachineTabs() {
    var wrap = $('gacha-machines');
    wrap.innerHTML = '';
    state.data.machines.forEach(function (machine) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gacha-machine-tab' + (machine.id === state.machine ? ' is-active' : '');
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', machine.id === state.machine ? 'true' : 'false');
      btn.dataset.machine = machine.id;
      btn.textContent = machine.name;
      btn.addEventListener('click', function () { setMachine(machine.id); });
      wrap.appendChild(btn);
    });
  }

  function setMachine(id) {
    if (state.spinning) return;
    state.machine = id;
    document.body.dataset.machine = id;
    var machine = machineById(id);
    $('gacha-machine-lead').textContent = machine ? machine.lead : '';
    renderMachineTabs();
    renderCapsules();
  }

  function fillTicket(item) {
    var machine = machineById(item.machine);
    $('gacha-ticket-code').textContent = item.code;
    $('gacha-ticket-machine').textContent = machine ? machine.name : item.machine;
    $('gacha-ticket-area').textContent = item.area;
    $('gacha-ticket-title').textContent = item.title;
    $('gacha-ticket-highlight').textContent = item.highlight;
    $('gacha-ticket-duration').textContent = item.duration;
    $('gacha-ticket-pace').textContent = item.pace;
    $('gacha-ticket-tip').textContent = item.tip;
    var stops = $('gacha-ticket-stops');
    stops.innerHTML = '';
    item.stops.forEach(function (stop, index) {
      var li = document.createElement('li');
      li.dataset.step = String(index + 1);
      var name = document.createElement('strong');
      name.textContent = stop.name;
      var note = document.createElement('span');
      note.textContent = stop.note;
      li.appendChild(name);
      li.appendChild(note);
      stops.appendChild(li);
    });
    var link = $('gacha-story-link');
    link.href = 'stories/' + item.storyId + '.html';
    link.textContent = '打開〈' + item.storyTitle + '〉';
    $('gacha-collect').textContent = state.collected.indexOf(item.id) === -1 ? '收藏這張行程籤' : '已收藏這張行程籤';
    $('gacha-ticket').hidden = false;
    $('gacha-ticket').dataset.itemId = item.id;
  }

  function updateCount() {
    var total = (state.data.itineraries || []).length;
    var n = state.collected.length;
    $('gacha-box-count').textContent = n + '/' + total;
    $('gacha-progress-label').textContent = '已收藏 ' + n + ' / ' + total;
    $('gacha-progress-bar').style.width = (total ? (n / total) * 100 : 0) + '%';
  }

  function renderCollection(filter) {
    var list = $('gacha-collection-list');
    var filters = $('gacha-filters');
    filters.innerHTML = '';
    state.data.machines.forEach(function (machine) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gacha-filter' + ((filter || 'all') === machine.id ? ' is-active' : '');
      btn.dataset.machine = machine.id;
      btn.textContent = machine.name;
      btn.addEventListener('click', function () { renderCollection(machine.id); });
      filters.appendChild(btn);
    });
    list.innerHTML = '';
    state.data.itineraries.forEach(function (item) {
      if (filter && filter !== 'all' && item.machine !== filter) return;
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      var owned = state.collected.indexOf(item.id) !== -1;
      btn.dataset.itemId = item.id;
      if (owned) {
        btn.textContent = item.code + ' ' + item.title;
        btn.addEventListener('click', function () {
          state.current = item;
          fillTicket(item);
          closeBox();
          $('gacha-ticket').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      } else {
        btn.textContent = item.code + ' ？ 待解鎖';
        btn.disabled = true;
      }
      li.appendChild(btn);
      list.appendChild(li);
    });
    updateCount();
  }

  function openBox() {
    renderCollection('all');
    $('gacha-overlay').hidden = false;
  }

  function closeBox() {
    $('gacha-overlay').hidden = true;
  }

  function finishDraw(item) {
    state.current = item;
    state.lastId = item.id;
    var drop = $('gacha-drop');
    var ball = $('gacha-drop-ball');
    ball.style.background = 'linear-gradient(' + item.shellTop + ' 50%, ' + item.shellBottom + ' 50%)';
    drop.hidden = false;
    playPopSound();
    setTimeout(function () {
      drop.hidden = true;
      fillTicket(item);
      state.spinning = false;
      $('gacha-spin').disabled = false;
      document.body.dataset.drawn = item.id;
    }, 560);
  }

  function spin() {
    if (state.spinning || !state.data) return;
    var item = pickItem();
    if (!item) return;
    state.spinning = true;
    $('gacha-spin').disabled = true;
    $('gacha-ticket').hidden = true;
    document.body.dataset.drawn = '';
    var machine = $('gacha-machine');
    machine.classList.add('is-shaking', 'is-spinning');
    playSpinSound();
    setTimeout(function () {
      machine.classList.remove('is-shaking', 'is-spinning');
      finishDraw(item);
    }, 860);
  }

  function collectCurrent() {
    if (!state.current) return;
    if (state.collected.indexOf(state.current.id) === -1) {
      state.collected.push(state.current.id);
      saveCollected();
    }
    fillTicket(state.current);
    updateCount();
  }

  function bind() {
    $('gacha-spin').addEventListener('click', spin);
    $('gacha-knob-hit').addEventListener('click', spin);
    $('gacha-again').addEventListener('click', spin);
    $('gacha-collect').addEventListener('click', collectCurrent);
    $('gacha-box-open').addEventListener('click', openBox);
    $('gacha-box-close').addEventListener('click', closeBox);
    $('gacha-overlay').addEventListener('click', function (event) {
      if (event.target === $('gacha-overlay')) closeBox();
    });
    $('gacha-mute').addEventListener('click', function () {
      state.muted = !state.muted;
      $('gacha-mute').setAttribute('aria-pressed', state.muted ? 'true' : 'false');
      $('gacha-mute').textContent = state.muted ? '靜音' : '音效開';
    });
  }

  fetch(DATA_URL).then(function (res) {
    if (!res.ok) throw new Error('gacha data missing');
    return res.json();
  }).then(function (data) {
    state.data = data;
    state.collected = loadCollected();
    bind();
    setMachine('all');
    updateCount();
    document.body.dataset.ready = 'true';
  }).catch(function (err) {
    $('gacha-machine-lead').textContent = '行程資料讀取失敗，請重新整理。';
    console.error(err);
  });
}());
