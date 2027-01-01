(async () => {
  self.KV77?.();
  self.KV78?.();

  const D = document;
  const $ = Math;
  const now = Date.now;
  const INF = Infinity;
  const ASSETS = '/assets/';

  // --- Arayüz (UI) ---
  const panel = D.createElement('div');
  panel.style.cssText =
    'position:fixed;top:12vh;left:10px;background:rgba(17,34,51,.92);color:#fff;' +
    'font:12px/1.4 monospace;padding:4px;border:1px solid #357;border-radius:4px;z-index:999999;touch-action:none';
  panel.onpointerdown = (e) => e.stopPropagation();
  D.body.appendChild(panel);

  const mk = (tag, text = '') => {
    const el = D.createElement(tag);
    el.textContent = text;
    panel.appendChild(el);
    return el;
  };

  const infoEl = mk('div', 'Yükleniyor...');
  infoEl.style.cssText = 'cursor:move;padding:2px 4px;background:#1a334d;margin-bottom:2px;user-select:none';
  const statusEl = mk('div', 'Hazır');
  const canvas = mk('canvas');
  canvas.width = 260;
  canvas.height = 155;
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');

  // Paneli sürükleme
  let drag = null;
  infoEl.onpointerdown = (e) => {
    e.stopPropagation();
    const r = panel.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    infoEl.setPointerCapture(e.pointerId);
  };
  infoEl.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    panel.style.left = `${e.clientX - drag.dx}px`;
    panel.style.top = `${e.clientY - drag.dy}px`;
  };
  infoEl.onpointerup = infoEl.onpointercancel = (e) => {
    if (drag && e.pointerId === drag.id) drag = null;
  };

  const btnRow = mk('div');
  btnRow.style.cssText = 'display:flex;gap:4px;margin-top:4px';
  const addBtn = (label, fn) => {
    const b = D.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:3px 7px;cursor:pointer';
    b.onpointerup = (e) => e.isTrusted && fn();
    btnRow.appendChild(b);
    return b;
  };

  // --- Durum Değişkenleri ---
  let bridge, proto, origDots, hookedDots, timer;
  let mapName, W = 0, H = 0, pos = [0, 0], hud;
  let route = [], metins = [], mobs = [];
  let targetId = null, moveState = null, clickedId = null, exploreTarget = null;
  let running = 0, tickTime = 0, nextActionTime = 0, destroyed = 0;
  const blacklist = new Map();
  const visited = new Map();
  const HOOK_KEY = 'minimapDots';

  const setStatus = (s) => (statusEl.textContent = s);
  const player = () => bridge.opts.player;
  const dist = ([x1, z1], [x2, z2]) => $.hypot(x1 - x2, z1 - z2);
  const entPos = ({ entity: { x, z } }) => [x, z];
  const entId = (v) => v.entity.handle;
  const isAlive = (v) => bridge.isActorAlive(entId(v));
  const stopAttack = () => (player().attackRequested = false);
  const stopAll = () => (player().stop(), stopAttack());

  const halt = (msg = '') => {
    running = 0;
    moveState = clickedId = null;
    if (bridge) stopAll();
    setStatus(msg);
  };

  const isSafe = (h = hud?.get?.()) =>
    !D.hidden &&
    bridge.conn?.isOpen &&
    player().isAlive &&
    h?.hp > h?.maxHp / 4 &&
    !/captcha|bot korumas|robot olmad/i.test(D.body.innerText);

  // Mob itmesi (isPhysicsPushing) kilit sayılmaz -> takılmayı önler
  const isLocked = (p = player()) =>
    p.inputLocked || p.instantStunned || p.affectStunned || p.fishingLocked;

  const isWalkable = ([x, z], t = player().terrain, h = t.heightAt(x, z)) =>
    $.abs(x) + 1 < W / 2 &&
    $.abs(z) + 1 < H / 2 &&
    isFinite(h) &&
    t.waterHeightAt(x, z) == null &&
    !t.isBlockedForWalker(x, z, h);

  const edgeCost = (a, b, goal = b, obstacles = []) => {
    let c = dist(a, b);
    const steps = $.ceil(c * 2);
    for (let i = 1; i <= steps; i++) {
      const pt = [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps];
      if (!isWalkable(pt)) return INF;
      if (dist(goal, pt) > 4) {
        for (const m of obstacles) c += $.max(0, 3 - dist(m, pt)) * 0.35;
      }
    }
    return c;
  };

  const nonMetinMobs = () => mobs.filter((v) => !v.metin && isAlive(v)).map(entPos);

  const findPath = (goal) => {
    const obs = nonMetinMobs();
    const open = [[pos, [], 0]];
    const seen = new Map();
    const deadline = now() + 80;

    while (open.length && now() < deadline) {
      open.sort((a, b) => b[2] - a[2] + dist(b[0], goal) - dist(a[0], goal));
      const [cur, path, cost] = open.pop();
      if (cur === goal) return path;

      const direct = edgeCost(cur, goal, goal, obs);
      if (direct < INF) open.push([goal, [...path, goal], cost + direct]);

      for (const dx of [-4, 0, 4]) {
        for (const dz of [-4, 0, 4]) {
          if (!dx && !dz) continue;
          const next = [cur[0] + dx, cur[1] + dz];
          const key = next.toString();
          const nextCost = cost + edgeCost(cur, next, goal, obs);
          if (nextCost < (seen.get(key) ?? INF)) {
            seen.set(key, nextCost);
            open.push([next, [...path, next], nextCost]);
          }
        }
      }
    }
    throw new Error('Yol');
  };

  const stepRoute = () => {
    while (route[0] && dist(pos, route[0]) < 1.5) route.shift();
    const [next] = route;
    moveState =
      next && isSafe() && !isLocked() && edgeCost(pos, next) < INF
        ? (stopAttack(), player().clickGround(...next), { q: next, a: pos, t: 0, r: tickTime })
        : null;
  };

  const goTo = (goal) => {
    route = findPath(goal);
    stepRoute();
  };

  const approachPoint = (v) => {
    const ep = entPos(v);
    const k = $.min(1, 2 / dist(pos, ep));
    targetId = entId(v);
    return [ep[0] + (pos[0] - ep[0]) * k, ep[1] + (pos[1] - ep[1]) * k];
  };

  const explore = () => {
    let best = null, bestDist = INF;
    for (let ix = (-W / 64) | 0; ix < W / 64; ix++) {
      for (let iz = (-H / 64) | 0; iz < H / 64; iz++) {
        const pt = [32 * ix, 32 * iz];
        const d = dist(pos, pt);
        if (d > 5 && d < bestDist && !(visited.get(pt.toString()) > tickTime) && isWalkable(pt)) {
          best = pt;
          bestDist = d;
        }
      }
    }
    if (best) goTo((exploreTarget = best));
    else visited.clear();
  };

  const skipTarget = (reason = 'Yol') => {
    if (targetId != null) blacklist.set(targetId, tickTime + 12e3);
    else if (exploreTarget) visited.set(exploreTarget.toString(), tickTime + 6e4);
    stopAll();
    targetId = moveState = clickedId = exploreTarget = null;
    nextActionTime = tickTime;
    setStatus(reason);
  };

  const selectTarget = () => {
    const pick = bridge.pickable(targetId);
    const eng = bridge.opts.engine;
    const gameCanvas = eng.gpu.canvas;
    const rect = gameCanvas.getBoundingClientRect();
    const vp = eng.camera.viewProj;

    if (!pick || !bridge.isLocallyAttackable(targetId)) return skipTarget('Hedef yok');

    const [px, py, pz] = pick.defending?.[0]?.spheres?.[0]?.current || [pick.x, pick.y + 0.5, pick.z];
    const proj = (idx) => vp[idx] * px + vp[idx + 4] * py + vp[idx + 8] * pz + vp[idx + 12];
    const w = proj(3);
    const sx = rect.x + (1 + proj(0) / w) * (rect.width / 2);
    const sy = rect.y + (1 - proj(1) / w) * (rect.height / 2);
    const el = w > 0 ? D.elementFromPoint(sx, sy) : null;

    if (!canvas.hidden && panel.contains(el)) return toggleHide(true);
    if (el === gameCanvas) {
      player().onClickIntercept(sx, sy, 'touch');
      clickedId = targetId;
      nextActionTime = tickTime + 800;
    } else {
      skipTarget('Görünmüyor');
    }
  };

  const toggleHide = (hide) => {
    canvas.hidden = hide;
    infoEl.style.display = hide ? 'none' : '';
    canvas.style.display = hide ? 'none' : 'block';
  };

  const unhook = () => {
    if (proto && proto[HOOK_KEY] === hookedDots) proto[HOOK_KEY] = origDots;
  };

  self.KV78 = () => {
    destroyed = 1;
    halt();
    clearInterval(timer);
    unhook();
    panel.remove();
  };

  addBtn('Başlat', () => {
    if (bridge && isSafe()) {
      halt();
      running = 1;
      blacklist.clear();
      targetId = null;
      nextActionTime = 0;
    }
  });
  addBtn('Dur', () => halt('Durduruldu'));
  addBtn('Kapat', () => self.KV78());
  addBtn('Gizle', () => toggleHide(!canvas.hidden));

  // --- Otomatik Modül Bulucu ---
  const findAsset = (rx, fallback = null) => {
    const urls = [
      ...performance.getEntriesByType('resource').map((r) => r.name),
      ...[...D.querySelectorAll('script[src],link[href]')].map((el) => el.src || el.href),
    ];
    const hit = urls.find((u) => rx.test(u));
    return hit ? new URL(hit, location.href).pathname : fallback;
  };

  try {
    const hudUrl = findAsset(/\/assets\/game-hud-[^/]+\.js/, ASSETS + 'game-hud-B37xImto.js');
    const hudMod = await import(hudUrl);
    hud = hudMod._ || Object.values(hudMod).find((v) => typeof v?.get === 'function' && v.get()?.hp >= 0);

    let wbUrl = findAsset(/\/assets\/world-bridge-[^/]+\.js/);
    if (!wbUrl) {
      const gameUrl = findAsset(/\/assets\/game-(?!hud|guide)[^/]+\.js/, ASSETS + 'game-DeTqunLQ.js');
      const txt = await (await fetch(gameUrl)).text();
      const m = txt.match(/world-bridge-[\w-]+\.js/);
      wbUrl = ASSETS + (m ? m[0] : 'world-bridge-Bsn8QZuf.js');
    }

    const wbMod = await import(wbUrl);
    proto = Object.values(wbMod).find((v) => v?.prototype?.[HOOK_KEY])?.prototype;

    if (!hud || !proto) throw new Error('Modül bulunamadı');
    if (destroyed) return;

    origDots = proto[HOOK_KEY];
    proto[HOOK_KEY] = hookedDots = function (...args) {
      if (this.opts?.player) {
        bridge = this;
        unhook();
      }
      return origDots.apply(this, args);
    };

    // --- Ana Döngü ---
    timer = setInterval(() => {
      if (!bridge) return;
      try {
        tickTime = now();
        const p = player();
        const curMap = bridge.opts.mapName();
        const stats = hud.get();
        pos = [p.pos[0], p.pos[2]];

        if (mapName !== curMap) {
          halt();
          mapName = curMap;
          targetId = exploreTarget = null;
          W = H = 0;
          blacklist.clear();
          visited.clear();
          fetch(`${ASSETS}maps/${curMap.split(/@|__/)[0]}/map.json`)
            .then((r) => r.json())
            .then((j) => {
              if (mapName === curMap) {
                W = j.size_x * j.tile_m;
                H = j.size_y * j.tile_m;
              }
            })
            .catch(() => {});
        }

        mobs = bridge.huntView().monsters;
        const allMetins = mobs.filter((v) => v.metin);
        metins = allMetins
          .filter((v) => isAlive(v) && !(blacklist.get(entId(v)) > tickTime))
          .sort((u, v) => dist(pos, entPos(u)) - dist(pos, entPos(v)));

        infoEl.textContent = `${mapName} | HP:${stats.hp} | M:${metins.length}/${allMetins.length} | N:${mobs.length}`;

        if (!canvas.hidden) {
          canvas.width = 260;
          for (const { metin, entity: { x, z } } of mobs) {
            ctx.fillStyle = metin ? '#fc3' : '#e65';
            ctx.fillRect(x - pos[0] + 130, z - pos[1] + 77, 4, 4);
          }
          ctx.fillStyle = '#fff';
          ctx.fillRect(128, 75, 4, 4);
        }

        if (!running) return;
        if (!isSafe(stats)) return halt('Durduruldu');

        let target = targetId != null && bridge.huntEntity(targetId);
        if (targetId != null && !(target && isAlive(target))) {
          stopAttack();
          targetId = moveState = clickedId = exploreTarget = target = null;
          nextActionTime = tickTime;
        }

        if (!(W * H && p.terrain?.waterHeightAt)) return setStatus('Harita bekleniyor');
        if (isLocked(p)) {
          nextActionTime = tickTime;
          if (moveState) moveState.l = 1;
          return setStatus('Kilitli');
        }

        const selHandle = bridge.selectedAttackTargetHandle();
        const attacking = p.isAttacking || p.isUsingSkill;
        const hitting = target && selHandle === targetId && attacking;

        if (!hitting && !isWalkable(pos)) return halt('Su / Engel');
        if (hitting || (!target && metins[0])) moveState = null;

        visited.set(pos.map((v) => $.round(v / 32) * 32).toString(), INF);

        if (moveState) {
          const q = moveState.q;
          const d = dist(pos, q);
          if (d < 1.5) {
            route.shift();
            stepRoute();
          } else {
            if (dist(moveState.a, q) - d > 0.7) {
              moveState.a = pos;
              moveState.t = 0;
            } else if (++moveState.t > 24) {
              return skipTarget('Takıldı');
            }
            // Rota yenileme aralığı 1200ms (mob ortasında titremeyi azaltır)
            if (moveState.l || tickTime - moveState.r >= 1200) {
              moveState.l = 0;
              moveState.r = tickTime;
              if ((!target || dist(pos, entPos(target)) > 4) && nonMetinMobs().some((m) => dist(pos, m) < 8 && dist(m, q) < d)) {
                try {
                  const newRoute = findPath(route.at(-1));
                  if (dist(newRoute[0], q) > 2) {
                    route = newRoute;
                    return stepRoute();
                  }
                } catch {}
              }
              if (edgeCost(pos, q) < INF) p.clickGround(...q);
              else moveState = null;
            }
          }
        }

        if (moveState || tickTime < nextActionTime) return;
        if (!target) return metins[0] ? goTo(approachPoint(metins[0])) : explore();
        if (!hitting && dist(pos, entPos(target)) > 4) return goTo(approachPoint(target));
        if (selHandle !== targetId) return clickedId === targetId ? skipTarget('Seçilemedi') : selectTarget();

        const fightBtn = D.querySelector('[data-mobile-control=fight]');
        if (!fightBtn || fightBtn.hidden) halt('Atak tuşu yok');
        else {
          if (!attacking) fightBtn.click();
          setStatus(target.name || 'Saldırıyor');
        }
      } catch (err) {
        if (err.message === 'Yol') skipTarget('Yol yok');
        else halt(err.message || String(err));
      }
    }, 250);
  } catch (err) {
    setStatus(err.message || String(err));
  }
})();
