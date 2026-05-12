// ── FACEIT Daily Stats ──────────────────────────────────────────────────────
const API_KEY = 'af2a42cc-f1b8-4ec6-a750-bb479d790396';
const BASE    = 'https://open.faceit.com/data/v4';

// ── State ───────────────────────────────────────────────────────────────────
let selectedDate = (() => { const d = new Date(); d.setHours(0,0,0,0); return d; })();
let cachedPlayer = null, cachedNick = '';
let statPeriod   = 'day';
const PERIOD_KEY = 'stat_period';

// ── Storage ─────────────────────────────────────────────────────────────────
const store = obj => new Promise(r => {
  for (let key in obj) localStorage.setItem(key, JSON.stringify(obj[key]));
  r();
});

const recall = keys => new Promise(r => {
  const res = {};
  keys.forEach(k => {
    const val = localStorage.getItem(k);
    res[k] = val ? JSON.parse(val) : undefined;
  });
  r(res);
});

// ── API ──────────────────────────────────────────────────────────────────────
async function api(path, attempt = 0) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'GET',
    headers: {
      'Authorization':  `Bearer ${API_KEY}`,
      'Accept':         'application/json',
      'Accept-Language':'en-US,en;q=0.9',
      'Cache-Control':  'no-cache',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'cross-site',
    },
    mode:        'cors',
    credentials: 'omit',
    cache:       'no-cache',
  });

  // Cloudflare challenge — retry once after a short wait
  if ((res.status === 403 || res.status === 503) && attempt < 2) {
    await new Promise(r => setTimeout(r, 1500 + attempt * 1000));
    return api(path, attempt + 1);
  }

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    if (res.status === 403) throw new Error('Cloudflare заблокировал запрос. Попробуй позже или используй прокси.');
    throw new Error(`FACEIT ${res.status}: ${txt.slice(0, 80) || res.statusText}`);
  }
  return res.json();
}
const getPlayer      = (nick, game) => api(`/players?nickname=${encodeURIComponent(nick)}&game=${game}`);
const getHistory     = (pid, game, from, to) =>
  api(`/players/${pid}/history?game=${game}&from=${from}&to=${to}&limit=30`).then(d => d.items || []);
const getMatchStats  = mid => api(`/matches/${mid}/stats`).catch(() => null);

async function getRankings(playerId, game, region, country) {
  const results = { world: null, country: null };
  try {
    const w = await api(`/rankings/games/${game}/regions/global/players/${playerId}?limit=1`);
    results.world = w?.position ?? null;
  } catch {}
  try {
    const c = await api(`/rankings/games/${game}/regions/${region}/players/${playerId}?country=${country}&limit=1`);
    results.country = c?.position ?? null;
  } catch {
    try {
      const c2 = await api(`/rankings/games/${game}/regions/${region}/players/${playerId}?limit=1`);
      if (!results.world) results.world = c2?.position ?? null;
    } catch {}
  }
  return results;
}

// Fetch last N days of history to compute play streak
async function getPlayStreak(playerId, game) {
  try {
    // Check up to 60 days back, fetch 100 matches
    const now  = Math.floor(Date.now() / 1000);
    const from = now - 60 * 86400;
    const data = await api(`/players/${playerId}/history?game=${game}&from=${from}&to=${now}&limit=100`);
    const items = data.items || [];

    // Build set of unique local dates that had at least 1 match
    const playedDays = new Set();
    items.forEach(h => {
      const ts = h.finished_at || h.started_at;
      if (ts) playedDays.add(toLocalDate(ts));
    });

    // Count consecutive days ending today (or yesterday if today has no match yet)
    const today = new Date(); today.setHours(0,0,0,0);
    let streak = 0;
    let check  = new Date(today);
    // Start check from today
    while (true) {
      const ds = toLocalDate(Math.floor(check.getTime() / 1000));
      if (playedDays.has(ds)) {
        streak++;
        check.setDate(check.getDate() - 1);
      } else {
        // Allow one gap for today if it's early in the day
        if (check.getTime() === today.getTime() && streak === 0) {
          check.setDate(check.getDate() - 1);
          continue;
        }
        break;
      }
      if (streak > 60) break;
    }
    return streak;
  } catch { return 0; }
}

// ── Date helpers ─────────────────────────────────────────────────────────────
// Wide UTC window ±14h around local day to catch all timezone edge cases
const dayBounds = d => {
  const localMidnight = Math.floor(d.getTime() / 1000);
  return { start: localMidnight - 14 * 3600, end: localMidnight + 86399 + 14 * 3600 };
};

const monthBounds = d => {
  const start = new Date(d.getFullYear(), d.getMonth(), 1);
  const end   = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59);
  return {
    start: Math.floor(start.getTime() / 1000),
    end:   Math.floor(end.getTime()   / 1000),
  };
};

const getPeriodBounds = () => statPeriod === 'month' ? monthBounds(selectedDate) : dayBounds(selectedDate);

// Converts unix timestamp → local "YYYY-MM-DD"
const toLocalDate = ts => {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};

const selectedDateStr = () => {
  const d = selectedDate;
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};

const isToday = d => { const n = new Date(); n.setHours(0,0,0,0); return d.getTime() === n.getTime(); };
const dateLabel = d => {
  if (isToday(d)) return 'Сегодня';
  const y = new Date(); y.setHours(0,0,0,0); y.setDate(y.getDate()-1);
  if (d.getTime() === y.getTime()) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day:'numeric', month:'short' });
};
const toInputVal = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const fmtTime    = () => new Date().toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' });

// ── Panel switcher ────────────────────────────────────────────────────────────
function panel(which) {
  document.getElementById('setupPanel').classList.toggle('active', which === 'setup');
  document.getElementById('statsPanel').classList.toggle('active', which === 'stats');
  document.getElementById('settingsPanel').classList.toggle('active', which === 'settings');
  document.getElementById('loading').style.display = which === 'loading' ? 'flex' : 'none';
}
const set        = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
const showError  = m => { const b = document.getElementById('errorBox'); b.style.display='block'; b.textContent=m; };
const hideError  = () => { document.getElementById('errorBox').style.display='none'; };
const syncDateNav = () => {
  set('dateMain', dateLabel(selectedDate));
  document.getElementById('nextDay').disabled = isToday(selectedDate);
  document.getElementById('datePicker').value = toInputVal(selectedDate);
};

// ── Render ────────────────────────────────────────────────────────────────────
function render({ player, matches, game, history }) {
  hideError();
  const gi = player.games?.[game];

  // ── Player card ────────────────────────────────────────────────────────────
  const av = document.getElementById('playerAvatar');
  av.src = player.avatar || 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect fill="%230d0d0f" width="48" height="48"/><text x="50%" y="55%" font-size="22" text-anchor="middle" dominant-baseline="middle" fill="%23FF5500" font-weight="bold">?</text></svg>';
  set('playerName', player.nickname);
  set('avatarLevel', gi?.skill_level ?? '?');
  set('playerElo', gi?.faceit_elo ?? '—');

  // Game tag
  set('playerGame', game.toUpperCase());

  // Country tag
  const countryEl = document.getElementById('playerCountry');
  if (player.country) {
    countryEl.textContent = player.country.toUpperCase();
    countryEl.style.display = '';
  } else {
    countryEl.style.display = 'none';
  }

  // Membership badge (premium / plus)
  const memberBadge = document.getElementById('memberBadge');
  const membership  = player.membership_type || player.membership || '';
  if (membership === 'premium') {
    memberBadge.innerHTML = '<span class="badge-premium">PREMIUM</span>';
    memberBadge.style.display = '';
  } else if (membership === 'plus' || membership === 'supporter') {
    memberBadge.innerHTML = '<span class="badge-plus">PLUS</span>';
    memberBadge.style.display = '';
  } else {
    memberBadge.style.display = 'none';
  }

  // Achievements & badges
  currentEarnedBadges = computeEarnedBadges(player, game);
  renderPlayerBadges(currentEarnedBadges);

  // Country flag icon
  const country = player.country || '';
  const flag    = country
    ? String.fromCodePoint(...[...country.toUpperCase()].map(c => 0x1F1E6 - 65 + c.charCodeAt(0)))
    : '🏳️';
  set('countryFlagIcon', flag);
  set('rankCountryLbl', country.toUpperCase() || 'Страна');

  // Rankings async
  const region = gi?.region || 'EU';
  set('rankWorld', '...'); set('rankCountry', '...');
  document.getElementById('rankWorld').className   = 'rk-val dim';
  document.getElementById('rankCountry').className = 'rk-val dim';
  getRankings(player.player_id, game, region, country).then(r => {
    const wEl = document.getElementById('rankWorld');
    const cEl = document.getElementById('rankCountry');
    wEl.textContent = r.world   != null ? '#' + r.world.toLocaleString('ru-RU')   : '—';
    cEl.textContent = r.country != null ? '#' + r.country.toLocaleString('ru-RU') : '—';
    wEl.className = 'rk-val' + (r.world   == null ? ' dim' : '');
    cEl.className = 'rk-val' + (r.country == null ? ' dim' : '');
  });

  // Streak fire (days played in a row) — async
  const fireWrap = document.getElementById('streakFireWrap');
  getPlayStreak(player.player_id, game).then(days => {
    if (days >= 1) {
      set('streakFireCount', days);
      // Fire intensity by streak length
      const fire = days >= 14 ? '🔥🔥🔥' : days >= 7 ? '🔥🔥' : '🔥';
      set('streakFireIcon', fire);
      fireWrap.style.display = '';
    } else {
      fireWrap.style.display = 'none';
    }
  });

  // Empty state
  if (matches.length === 0) {
    document.getElementById('noMatches').style.display = 'flex';
    document.getElementById('mainStats').style.display = 'none';
    set('lastUpdate', fmtTime());
    return;
  }
  document.getElementById('noMatches').style.display = 'none';
  document.getElementById('mainStats').style.display = 'block';

  // Restore active tab
  const activeTab = document.querySelector('.tab.active')?.dataset?.tab || 'overview';
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  (document.getElementById('tab-' + activeTab) || document.getElementById('tab-overview')).classList.add('active');

  // ── Aggregate ──────────────────────────────────────────────────────────────
  let wins=0, K=0, D=0, A=0, HS=0, eloDelta=0;
  let ADR=0, ADRn=0, MVP=0, FK=0, FL=0, rounds=0;
  let mk2=0, mk3=0, mk4=0, mk5=0;
  let ud=0, udn=0, ef=0, efn=0, sk=0, kk=0; // new stats
  const maps = {};

  matches.forEach(m => {
    if (m.result==='Win') wins++;
    K+=m.kills; D+=m.deaths; A+=m.assists; HS+=m.hs_pct||0;
    eloDelta+=m.elo_change||0; MVP+=m.mvp||0; FK+=m.fk||0; FL+=m.fl||0;
    rounds+=m.rounds||0; mk2+=m.mk2||0; mk3+=m.mk3||0; mk4+=m.mk4||0; mk5+=m.mk5||0;
    if (m.adr!=null){ ADR+=m.adr; ADRn++; }
    if (m.ud!=null)  { ud+=m.ud;   udn++; }
    if (m.ef!=null)  { ef+=m.ef;   efn++; }
    sk+=m.sk||0; kk+=m.kk||0;
    const mp = m.map||'?';
    if (!maps[mp]) maps[mp]={w:0,p:0};
    maps[mp].p++;
    if (m.result==='Win') maps[mp].w++;
  });

  const n     = matches.length;
  const kd    = D ? (K/D).toFixed(2) : K.toFixed(2);
  const wr    = Math.round(wins/n*100);
  const avgHS = Math.round(HS/n);

  // ── OVERVIEW ───────────────────────────────────────────────────────────────
  set('t-matches', n); set('t-wins', wins); set('t-losses', n-wins); set('t-wr', wr+'%');

  set('wr-label', `${wins}В / ${n-wins}П`);
  const fill = document.getElementById('wr-fill');
  fill.style.width = wr+'%';
  fill.style.background = wr>=60 ? 'var(--green)' : wr>=45 ? 'var(--orange)' : 'var(--red)';

  const ed = document.getElementById('eloDelta');
  ed.textContent = (eloDelta>0?'+':'')+eloDelta;
  ed.className = 'elo-delta'+(eloDelta>0?' pos':eloDelta<0?' neg':'');

  // Streak dots
  const dotsWrap = document.getElementById('streakDots');
  dotsWrap.innerHTML = '';
  matches.slice(0,10).forEach(m => {
    const d = document.createElement('div');
    d.className = 'sdot '+(m.result==='Win'?'win':'loss');
    d.textContent = m.result==='Win'?'W':'L'; d.title = m.map||'';
    dotsWrap.appendChild(d);
  });
  for (let i=matches.length; i<10; i++) {
    const d = document.createElement('div'); d.className='sdot empty'; dotsWrap.appendChild(d);
  }
  let streak=0, sType=null;
  for (const m of matches) {
    const t = m.result==='Win'?'win':'loss';
    if (!sType){sType=t;streak=1;} else if(t===sType)streak++; else break;
  }
  const sc = document.getElementById('streakChip');
  if (sType==='win')       { sc.textContent=`${streak}W 🔥`; sc.className='streak-chip ws'; }
  else if (sType==='loss') { sc.textContent=`${streak}L 💀`; sc.className='streak-chip ls'; }
  else                     { sc.textContent='—';              sc.className='streak-chip ne'; }

  // ── Highlights ─────────────────────────────────────────────────────────────
  const bK  = matches.reduce((a,b)=>b.kills>a.kills?b:a, matches[0]);
  const bKD = matches.reduce((a,b)=>{
    const ra=a.deaths?(a.kills/a.deaths):a.kills, rb=b.deaths?(b.kills/b.deaths):b.kills;
    return rb>ra?b:a;
  }, matches[0]);
  const withHS = matches.filter(m=>m.hs_pct!=null);
  const bHS = withHS.length ? withHS.reduce((a,b)=>b.hs_pct>a.hs_pct?b:a) : null;
  set('h-kills', bK.kills); set('h-kills-map', bK.map||'—');
  set('h-kd', bKD.deaths?(bKD.kills/bKD.deaths).toFixed(2):bKD.kills); set('h-kd-map', bKD.map||'—');
  set('h-hs', bHS ? bHS.hs_pct+'%' : '—'); set('h-hs-map', bHS?.map||'—');
  set('h-mvp', MVP);

  // ── COMBAT ─────────────────────────────────────────────────────────────────
  set('c-tk',K);  set('c-ak','avg '+(K/n).toFixed(1));
  set('c-td',D);  set('c-ad','avg '+(D/n).toFixed(1));
  set('c-ta',A);  set('c-aa','avg '+(A/n).toFixed(1));
  const kEl = document.getElementById('c-kd');
  kEl.textContent=kd; kEl.className='kda-num '+(parseFloat(kd)>=1?'orange':'red');
  set('c-hs','HS '+avgHS+'%');
  set('c-akill',(K/n).toFixed(1));
  set('c-adr', ADRn ? Math.round(ADR/ADRn) : '—');
  set('c-amvp',(MVP/n).toFixed(1));
  set('c-kr', rounds?(K/rounds).toFixed(2):'—');
  set('c-fk',FK); set('c-fl',FL);
  set('mk2',mk2); set('mk3',mk3); set('mk4',mk4); set('mk5',mk5);
  set('s-rounds',rounds); set('s-mvp',MVP); set('s-fk',FK); set('s-fl',FL);
  set('s-ud', udn ? Math.round(ud/udn) : '—');
  set('s-ef', efn ? Math.round(ef/efn) : '—');
  set('s-sk', sk > 0 ? sk : '—');
  set('s-kk', kk > 0 ? kk : '—');

  // ── MAPS ───────────────────────────────────────────────────────────────────
  const ml = document.getElementById('mapsList');
  ml.innerHTML = '';
  const maxP = Math.max(...Object.values(maps).map(s=>s.p));
  Object.entries(maps).sort((a,b)=>b[1].p-a[1].p).forEach(([map,s]) => {
    const wr2 = Math.round(s.w/s.p*100);
    const col = wr2>=50?'var(--green)':'var(--red)';
    const row = document.createElement('div');
    row.className = 'map-row';
    row.innerHTML = `<div class="map-name">${map}</div>
      <div class="map-track"><div class="map-fill" style="width:${Math.round(s.p/maxP*100)}%;background:${col}"></div></div>
      <div class="map-wr" style="color:${col}">${wr2}%</div>
      <div class="map-count">${s.p}м</div>`;
    ml.appendChild(row);
  });

  // ── MATCHES ─────────────────────────────────────────────────────────────────
  const list = document.getElementById('matchList');
  list.innerHTML = '';
  matches.forEach(m => {
    const isWin = m.result==='Win';
    const kdr   = m.deaths ? m.kills/m.deaths : m.kills;
    const eStr  = m.elo_change!=null ? (m.elo_change>0?'+':'')+m.elo_change : '—';
    const eCls  = m.elo_change>0?'pos':m.elo_change<0?'neg':'';
    const el    = document.createElement('div');
    el.className = `mi ${isWin?'win':'loss'}`;
    el.innerHTML = `
      <span class="mi-res">${isWin?'W':'L'}</span>
      <span class="mi-map">${m.map||'—'}${m.mvp>0?' ⭐':''}</span>
      <span class="mi-sc">${m.score||'—'}</span>
      <span class="mi-kda ${kdr>=1?'green':'red'}">${m.kills}/${m.deaths}/${m.assists}</span>
      <span class="mi-hs">${m.hs_pct!=null?m.hs_pct+'%':'—'}</span>
      <span class="mi-adr">${m.adr!=null?Math.round(m.adr):'—'}</span>
      <span class="mi-elo ${eCls}">${eStr}</span>`;
    list.appendChild(el);
  });

  set('lastUpdate', fmtTime());
}

// ── Load ──────────────────────────────────────────────────────────────────────
async function load(nickname, game) {
  panel('loading');
  hideError();
  try {
    if (!cachedPlayer || cachedNick !== nickname) {
      set('loadingText', 'Получаем профиль...');
      cachedPlayer = await getPlayer(nickname, game);
      cachedNick   = nickname;
    }
    const player = cachedPlayer;
    syncDateNav();

    const { start, end } = getPeriodBounds();
    set('loadingText', 'Загружаем историю матчей...');

    // For month: paginate to get up to 300 matches
    let histAll = [];
    if (statPeriod === 'month') {
      let offset = 0;
      const pageSize = 100;
      while (histAll.length < 300) {
        const page = await api(`/players/${player.player_id}/history?game=${game}&from=${start}&to=${end}&limit=${pageSize}&offset=${offset}`).then(d => d.items || []);
        histAll = histAll.concat(page);
        if (page.length < pageSize) break;
        offset += pageSize;
        if (offset >= 300) break;
      }
    } else {
      histAll = await api(`/players/${player.player_id}/history?game=${game}&from=${start}&to=${end}&limit=30`).then(d => d.items || []);
    }

    // Filter by period
    let history;
    if (statPeriod === 'month') {
      const y = selectedDate.getFullYear(), m = selectedDate.getMonth();
      history = histAll.filter(h => {
        const ts = h.finished_at || h.started_at;
        if (!ts) return false;
        const d2 = new Date(ts * 1000);
        return d2.getFullYear() === y && d2.getMonth() === m;
      });
    } else {
      const targetDate = selectedDateStr();
      history = histAll.filter(h => {
        const ts = h.finished_at || h.started_at;
        return ts ? toLocalDate(ts) === targetDate : false;
      });
    }

    // ── Parse match stats — PARALLEL batches of 5 for speed ──────────────────
    const BATCH = 5; // 5 parallel requests at a time
    const matches = [];

    function parseMatchStats(h, sd) {
      const elo_change = (h.elo!=null && h.elo_before!=null) ? h.elo - h.elo_before : null;
      if (!sd) return { map:'—',result:null,kills:0,deaths:0,assists:0,hs_pct:null,adr:null,score:'—',elo_change,mvp:0,fk:0,fl:0,rounds:0,mk2:0,mk3:0,mk4:0,mk5:0 };
      let ps=null, result=null, map='—', score='—';
      const round = sd.rounds?.[0];
      if (round) {
        map = round.round_stats?.Map || '—';
        for (const team of round.teams||[]) {
          for (const p of team.players||[]) {
            if (p.player_id===player.player_id) {
              ps     = p.player_stats;
              result = team.team_stats?.['Team Win']==='1' ? 'Win' : 'Loss';
            }
          }
        }
        score = (round.teams||[]).map(t=>t.team_stats?.['Final Score']||'0').join(' : ');
      }
      return {
        map, result, score, elo_change,
        kills:   parseInt(ps?.Kills||0),
        deaths:  parseInt(ps?.Deaths||0),
        assists: parseInt(ps?.Assists||0),
        hs_pct:  ps?.['Headshots %'] != null ? parseInt(ps['Headshots %'])  : null,
        adr:     ps?.['ADR']         != null ? parseFloat(ps['ADR'])        : null,
        mvp:     parseInt(ps?.MVPs||0),
        fk:      parseInt(ps?.['First Kills']||ps?.['Entry Kills']||0),
        fl:      parseInt(ps?.['Flash Kills']||0),
        rounds:  parseInt(round?.round_stats?.Rounds||0),
        mk2:     parseInt(ps?.['Double Kills']||0),
        mk3:     parseInt(ps?.['Triple Kills']||0),
        mk4:     parseInt(ps?.['Quadro Kills']||0),
        mk5:     parseInt(ps?.['Penta Kills']||0),
        // New FACEIT stats
        ud:  ps?.['Utility Damage'] != null ? parseFloat(ps['Utility Damage']) : null,
        ef:  ps?.['Enemies Flashed'] != null ? parseFloat(ps['Enemies Flashed']) : null,
        sk:  parseInt(ps?.['Sniper Kills'] || ps?.['Rifle Kills'] || 0),
        kk:  parseInt(ps?.['Knife Kills'] || 0),
      };
    }

    const total = history.length;
    let done = 0;
    // Process in batches
    for (let i = 0; i < total; i += BATCH) {
      const batch = history.slice(i, i + BATCH);
      const results = await Promise.all(
        batch.map(h => getMatchStats(h.match_id).then(sd => parseMatchStats(h, sd)))
      );
      matches.push(...results);
      done += batch.length;
      set('loadingText', `Загружено ${done}/${total} матчей...`);
    }

    panel('stats');
    document.getElementById('statsPanel').classList.add('active');
    render({ player, matches, game, history });
  } catch(err) {
    panel('stats');
    document.getElementById('statsPanel').classList.add('active');
    showError('Ошибка: ' + (err.message||String(err)));
    console.error(err);
  }
}

// ── Tabs ──────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const tc = document.getElementById('tab-'+tab.dataset.tab);
    if (tc) tc.classList.add('active');
    // Render achievements tab when opened
    if (tab.dataset.tab === 'achievements' && currentEarnedBadges.size >= 0) {
      renderAchievementsTab(currentEarnedBadges);
    }
  });
});


// ── ACHIEVEMENTS SYSTEM ──────────────────────────────────────────────────────

// Special nicknames with exclusive badges
const SPECIAL_BADGES = {
  '_heavenv_': { id: 'dev',    icon: '⚡', label: 'DEV',    cls: 'pbadge-dev',    desc: 'Разработчик расширения' },
  'cathars11s': { id: 'tester', icon: '🔬', label: 'TESTER',  cls: 'pbadge-tester', desc: 'Официальный тестер' },
};

// All badge definitions (id, icon, label, css class, description, how to earn)
const ALL_BADGES = [
  // Special (locked unless nickname matches)
  { id:'dev',    icon:'⚡', label:'DEV',       cls:'pbadge-dev',     desc:'Разработчик расширения',  special:true },
  { id:'tester', icon:'🔬', label:'TESTER',    cls:'pbadge-tester',  desc:'Официальный тестер',      special:true },
  // Membership
  { id:'premium',icon:'👑', label:'PREMIUM',   cls:'pbadge-premium', desc:'Активная подписка FACEIT Premium' },
  { id:'plus',   icon:'💜', label:'PLUS',      cls:'pbadge-plus',    desc:'Активная подписка FACEIT Plus' },
  // ELO milestones
  { id:'elo1500',icon:'🥉', label:'1500 ELO',  cls:'pbadge-elo1500', desc:'Достигнуто 1500 ELO',     eloReq:1500 },
  { id:'elo2000',icon:'🥈', label:'2000 ELO',  cls:'pbadge-elo2000', desc:'Достигнуто 2000 ELO',     eloReq:2000 },
  { id:'elo2500',icon:'🥇', label:'2500 ELO',  cls:'pbadge-elo2500', desc:'Достигнуто 2500 ELO',     eloReq:2500 },
  { id:'elo3000',icon:'💎', label:'3000 ELO',  cls:'pbadge-elo3000', desc:'Достигнуто 3000 ELO',     eloReq:3000 },
  { id:'elo3500',icon:'🔥', label:'3500 ELO',  cls:'pbadge-elo3500', desc:'Достигнуто 3500 ELO',     eloReq:3500 },
  { id:'elo4000',icon:'⚔️', label:'4000 ELO',  cls:'pbadge-elo4000', desc:'Достигнуто 4000 ELO',     eloReq:4000 },
  { id:'elo4500',icon:'🏆', label:'4500 ELO',  cls:'pbadge-elo4500', desc:'Достигнуто 4500 ELO',     eloReq:4500 },
  { id:'elo5000',icon:'👾', label:'5000 ELO',  cls:'pbadge-elo5000', desc:'Достигнуто 5000 ELO',     eloReq:5000 },
  { id:'elo5500',icon:'🌌', label:'5500 ELO',  cls:'pbadge-elo5500', desc:'Достигнуто 5500 ELO',     eloReq:5500 },
];

// Compute which badges a player has earned
function computeEarnedBadges(player, game) {
  const nick = (player.nickname || '').toLowerCase();
  const gi   = player.games?.[game];
  const elo  = gi?.faceit_elo || 0;
  const mem  = (player.memberships || []).map(m => m.toLowerCase());

  const earned = new Set();

  // Special
  if (SPECIAL_BADGES[nick]) earned.add(SPECIAL_BADGES[nick].id);

  // Membership
  if (mem.includes('premium')) earned.add('premium');
  if (mem.includes('plus') || mem.includes('supporter')) earned.add('plus');

  // ELO
  for (const b of ALL_BADGES.filter(b => b.eloReq)) {
    if (elo >= b.eloReq) earned.add(b.id);
  }

  return earned;
}

// Storage keys
const ACH_SELECTED_KEY = 'ach_selected';

async function getSelectedBadges() {
  const d = await recall([ACH_SELECTED_KEY]);
  return d[ACH_SELECTED_KEY] || [];
}

async function saveSelectedBadges(arr) {
  await store({ [ACH_SELECTED_KEY]: arr.slice(0, 2) });
}

// Render badges near player name
async function renderPlayerBadges(earnedSet) {
  const selected = await getSelectedBadges();
  const row = document.getElementById('playerBadgesRow');
  if (!row) return;
  row.innerHTML = '';

  const toShow = selected.filter(id => earnedSet.has(id));
  toShow.forEach(id => {
    const def = ALL_BADGES.find(b => b.id === id);
    if (!def) return;
    const chip = document.createElement('div');
    chip.className = `pbadge ${def.cls}`;
    chip.title = def.desc;
    chip.innerHTML = `${def.icon} ${def.label}`;
    row.appendChild(chip);
  });
}

// Render achievements tab
async function renderAchievementsTab(earnedSet) {
  const selected = await getSelectedBadges();

  async function toggle(id) {
    let sel = await getSelectedBadges();
    if (sel.includes(id)) {
      sel = sel.filter(s => s !== id);
    } else {
      if (sel.length >= 2) sel.shift(); // remove oldest
      sel.push(id);
    }
    await saveSelectedBadges(sel);
    await renderAchievementsTab(earnedSet);
    await renderPlayerBadges(earnedSet);
  }

  function renderGroup(containerId, badges) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';

    badges.forEach(def => {
      const isEarned   = earnedSet.has(def.id);
      const isSel      = selected.includes(def.id);
      const item       = document.createElement('div');
      item.className   = `ach-item ${isEarned ? 'earned' : 'locked'} ${isSel ? 'selected' : ''}`;

      item.innerHTML = `
        <div class="ach-badge-preview"><span class="pbadge ${def.cls}" style="pointer-events:none">${def.icon} ${def.label}</span></div>
        <div class="ach-info">
          <div class="ach-name">${def.label}</div>
          <div class="ach-desc">${def.desc}</div>
        </div>
        <div class="ach-status ${isEarned ? (isSel ? 'selected' : 'earned') : 'locked'}">${isEarned ? (isSel ? '✓ Активно' : 'Получено') : '🔒 Закрыто'}</div>
        <div class="ach-check">${isSel ? '✓' : ''}</div>`;

      if (isEarned) {
        item.addEventListener('click', () => toggle(def.id));
      }
      container.appendChild(item);
    });
  }

  renderGroup('achSpecial',    ALL_BADGES.filter(b => b.special));
  renderGroup('achMembership', ALL_BADGES.filter(b => b.id === 'premium' || b.id === 'plus'));
  renderGroup('achElo',        ALL_BADGES.filter(b => b.eloReq));
}

// Store earned set globally so tab can re-render
let currentEarnedBadges = new Set();

// ── NICKNAME HISTORY ──────────────────────────────────────────────────────────
const HISTORY_KEY = 'nick_history';
const MAX_HISTORY = 10;

async function getNickHistory() {
  const d = await recall([HISTORY_KEY]);
  return d[HISTORY_KEY] || [];
}

async function saveNickToHistory(nick) {
  if (!nick) return;
  let list = await getNickHistory();
  // Remove duplicate, add to front
  list = [nick, ...list.filter(n => n.toLowerCase() !== nick.toLowerCase())];
  if (list.length > MAX_HISTORY) list = list.slice(0, MAX_HISTORY);
  await store({ [HISTORY_KEY]: list });
}

async function removeNickFromHistory(nick) {
  let list = await getNickHistory();
  list = list.filter(n => n !== nick);
  await store({ [HISTORY_KEY]: list });
}

function setupNickDropdown(inputId, dropId) {
  const input = document.getElementById(inputId);
  const drop  = document.getElementById(dropId);

  async function render(filter = '') {
    const list = await getNickHistory();
    const filtered = filter
      ? list.filter(n => n.toLowerCase().includes(filter.toLowerCase()))
      : list;

    drop.innerHTML = '';
    if (!filtered.length) {
      if (filter) { drop.classList.remove('open'); return; }
      drop.innerHTML = '<div class="nick-dropdown-empty">История пуста</div>';
    } else {
      filtered.forEach(nick => {
        const item = document.createElement('div');
        item.className = 'nick-item';
        item.innerHTML = `
          <span class="nick-item-name">${nick}</span>
          <span class="nick-item-del" data-nick="${nick}" title="Удалить">×</span>`;

        // Click on name — fill input
        item.querySelector('.nick-item-name').addEventListener('click', () => {
          input.value = nick;
          drop.classList.remove('open');
          input.dispatchEvent(new Event('input'));
        });

        // Click on × — remove from history
        item.querySelector('.nick-item-del').addEventListener('click', async e => {
          e.stopPropagation();
          await removeNickFromHistory(nick);
          render(input.value);
        });

        drop.appendChild(item);
      });
    }
    drop.classList.add('open');
  }

  // Show on focus
  input.addEventListener('focus', () => render(input.value));

  // Filter on type
  input.addEventListener('input', () => render(input.value));

  // Close on outside click
  document.addEventListener('click', e => {
    if (!drop.contains(e.target) && e.target !== input) {
      drop.classList.remove('open');
    }
  });

  // Close on Escape
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') drop.classList.remove('open');
  });
}

// Init both dropdowns
setupNickDropdown('nicknameInput', 'setupNickDrop');
setupNickDropdown('sNicknameInput', 'settingsNickDrop');
setupNickDropdown('cmpInput',      'cmpNickDrop');


// ── BADGE PICKER SLIDE ────────────────────────────────────────────────────────
function renderBadgePickerSlide(earnedSet) {
  async function toggle(id) {
    let sel = await getSelectedBadges();
    if (sel.includes(id)) sel = sel.filter(s => s !== id);
    else { if (sel.length >= 2) sel.shift(); sel.push(id); }
    await saveSelectedBadges(sel);
    renderBadgePickerSlide(earnedSet);
    renderPlayerBadges(earnedSet);
  }

  function renderGroup(containerId, badges) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = '';
    getSelectedBadges().then(sel => {
      badges.forEach(def => {
        const isEarned = earnedSet.has(def.id);
        const isSel    = sel.includes(def.id);
        const item     = document.createElement('div');
        item.style.cssText = `
          display:inline-flex;align-items:center;gap:4px;
          padding:4px 10px;border-radius:20px;font-size:10px;font-weight:700;
          font-family:'Barlow',sans-serif;letter-spacing:.04em;
          border:2px solid ${isSel ? 'var(--orange)' : 'transparent'};
          cursor:${isEarned ? 'pointer' : 'default'};
          opacity:${isEarned ? '1' : '0.3'};
          filter:${isEarned ? 'none' : 'grayscale(1)'};
          box-shadow:${isSel ? '0 0 10px rgba(255,85,0,.4)' : 'none'};
          transition:all .15s;
        `;
        item.className = `pbadge ${def.cls}`;
        item.title = def.desc + (isEarned ? '' : ' (не получено)');
        item.innerHTML = `${def.icon} ${def.label}`;
        if (isEarned) {
          item.addEventListener('click', () => toggle(def.id));
          item.addEventListener('mouseenter', () => { if (!isSel) item.style.transform = 'scale(1.08)'; });
          item.addEventListener('mouseleave', () => { item.style.transform = ''; });
        }
        el.appendChild(item);
      });
    });
  }

  renderGroup('bpSpecial2',    ALL_BADGES.filter(b => b.special));
  renderGroup('bpMembership2', ALL_BADGES.filter(b => b.id === 'premium' || b.id === 'plus'));
  renderGroup('bpElo2',        ALL_BADGES.filter(b => b.eloReq));
}

// Badge slide open/close
document.getElementById('badgesBtn').addEventListener('click', () => {
  const slide = document.getElementById('badgeSlide');
  const isOpen = slide.style.display !== 'none';
  if (isOpen) {
    slide.style.display = 'none';
  } else {
    renderBadgePickerSlide(currentEarnedBadges);
    slide.style.display = 'block';
  }
});
document.getElementById('badgeSlideClose').addEventListener('click', () => {
  document.getElementById('badgeSlide').style.display = 'none';
});

// ── COMPARE ───────────────────────────────────────────────────────────────────
async function aggregateForPlayer(pid, game) {
  const { start, end } = dayBounds(selectedDate);
  const raw     = await getHistory(pid, game, start, end);
  const target  = selectedDateStr();
  const history = raw.filter(h => {
    const ts = h.finished_at || h.started_at;
    return ts ? toLocalDate(ts) === target : false;
  });

  let wins=0, K=0, D=0, A=0, HS=0, ADR=0, ADRn=0, MVP=0, eloDelta=0, rounds=0;
  const matches = [];

  for (const h of history) {
    const sd = await getMatchStats(h.match_id);
    const elo_change = (h.elo!=null && h.elo_before!=null) ? h.elo-h.elo_before : null;
    let ps=null, result=null, map='—', score='—';
    const round = sd?.rounds?.[0];
    if (round) {
      map = round.round_stats?.Map || '—';
      for (const team of round.teams||[]) {
        for (const p of team.players||[]) {
          if (p.player_id===pid) { ps=p.player_stats; result=team.team_stats?.['Team Win']==='1'?'Win':'Loss'; }
        }
      }
      score = (round.teams||[]).map(t=>t.team_stats?.['Final Score']||'0').join(' : ');
    }
    const m = {
      map, result, score, elo_change,
      kills:   parseInt(ps?.Kills||0),
      deaths:  parseInt(ps?.Deaths||0),
      assists: parseInt(ps?.Assists||0),
      hs_pct:  ps?.['Headshots %']!=null ? parseInt(ps['Headshots %']) : null,
      adr:     ps?.['ADR']!=null ? parseFloat(ps['ADR']) : null,
      mvp:     parseInt(ps?.MVPs||0),
      rounds:  parseInt(round?.round_stats?.Rounds||0),
    };
    matches.push(m);
    if (result==='Win') wins++;
    K+=m.kills; D+=m.deaths; A+=m.assists;
    HS+=m.hs_pct||0; eloDelta+=m.elo_change||0; MVP+=m.mvp||0;
    rounds+=m.rounds||0;
    if (m.adr!=null){ADR+=m.adr;ADRn++;}
  }

  const n = matches.length;
  return {
    n, wins, losses: n-wins,
    wr:     n ? Math.round(wins/n*100) : 0,
    kd:     D ? parseFloat((K/D).toFixed(2)) : K,
    avgK:   n ? parseFloat((K/n).toFixed(1)) : 0,
    avgD:   n ? parseFloat((D/n).toFixed(1)) : 0,
    avgA:   n ? parseFloat((A/n).toFixed(1)) : 0,
    hs:     n ? Math.round(HS/n) : 0,
    adr:    ADRn ? Math.round(ADR/ADRn) : null,
    mvp:    MVP, eloDelta, rounds,
    kr:     rounds ? parseFloat((K/rounds).toFixed(2)) : 0,
    matches
  };
}

function cmpVal(v1, v2, higherBetter = true) {
  if (v1 === null || v2 === null || v1 === v2) return ['equal','equal'];
  const p1wins = higherBetter ? v1 > v2 : v1 < v2;
  return p1wins ? ['better','worse'] : ['worse','better'];
}

function renderCompare(p1, s1, p2, s2, game) {
  // Player headers
  const mkHead = (elId, player, stats, cls) => {
    const gi  = player.games?.[game];
    const el  = document.getElementById(elId);
    el.innerHTML = `
      <img class="cmp-head-avatar ${cls}" src="${player.avatar||''}" onerror="this.style.display='none'">
      <div class="cmp-head-name">${player.nickname}</div>
      <div class="cmp-head-elo">${gi?.faceit_elo??'—'} ELO · Lvl ${gi?.skill_level??'?'}</div>
      <div style="font-size:10px;color:var(--dim2)">${stats.n} матч${stats.n===1?'':'ей'}</div>`;
  };
  mkHead('cmpHead1', p1, s1, 'you');
  mkHead('cmpHead2', p2, s2, 'opp');

  // Stat rows
  const rows = document.getElementById('cmpRows');
  rows.innerHTML = '';

  const stats = [
    { lbl: 'Матчей',   v1: s1.n,       v2: s2.n,       fmt: v=>v },
    { lbl: 'Побед',    v1: s1.wins,     v2: s2.wins,    fmt: v=>v },
    { lbl: 'Винрейт',  v1: s1.wr,       v2: s2.wr,      fmt: v=>v+'%' },
    { lbl: 'K/D',      v1: s1.kd,       v2: s2.kd,      fmt: v=>v },
    { lbl: 'Avg Kills',v1: s1.avgK,     v2: s2.avgK,    fmt: v=>v },
    { lbl: 'Avg Deaths',v1:s1.avgD,     v2: s2.avgD,    fmt: v=>v, hi: false },
    { lbl: 'Avg Assist',v1:s1.avgA,     v2: s2.avgA,    fmt: v=>v },
    { lbl: 'HS%',      v1: s1.hs,       v2: s2.hs,      fmt: v=>v+'%' },
    { lbl: 'ADR',      v1: s1.adr,      v2: s2.adr,     fmt: v=>v??'—' },
    { lbl: 'MVP',      v1: s1.mvp,      v2: s2.mvp,     fmt: v=>v },
    { lbl: 'ELO',      v1: s1.eloDelta, v2: s2.eloDelta,fmt: v=>(v>0?'+':'')+v },
    { lbl: 'K/Round',  v1: s1.kr,       v2: s2.kr,      fmt: v=>v },
  ];

  stats.forEach(({ lbl, v1, v2, fmt, hi=true }) => {
    const [c1, c2] = cmpVal(v1, v2, hi);
    const row = document.createElement('div');
    row.className = 'cmp-row';
    row.innerHTML = `
      <div class="cmp-val ${c1}">${fmt(v1)}</div>
      <div class="cmp-row-lbl">${lbl}</div>
      <div class="cmp-val ${c2}">${fmt(v2)}</div>`;
    rows.appendChild(row);
  });

  // Match columns
  const mkMatchCol = (colId, matches) => {
    const col = document.getElementById(colId);
    col.innerHTML = '';
    if (!matches.length) { col.innerHTML = '<div class="cmp-empty">Нет матчей</div>'; return; }
    matches.forEach(m => {
      const isWin = m.result==='Win';
      const eStr  = m.elo_change!=null?(m.elo_change>0?'+':'')+m.elo_change:'—';
      const eCls  = m.elo_change>0?'pos':m.elo_change<0?'neg':'';
      const el = document.createElement('div');
      el.className = `cmp-mi ${isWin?'win':'loss'}`;
      el.innerHTML = `
        <span class="cmp-mi-res">${isWin?'W':'L'}</span>
        <span class="cmp-mi-map">${m.map}</span>
        <span class="cmp-mi-kda">${m.kills}/${m.deaths}/${m.assists}</span>
        <span class="cmp-mi-elo ${eCls}">${eStr}</span>`;
      col.appendChild(el);
    });
  };
  mkMatchCol('cmpMatches1', s1.matches);
  mkMatchCol('cmpMatches2', s2.matches);

  document.getElementById('cmpResults').style.display = '';
}

// Compare button
document.getElementById('cmpBtn').addEventListener('click', async () => {
  const nick2 = document.getElementById('cmpInput').value.trim();
  if (!nick2) return;

  const errEl  = document.getElementById('cmpError');
  const loadEl = document.getElementById('cmpLoading');
  const resEl  = document.getElementById('cmpResults');
  errEl.style.display = 'none';
  resEl.style.display = 'none';
  loadEl.style.display = 'flex';

  try {
    const d    = await recall(['faceit_nickname','faceit_game']);
    const game = d.faceit_game || 'cs2';

    // Player 1 = already loaded (cachedPlayer)
    const p1 = cachedPlayer;
    if (!p1) throw new Error('Сначала загрузи свою статистику');

    // Player 2 = fetch by nickname
    const p2 = await getPlayer(nick2, game);

    loadEl.querySelector('span').textContent = 'Загружаем матчи обоих игроков...';

    const [s1, s2] = await Promise.all([
      aggregateForPlayer(p1.player_id, game),
      aggregateForPlayer(p2.player_id, game),
    ]);

    loadEl.style.display = 'none';
    renderCompare(p1, s1, p2, s2, game);
    await saveNickToHistory(nick2);
  } catch(err) {
    loadEl.style.display = 'none';
    errEl.style.display = '';
    errEl.textContent = 'Ошибка: ' + (err.message || String(err));
  }
});

// Allow Enter key in compare input
document.getElementById('cmpInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('cmpBtn').click();
});

const goLoad = async () => {
  const d = await recall(['faceit_nickname','faceit_game']);
  if (d.faceit_nickname) load(d.faceit_nickname, d.faceit_game||'cs2');
};
document.getElementById('prevDay').onclick = async () => {
  selectedDate = new Date(selectedDate);
  if (statPeriod === 'month') {
    selectedDate.setMonth(selectedDate.getMonth() - 1);
  } else {
    selectedDate.setDate(selectedDate.getDate() - 1);
  }
  await goLoad();
};
document.getElementById('nextDay').onclick = async () => {
  const today = new Date(); today.setHours(0,0,0,0);
  if (statPeriod === 'month') {
    const isCurrentMonth = selectedDate.getFullYear() === today.getFullYear() &&
                           selectedDate.getMonth()    === today.getMonth();
    if (!isCurrentMonth) {
      selectedDate = new Date(selectedDate);
      selectedDate.setMonth(selectedDate.getMonth() + 1);
      await goLoad();
    }
  } else {
    if (selectedDate.getTime() < today.getTime()) {
      selectedDate = new Date(selectedDate); selectedDate.setDate(selectedDate.getDate() + 1);
      await goLoad();
    }
  }
};
const picker = document.getElementById('datePicker');
document.getElementById('dateCenter').addEventListener('click', () => picker.showPicker ? picker.showPicker() : picker.click());
picker.addEventListener('change', async () => {
  if (!picker.value) return;
  const [y,m,d] = picker.value.split('-').map(Number);
  selectedDate = new Date(y, m-1, d); selectedDate.setHours(0,0,0,0);
  const today = new Date(); today.setHours(0,0,0,0);
  if (selectedDate > today) selectedDate = today;
  await goLoad();
});

// ── Settings / Save ───────────────────────────────────────────────────────────
document.getElementById('settingsBtn').addEventListener('click', async () => {
  if (document.getElementById('settingsPanel').classList.contains('active')) {
    // Already in settings — go back to stats
    const d = await recall(['faceit_nickname','faceit_game']);
    if (d.faceit_nickname) panel('stats'); else panel('setup');
  } else if (document.getElementById('statsPanel').classList.contains('active')) {
    // In stats — open settings
    const d = await recall(['faceit_nickname','faceit_game']);
    document.getElementById('sNicknameInput').value = d.faceit_nickname||'';
    document.getElementById('sGameInput').value     = d.faceit_game||'cs2';
    updatePeriodUI();
    panel('settings');
  } else {
    // In setup — just go back if configured
    const d = await recall(['faceit_nickname','faceit_game']);
    if (d.faceit_nickname) panel('stats'); else panel('setup');
  }
});

document.getElementById('saveBtn').addEventListener('click', async () => {
  const nick = document.getElementById('nicknameInput').value.trim();
  const game = document.getElementById('gameInput').value.trim() || 'cs2';
  if (!nick) { alert('Введи никнейм FACEIT'); return; }
  cachedPlayer = null; cachedNick = '';
  await store({ faceit_nickname: nick, faceit_game: game });
  await saveNickToHistory(nick);
  selectedDate = new Date(); selectedDate.setHours(0,0,0,0);
  load(nick, game);
});

document.getElementById('backToStatsBtn')?.addEventListener('click', async () => {
  const d = await recall(['faceit_nickname','faceit_game']);
  if (d.faceit_nickname) panel('stats'); else panel('setup');
});

document.getElementById('sSaveBtn')?.addEventListener('click', async () => {
  const nick = document.getElementById('sNicknameInput').value.trim();
  const game = document.getElementById('sGameInput').value.trim() || 'cs2';
  if (!nick) { alert('Введи никнейм FACEIT'); return; }
  cachedPlayer = null; cachedNick = '';
  await store({ faceit_nickname: nick, faceit_game: game });
  await saveNickToHistory(nick);
  selectedDate = new Date(); selectedDate.setHours(0,0,0,0);
  panel('stats');
  load(nick, game);
});

document.getElementById('refreshBtn').addEventListener('click', goLoad);

// ── Period selector ────────────────────────────────────────────────────────────
function updatePeriodUI() {
  const isDay = statPeriod === 'day';
  document.getElementById('periodDayBtn')?.classList.toggle('active', isDay);
  document.getElementById('periodMonthBtn')?.classList.toggle('active', !isDay);
  const txt = isDay
    ? '📅 Показываю статистику за день'
    : '📆 Показываю статистику за месяц (до 300 матчей)';
  const el = document.getElementById('periodIndicatorText');
  if (el) el.textContent = txt;
}

document.getElementById('periodDayBtn')?.addEventListener('click', async () => {
  if (statPeriod === 'day') return;
  statPeriod = 'day';
  await store({ [PERIOD_KEY]: 'day' });
  updatePeriodUI();
  selectedDate = new Date(); selectedDate.setHours(0,0,0,0);
  await goLoad();
});

document.getElementById('periodMonthBtn')?.addEventListener('click', async () => {
  if (statPeriod === 'month') return;
  statPeriod = 'month';
  await store({ [PERIOD_KEY]: 'month' });
  updatePeriodUI();
  selectedDate = new Date(); selectedDate.setHours(0,0,0,0);
  await goLoad();
});

// ── Init ──────────────────────────────────────────────────────────────────────
(async () => {
  await checkPinLock();
  const d = await recall(['faceit_nickname','faceit_game', PERIOD_KEY]);
  if (d[PERIOD_KEY]) statPeriod = d[PERIOD_KEY];
  updatePeriodUI();
  if (d.faceit_nickname) {
    load(d.faceit_nickname, d.faceit_game||'cs2');
  } else {
    panel('setup');
  }
})();
