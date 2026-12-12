// ============================================================
// easteregg-troll.js — Easter egg CACHÉ : « Le Troll Souffleur »
// Déclenché par un clic sur le LOGO DU SYSTÈME DE JEU (le logo D&D de la
// section « Système de jeu », onglet Réglages) — et uniquement sur lui.
// Volontairement non documenté (ni site, ni messages Discord).
// © 2026 Soruta.
// ============================================================

import { MOD } from "./const.js";

// L'easter egg est-il activé ? (réglage "trollEgg", coché par défaut). Vérifié à
// chaque clic → l'interrupteur agit immédiatement, sans rechargement.
const _trollEggActif = () => {
  try { return globalThis.game?.settings?.get(MOD, "trollEgg") !== false; }
  catch { return true; }
};

export function TrollEggHooks() {
  // Un clic sur le logo du système de jeu (D&D) lance le mini-jeu.
  document.addEventListener("click", _trollEggOnClick, true);
}

// Cible EXCLUSIVE : l'image du logo du système de jeu actif, c.-à-d. une
// image servie depuis « systems/<id du système>/… » (ex. systems/dnd5e/…).
// C'est le logo D&D de la section « Système de jeu » des Réglages — aucune
// autre image de cette zone n'est servie depuis /systems/, donc lui seul
// déclenche l'easter egg (pas le logo Foundry, pas les logos de modules).
function _trollEggCibleLogo(el) {
  if (!el || !el.closest) return null;
  const sysId = (globalThis.game?.system?.id || "").toLowerCase();
  const estSrcSysteme = (s) => {
    s = (s || "").toLowerCase();
    return (sysId && s.includes(`systems/${sysId}/`)) || /\/systems\//.test(s);
  };
  // 1) l'image <img> du logo système (cas normal des Réglages).
  const img = el.closest("img");
  if (img && estSrcSysteme((img.getAttribute("src") || "") + " " + (img.currentSrc || ""))) return img;
  // 2) repli : l'élément (ou un ancêtre très proche) dont le background-image
  //    pointe vers /systems/ — même logo, rendu en CSS plutôt qu'en <img>.
  let node = el;
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    try {
      const bg = getComputedStyle(node).backgroundImage || "";
      if (bg && bg !== "none" && estSrcSysteme(bg)) return node;
    } catch (e) { /* ignore */ }
  }
  return null;
}

function _trollEggOnClick(ev) {
  const t = ev.target;
  if (!t || !t.closest) return;
  if (!_trollEggActif()) return;
  // Jamais depuis une fiche, un sélecteur de fichier, une config de jeton…
  // (changer le portrait/jeton d'un perso ne doit PAS déclencher l'easter egg,
  // même si l'image par défaut est servie depuis /systems/).
  if (t.closest(".sheet, .filepicker, .file-picker, .fp-browser, .filepicker-app, .token-sheet")) return;
  // Uniquement dans le panneau Réglages de la barre latérale (là où se trouve le
  // logo du système de jeu) — les fiches/sélecteurs sont dans d'autres fenêtres.
  if (!t.closest('#settings, section#settings, section.settings, [data-tab="settings"], .settings-sidebar')) return;
  if (!_trollEggCibleLogo(t)) return;
  ev.preventDefault();
  ev.stopPropagation();
  try { lancerTrollGame(); } catch (e) { console.error("[Troll] ", e); }
}

// Le mini-jeu fourni, encapsulé : l'IIFE ci-dessous s'exécute à chaque appel.
function lancerTrollGame() {
/* =====================================================================
   MINI-JEU « LE TROLL SOUFFLEUR » — à coller dans la console de Foundry
   (ou dans une macro de type Script).
   Échap ou __trollGame.stop() pour tout annuler à n'importe quel moment.
   ===================================================================== */
(() => {
  if (window.__trollGame) window.__trollGame.stop();
  // Coupe les anciens scripts (gravité des icônes, chute de la carte) s'ils tournent encore :
  // sinon les icônes sont déjà par terre au départ et y retournent à la fin.
  if (window.__gravity) window.__gravity.stop();
  if (window.__trollDrop) window.__trollDrop.stop();

  // ====== RÉGLAGES ======
  const CFG = {
    GREEN: '#00b140',     // fond « chroma key »
    HITS_TO_WIN: 12,      // nombre de touches pour gagner (= nombre de cœurs)
    SIZE_AT: 5,           // à partir de cette touche, le troll rétrécit / grandit
    BLOW_EVERY: 3,        // il riposte avec un souffle toutes les N touches
    SPEED_START: 150,     // vitesse max de déplacement au début (px / seconde)
    SPEED_END: 420,       // vitesse max au dernier cœur (px / seconde)
    MIN_SCALE: 0.35,      // taille du troll au dernier cœur (1 = taille normale)
    GRAVITY: 0.6,         // px / frame²
    BOUNCE: 0.45,         // restitution au rebond
    FRICTION: 0.96,       // frottement au sol
    WIND_SPEED: 30,       // vitesse max des icônes emportées par le souffle (px / frame)
    MAX_ICONS: 150,       // limite pour garder de bonnes perfs
    TYPE_SPEED: 22,       // ms par lettre pour le texte du guide
  };

  // ====== RÉPLIQUES DU TROLL ======
  // C'est le cœur du jeu : ajoute / modifie tes répliques ici.
  const LINES = {
    // provocations régulières pendant le combat (tirées au hasard, sans répétition)
    taunt: [
      "C'est tout ce que t'as ?",
      "Même un gobelin vise mieux que toi !",
      "Tu lances comme un barde bourré.",
      "J'ai mangé des paladins plus coriaces.",
      "Lance, lance… je bâille.",
      "1 naturel ! Ha ha ha !",
      "Tes joueurs te regardent, tu sais.",
      "Ta hotbar avait un goût de poussière.",
      "Allez, jette pour l'initiative, minus !",
      "Je pourrais faire une sieste, là.",
      "T'as l'air plus débile qu'un Nazgûl en tongs.",
      "Change rien !",
      "Nnuuuuulllooossss !",
      "Oh le tocard !",
      "T'es une quiche, sérieux.",
      "Allô ? Y'a quelqu'un aux commandes ?",
      "T'es payé à l'heure ou quoi ?",
      "Bouge-toi, j'ai pas toute la nuit !",
      "C'est ça, ton build ? Sérieux ?",
      "Même ton d20 a honte de toi.",
      "Oh là là, le boulet…",
      "T'as les bras en mousse ?",
      "C'est quoi ce lancer de crêpe ?",
      "T'es plus mou qu'un flan.",
      "Même un cube gélatineux bouge plus vite.",
      "Bon, on se le fait ce combat ou quoi ?",
      "Ma grand-mère lance mieux, et elle a 400 ans.",
      "Retourne jouer à Mario Kart.",
    ],
    // quand une icône lancée touche le sol sans l'atteindre
    miss: [
      "Raté ! T'as le désavantage ou quoi ?",
      "Même pas proche !",
      "Le sol te remercie.",
      "Woosh ! Dans le vide !",
      "Tu visais la lune ?",
      "Remboursez !",
      "Change rien !",
      "Nnuuuuulllooossss !",
      "Bah alors ?!",
      "Hahaha ! Ça c'était nul !",
      "Loupé, gros nul !",
      "T'es bigleux ou quoi ?",
      "Mets tes lunettes !",
      "Tu vises comme un pied.",
      "Même pas peur !",
      "Encore raté, quelle surprise.",
    ],
    // quand il ramasse une icône (pas à chaque fois)
    grab: [
      "Oh, il ramasse un truc. J'ai trop peur.",
      "Vas-y, lance-la, pour voir !",
      "Tu vas faire quoi avec ça ?",
      "Ouh là, attention, il est armé…",
      "Repose ça, tu vas te faire mal.",
    ],
    // une réplique par touche, dans l'ordre : de plus en plus paniqué
    hit: [
      "Aïe ! Coup de bol !",
      "Ça chatouille, c'est tout.",
      "Pff, même pas mal.",
      "T'as été entraîné par Delrean ?",
      "Ouille ! Bon, celle-là elle compte pas.",
      "Hé ! Pas le nez, espèce de sauvage !",
      "Grrr… tu vas me le payer !",
      "Bon. Ça, ça pique.",
      "Tu vas voir, j'accélère !",
      "Arrête ça TOUT DE SUITE !",
      "Je… je vois des étoiles…",
      "Ok ok, on peut discuter ? Entre potes ?",
      "Non… pas la hotbar… pitié…",
    ],
  };
  // le guide encourage selon l'avancement (début / milieu / fin)
  const GUIDE_PROGRESS = {
    early: ["Bien visé ! Encore {n} !", "Il a senti celle-là ! Encore {n}."],
    mid: ["Continue comme ça, plus que {n} !", "Il fatigue ! Encore {n} !"],
    late: ["Presque ! Plus que {n} !", "Tiens bon, encore {n} !"],
    last: "Le dernier ! Finis-le !",
  };
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  // Sac mélangé : chaque réplique sort une fois avant qu'une autre ne se répète.
  const bags = {};
  const draw = key => {
    if (!bags[key] || !bags[key].length) bags[key] = [...LINES[key]].sort(() => Math.random() - .5);
    return bags[key].pop();
  };

  const board = document.getElementById('board');
  if (!board) return console.warn('[Troll] Canvas #board introuvable');

  let alive = true, raf = 0, phase = 'intro', hits = 0, winResolve, sayId = 0;
  let trollMoving = false, nextTaunt = 0, nextMissTaunt = 0;
  // phases des oscillations (accumulées pour que l'accélération reste fluide)
  // déplacement : position, vitesse, cible actuelle, taille
  const M = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, retargetAt: 0, ps: 0, s: 1, last: 0 };

  // Zone où le troll peut aller : tout l'écran sauf la sidebar de Foundry,
  // le haut (cœurs + bulle) et une marge pour qu'il ne sorte pas à moitié.
  function trollBounds(fr) {
    const sb = document.getElementById('sidebar')?.getBoundingClientRect();
    const right = sb && sb.width > 0 && sb.left > innerWidth / 2 ? sb.left : innerWidth;
    const hw = fr.width / 2 + 20, hh = fr.height / 2 + 20;
    const cx0 = innerWidth / 2, cy0 = innerHeight / 2; // le troll est centré par défaut
    return {
      minX: 60 + hw - cx0, maxX: right - hw - cx0,
      minY: 150 + hh - cy0, maxY: innerHeight - hh - cy0,
    };
  }
  // Nouvelle cible au hasard : on tire 3 points et on garde le plus éloigné,
  // pour qu'il traverse l'écran au lieu de tourner en rond.
  function newTarget(fr, now, lvl) {
    const b = trollBounds(fr);
    let best = null, bestD = -1;
    for (let i = 0; i < 3; i++) {
      const x = b.minX + Math.random() * Math.max(0, b.maxX - b.minX);
      const y = b.minY + Math.random() * Math.max(0, b.maxY - b.minY);
      const d = Math.hypot(x - M.x, y - M.y);
      if (d > bestD) { bestD = d; best = { x, y }; }
    }
    M.tx = best.x; M.ty = best.y;
    // il change parfois d'avis en route, de plus en plus souvent
    M.retargetAt = now + (1200 + Math.random() * 2500) * (1 - .5 * lvl);
  }
  const created = [];   // tout ce qu'on ajoute au DOM (supprimé au nettoyage)
  const hidden = [];    // icônes originales masquées pendant le jeu
  const bodies = [];    // icônes physiques (clones)
  const byClone = new Map();
  const winds = [];     // rafales en cours

  const sleep = ms => new Promise((res, rej) => setTimeout(() => (alive ? res() : rej('stop')), ms));
  const add = (tag, css = {}, parent = document.body) => {
    const e = document.createElement(tag);
    Object.assign(e.style, css);
    parent.appendChild(e);
    created.push(e);
    return e;
  };

  // ====== STYLES ======
  const style = add('style', {}, document.head);
  style.textContent = `
    .tg-bubble{background:#fff8e7;border:3px solid #3a2a1a;border-radius:14px;padding:10px 14px;
      max-width:340px;min-height:48px;font:600 16px/1.35 system-ui,sans-serif;color:#222;
      box-shadow:0 4px 0 #3a2a1a;position:relative;margin-bottom:40px}
    .tg-bubble::after{content:'';position:absolute;left:-14px;bottom:14px;border:8px solid transparent;
      border-right-color:#3a2a1a}
    .tg-badge{display:inline-block;background:#c0392b;color:#fff;font:800 11px/1 system-ui,sans-serif;
      letter-spacing:.08em;padding:4px 7px;border-radius:6px;margin-bottom:6px}
    .tg-hud{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99996;pointer-events:none;
      background:#1b1b1b;color:#fff;border:3px solid #ffe14d;border-radius:12px;padding:6px 16px;
      font:900 20px/1.2 Impact,"Arial Black",sans-serif;letter-spacing:.05em;white-space:nowrap}
    .tg-troll-say{background:#fff;border:4px solid #1b1b1b;border-radius:18px;padding:10px 18px;
      font:900 24px/1.2 Impact,"Arial Black",sans-serif;color:#1b1b1b;max-width:460px;text-align:center;
      position:relative;margin-bottom:14px;opacity:0;box-shadow:0 5px 0 #1b1b1b}
    .tg-troll-say::after{content:'';position:absolute;left:50%;bottom:-22px;transform:translateX(-50%);
      border:10px solid transparent;border-top:12px solid #1b1b1b}
  `;

  // ====== FOND VERT + TROLL ======
  const bg = add('div', {
    position: 'fixed', inset: '0', background: CFG.GREEN,
    zIndex: getComputedStyle(board).zIndex,
    display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none'
  });
  bg.className = 'tg-ui';
  board.parentElement.insertBefore(bg, board); // avant le canvas => peint dessous

  // Couches : mover (déplacement) > [bulle du troll + faceWrap (apparition/K.O.)]
  //           faceWrap > face (inspire/souffle) > svg (secousse)
  // La bulle du troll reste fixe en haut de l'écran : lisible même quand il bouge.
  const bubbleHolder = add('div', {
    position: 'fixed', left: '0', right: '0', top: '70px', zIndex: 99994,
    display: 'flex', justifyContent: 'center', pointerEvents: 'none'
  });
  bubbleHolder.className = 'tg-ui';
  const trollBubble = add('div', {}, bubbleHolder);
  trollBubble.className = 'tg-troll-say';
  trollBubble.textContent = '…';
  // will-change : le navigateur met le troll sur son propre calque GPU,
  // le déplacer ou le redimensionner ne force plus à repeindre tout l'écran.
  const mover = add('div', { willChange: 'transform' }, bg);
  const faceWrap = add('div', { width: '50vmin', height: '50vmin', transform: 'scale(0)', willChange: 'transform, scale' }, mover);
  const face = add('div', { width: '100%', height: '100%' }, faceWrap);
  face.innerHTML = `
  <svg viewBox="0 0 200 200" width="100%" height="100%" style="overflow:visible">
    <polygon points="38,90 2,60 40,120" fill="#5a7a40"/>
    <polygon points="162,90 198,60 160,120" fill="#5a7a40"/>
    <ellipse cx="100" cy="108" rx="66" ry="76" fill="#6b8e4e"/>
    <path d="M45 78 Q70 58 95 80 L105 80 Q130 58 155 78 L150 88 Q128 74 106 90 L94 90 Q72 74 50 88 Z" fill="#3f5a2c"/>
    <ellipse cx="74" cy="94" rx="13" ry="10" fill="#ffd23f"/>
    <ellipse cx="126" cy="94" rx="13" ry="10" fill="#ffd23f"/>
    <circle cx="78" cy="95" r="5" fill="#1a1a1a"/>
    <circle cx="122" cy="95" r="5" fill="#1a1a1a"/>
    <ellipse cx="100" cy="122" rx="16" ry="13" fill="#57763d"/>
    <circle cx="93" cy="126" r="3" fill="#2e4020"/>
    <circle cx="107" cy="126" r="3" fill="#2e4020"/>
    <g class="tg-cheeks" style="display:none">
      <circle cx="60" cy="140" r="17" fill="#80a85c"/><circle cx="140" cy="140" r="17" fill="#80a85c"/>
    </g>
    <g class="tg-grin">
      <path d="M52 145 Q100 195 148 145 Q100 165 52 145 Z" fill="#3a1f1f"/>
      <rect x="80" y="152" width="9" height="9" fill="#f4eed8"/>
      <rect x="92" y="154" width="9" height="9" fill="#f4eed8"/>
      <rect x="104" y="153" width="9" height="9" fill="#f4eed8"/>
      <polygon points="62,150 70,150 64,128" fill="#f4eed8"/>
      <polygon points="130,150 138,150 136,128" fill="#f4eed8"/>
    </g>
    <g class="tg-closed" style="display:none">
      <path d="M78 152 Q100 146 122 152" stroke="#3a1f1f" stroke-width="5" fill="none" stroke-linecap="round"/>
    </g>
    <g class="tg-blow" style="display:none">
      <ellipse cx="100" cy="155" rx="13" ry="15" fill="#3a1f1f"/>
      <polygon points="62,150 70,150 64,128" fill="#f4eed8"/>
      <polygon points="130,150 138,150 136,128" fill="#f4eed8"/>
    </g>
    <circle cx="140" cy="118" r="4" fill="#57763d"/>
    <circle cx="58" cy="70" r="3" fill="#57763d"/>
  </svg>`;
  const svg = face.querySelector('svg');

  function mouth(state) {
    const show = { grin: ['tg-grin'], inhale: ['tg-closed', 'tg-cheeks'], blow: ['tg-blow'] }[state];
    for (const cls of ['tg-grin', 'tg-closed', 'tg-cheeks', 'tg-blow'])
      face.querySelector('.' + cls).style.display = show.includes(cls) ? '' : 'none';
  }

  // Bulle du troll (provocations)
  let trollSayTimer = 0, trollBusyUntil = 0;
  function trollSay(text, ms = 2400) {
    if (!alive) return;
    clearTimeout(trollSayTimer);
    trollBubble.textContent = text;
    trollBubble.getAnimations().forEach(a => a.cancel());
    trollBubble.animate([
      { opacity: 0, transform: 'scale(.4) rotate(-6deg)' },
      { opacity: 1, transform: 'scale(1.1) rotate(2deg)', offset: .6 },
      { opacity: 1, transform: 'scale(1) rotate(0deg)' }
    ], { duration: 280, easing: 'ease-out', fill: 'forwards' });
    trollBusyUntil = performance.now() + ms;
    trollSayTimer = setTimeout(() => {
      if (!alive) return;
      trollBubble.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' });
    }, ms);
  }

  // ====== LE GUIDE (Bricole le gnome) ======
  const guide = add('div', {
    position: 'fixed', left: '20px', bottom: '110px', zIndex: 99995,
    display: 'flex', alignItems: 'flex-end', gap: '14px', pointerEvents: 'none'
  });
  guide.className = 'tg-ui';
  const gnome = add('div', { width: '90px', height: '110px', flex: 'none' }, guide);
  gnome.innerHTML = `
  <svg viewBox="0 0 90 110" width="100%" height="100%">
    <rect x="28" y="88" width="34" height="20" rx="7" fill="#2e6da4"/>
    <circle cx="45" cy="64" r="20" fill="#f3c9a0"/>
    <path d="M24 66 Q45 114 66 66 Q56 80 45 78 Q34 80 24 66 Z" fill="#f5f5f5"/>
    <circle cx="38" cy="60" r="3" fill="#222"/><circle cx="52" cy="60" r="3" fill="#222"/>
    <ellipse cx="45" cy="68" rx="5" ry="4" fill="#e59b7a"/>
    <polygon points="45,2 18,48 72,48" fill="#c0392b"/>
    <rect x="14" y="44" width="62" height="8" rx="4" fill="#962d22"/>
    <circle cx="45" cy="6" r="5" fill="#f1c40f"/>
  </svg>`;
  gnome.animate(
    [{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)' }],
    { duration: 600, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }
  );
  const bubble = add('div', {}, guide);
  bubble.className = 'tg-bubble';
  const badgeEl = add('div', {}, bubble); badgeEl.className = 'tg-badge';
  const textEl = add('div', {}, bubble);

  // Texte façon machine à écrire. Un nouveau say() interrompt le précédent.
  async function say(text, badge = '', hold = 1200) {
    const id = ++sayId;
    badgeEl.textContent = badge;
    badgeEl.style.display = badge ? '' : 'none';
    textEl.textContent = '';
    for (const ch of text) {
      if (id !== sayId) return;
      textEl.textContent += ch;
      await sleep(CFG.TYPE_SPEED);
    }
    await sleep(hold);
  }

  // ====== HUD (points de vie du troll) ======
  const hud = add('div'); hud.className = 'tg-hud tg-ui'; hud.style.display = 'none';
  const updateHud = () => {
    hud.textContent = 'TROLL  ' + '❤️'.repeat(CFG.HITS_TO_WIN - hits) + '🖤'.repeat(hits);
  };

  function popText(x, y, txt, color = '#ffe14d') {
    const t = add('div', {
      position: 'fixed', left: x + 'px', top: y + 'px', zIndex: 99998, pointerEvents: 'none',
      font: '900 46px/1 Impact,"Arial Black",sans-serif', color, whiteSpace: 'nowrap',
      webkitTextStroke: '2px #3a1a00', textShadow: '0 4px 0 #3a1a00'
    });
    t.textContent = txt;
    t.animate([
      { transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 },
      { transform: 'translate(-50%,-80%) scale(1.25)', opacity: 1, offset: .3 },
      { transform: 'translate(-50%,-170%) scale(1)', opacity: 0 }
    ], { duration: 1300, easing: 'ease-out', fill: 'forwards' }).finished.then(() => t.remove()).catch(() => {});
  }

  // ====== CARTE QUI TOMBE ======
  const boardSaved = {
    transform: board.style.transform,
    transformOrigin: board.style.transformOrigin,
    transition: board.style.transition
  };
  const B = { state: 'still', y: 0, vy: 0, a: 0, t0: 0 };
  function dropMap() {
    board.style.transition = 'none';
    board.style.transformOrigin = '20% 0%'; // pivote comme une affiche qui se décroche
    Object.assign(B, { state: 'shake', t0: performance.now(), y: 0, vy: 0, a: 0 });
  }

  // ====== ICÔNES : clones physiques ======
  // Chaque icône est clonée (avec ses styles calculés) dans un calque au-dessus de tout,
  // et l'originale est masquée. Pas de découpe par les conteneurs, et aucun clic
  // ne déclenche d'action Foundry.
  const layer = add('div', { position: 'fixed', inset: '0', zIndex: 99990, pointerEvents: 'none' });
  layer.className = 'tg-ui';

  function collectIcons() {
    const root = document.getElementById('interface') || document.body;
    const sel = 'button, a, img, i, .control-tool, .scene-control, .macro, .slot, .item';
    let els = [...root.querySelectorAll(sel)].filter(el => {
      if (el.closest('.tg-ui')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.width > 200 || r.height > 200) return false;
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.opacity !== '0' && cs.display !== 'none';
    });
    // garder seulement les éléments « extérieurs » (un bouton plutôt que son <i>)
    const set = new Set(els);
    els = els.filter(el => {
      for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
      return true;
    });
    return els.slice(0, CFG.MAX_ICONS);
  }

  function styledClone(el) {
    const c = el.cloneNode(true);
    const src = [el, ...el.querySelectorAll('*')];
    const dst = [c, ...c.querySelectorAll('*')];
    src.forEach((s, i) => {
      const cs = getComputedStyle(s);
      let txt = '';
      for (let k = 0; k < cs.length; k++) txt += `${cs[k]}:${cs.getPropertyValue(cs[k])};`;
      const d = dst[i];
      d.style.cssText = txt;
      // une animation CSS copiée (avec fill: forwards) bloquerait notre transform
      d.style.animation = 'none';
      d.style.transition = 'none';
      for (const attr of ['id', 'data-action', 'data-tooltip', 'data-tooltip-text', 'data-tool', 'data-control'])
        d.removeAttribute(attr);
    });
    const r = el.getBoundingClientRect();
    Object.assign(c.style, {
      position: 'fixed', left: r.left + 'px', top: r.top + 'px',
      width: r.width + 'px', height: r.height + 'px', right: 'auto', bottom: 'auto',
      minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none',
      margin: '0', boxSizing: 'border-box', transform: 'none', translate: 'none', rotate: 'none',
      scale: 'none', zIndex: 'auto', visibility: 'visible', opacity: '1',
      pointerEvents: 'none', cursor: 'grab', touchAction: 'none', userSelect: 'none',
      transformOrigin: '50% 50%', willChange: 'transform'
    });
    if (getComputedStyle(el).display === 'inline') c.style.display = 'inline-block';
    return { c, r };
  }

  function makeBodies() {
    for (const el of collectIcons()) {
      const { c, r } = styledClone(el);
      c.classList.add('tg-clone');
      layer.appendChild(c);
      hidden.push({ el, vis: el.style.visibility });
      el.style.visibility = 'hidden';
      const b = { el, c, r, x: 0, y: 0, vx: 0, vy: 0, a: 0, va: 0, state: 'idle', rattleAt: 0, thrown: false };
      bodies.push(b);
      byClone.set(c, b);
    }
    console.log(`[Troll] ${bodies.length} icônes prêtes à s'envoler`);
    if (!bodies.length) console.warn('[Troll] Aucune icône trouvée dans #interface');
  }

  // ====== LE SOUFFLE ======
  // Une rafale part de la bouche et avance comme un front d'onde.
  // Quand elle atteint une icône posée, celle-ci tremble 300 ms puis se décroche.
  // Tant que la rafale dure, elle pousse les icônes loin de la bouche
  // (avec une vitesse limite), puis la gravité reprend la main.
  function windParticles(mx, my, strength, dur) {
    const n = Math.round(70 * strength);
    for (let i = 0; i < n; i++) {
      const deg = Math.random() * 360, dist = 600 + Math.random() * 900;
      const p = add('div', {
        position: 'fixed', left: mx + 'px', top: my + 'px', zIndex: 99991, pointerEvents: 'none',
        width: (30 + Math.random() * 60) + 'px', height: (2 + Math.random() * 4) + 'px', borderRadius: '3px',
        background: 'rgba(255,255,255,.85)', transformOrigin: '0 50%', opacity: 0
      });
      p.animate([
        { transform: `rotate(${deg}deg) translateX(20px)`, opacity: .95 },
        { transform: `rotate(${deg}deg) translateX(${dist}px)`, opacity: 0 }
      ], { duration: 600 + Math.random() * 400, delay: Math.random() * dur * .8, easing: 'ease-out' })
        .finished.then(() => p.remove()).catch(() => {});
    }
  }

  async function blow(strength = 1) {
    mouth('inhale');
    const big = strength >= 1 ? 1.18 : 1.07;
    await face.animate([{ transform: 'scale(1)' }, { transform: `scale(${big})` }],
      { duration: strength >= 1 ? 1300 : 600, easing: 'ease-in', fill: 'forwards' }).finished;
    if (!alive || phase === 'won') return;
    mouth('blow');
    const dur = strength >= 1 ? 1600 : 800;
    face.animate([{ transform: `scale(${big})` }, { transform: 'scale(.92)', offset: .7 }, { transform: 'scale(1)' }],
      { duration: dur, fill: 'forwards' });
    const fr = face.getBoundingClientRect();
    const mx = fr.left + fr.width / 2, my = fr.top + fr.height * .77;
    winds.push({ mx, my, start: performance.now(), dur, strength, speed: 2.2 });
    windParticles(mx, my, strength, dur);
    await sleep(dur);
    if (phase !== 'won') mouth('grin');
  }

  // ====== TOUCHES / RATÉS ======
  function onHit(x, y) {
    if (phase !== 'fight') return;
    hits++;
    updateHud();
    svg.animate([
      { transform: 'translateX(0)', filter: 'none' },
      { transform: 'translateX(-14px) rotate(-7deg)', filter: 'sepia(1) saturate(6) hue-rotate(-50deg)' },
      { transform: 'translateX(14px) rotate(7deg)', filter: 'sepia(1) saturate(6) hue-rotate(-50deg)' },
      { transform: 'translateX(0)', filter: 'none' }
    ], { duration: 420 });
    const label = hits >= CFG.HITS_TO_WIN ? `COMBO x${hits} !!!` : hits === 1 ? 'TOUCHÉ !' : `x${hits} !`;
    popText(x, y, label);
    if (hits >= CFG.HITS_TO_WIN) { phase = 'won'; winResolve(); return; }

    const left = CFG.HITS_TO_WIN - hits;
    const ratio = hits / CFG.HITS_TO_WIN;
    trollSay(LINES.hit[Math.min(Math.floor((hits - 1) / (CFG.HITS_TO_WIN - 1) * LINES.hit.length), LINES.hit.length - 1)]);
    nextTaunt = performance.now() + 4000;
    const stage = ratio < .34 ? 'early' : ratio < .67 ? 'mid' : 'late';
    const guideLine = left === 1 ? GUIDE_PROGRESS.last : pick(GUIDE_PROGRESS[stage]).replace('{n}', left);
    const badge = `ÉTAPE 3/3 · ${hits}/${CFG.HITS_TO_WIN}`;
    say(guideLine, badge, 0);

    // annonces de difficulté (le guide prévient, le troll fanfaronne)
    const announce = (g, t) => setTimeout(() => {
      if (!alive || phase !== 'fight') return;
      say(g, `ÉTAPE 3/3 · ${hits}/${CFG.HITS_TO_WIN}`, 0);
      trollSay(t);
    }, 1600);
    if (hits === Math.ceil(CFG.HITS_TO_WIN / 3)) announce("Attention, il accélère !", "Trop lent, minus !");
    if (hits === CFG.SIZE_AT) announce("Il change de taille maintenant ! Vise bien quand il est gros.", "Tantôt gros, tantôt petit… devine !");
    if (left === 3) announce("Il est déchaîné ! Plus que 3, accroche-toi !", "VOUS NE M'AUREZ JAMAIS !");

    // riposte : souffle de colère toutes les N touches
    if (hits % CFG.BLOW_EVERY === 0) setTimeout(() => { if (alive && phase === 'fight') blow(.6).catch(() => {}); }, 900);
  }

  function onMiss() {
    const now = performance.now();
    if (phase !== 'fight' || now < nextMissTaunt) return;
    nextMissTaunt = now + 1500;
    nextTaunt = now + 4000;
    trollSay(draw('miss'), 1800);
  }

  // ====== BOUCLE PHYSIQUE ======
  let tStart = 0;
  function step() {
    const now = performance.now(), W = innerWidth, H = innerHeight;
    if (!tStart) tStart = now;

    // lecture en premier (avant toute écriture de style) : zone de touche du troll (rectangle réduit de 20 % de chaque côté)
    let hb = null, fr = null;
    if (phase === 'fight') {
      fr = face.getBoundingClientRect();
      hb = { l: fr.left + fr.width * .2, r: fr.right - fr.width * .2, t: fr.top + fr.height * .2, b: fr.bottom - fr.height * .2 };
    }


    // la carte
    if (B.state === 'shake') {
      const t = now - B.t0;
      board.style.transform = `rotate(${Math.sin(t / 20) * 1.5}deg)`;
      if (t > 400) B.state = 'fall';
    } else if (B.state === 'fall') {
      B.vy += .9; B.y += B.vy; B.a += .35 + B.vy * .03;
      board.style.transform = `translateY(${B.y}px) rotate(${B.a}deg)`;
      if (B.y > H * 2.5) B.state = 'gone';
    }

    // le troll se balade, de plus en plus vite, et change de taille
    if (trollMoving && phase === 'fight') {
      const dt = M.last ? now - M.last : 0;
      M.last = now;
      const lvl = hits / CFG.HITS_TO_WIN;                       // 0 → 1
      const maxSpeed = (CFG.SPEED_START + (CFG.SPEED_END - CFG.SPEED_START) * lvl) / 1000; // px/ms

      // Errance : il fonce vers une cible aléatoire, en virant progressivement
      // (pas de demi-tour sec), puis en choisit une autre.
      if (!M.retargetAt || now > M.retargetAt || Math.hypot(M.tx - M.x, M.ty - M.y) < 40) newTarget(fr, now, lvl);
      let dx = M.tx - M.x, dy = M.ty - M.y;
      const d = Math.hypot(dx, dy) || 1;
      const turn = Math.min(1, dt * .004 * (1 + lvl));           // il vire plus sec en fin de partie
      M.vx += (dx / d * maxSpeed - M.vx) * turn;
      M.vy += (dy / d * maxSpeed - M.vy) * turn;
      M.x += M.vx * dt;
      M.y += M.vy * dt;
      mover.style.transform = `translate(${M.x.toFixed(1)}px, ${M.y.toFixed(1)}px)`;

      if (hits >= CFG.SIZE_AT) {
        // il rapetisse à chaque touche jusqu'à MIN_SCALE, avec une petite pulsation
        const prog = (hits - CFG.SIZE_AT + 1) / (CFG.HITS_TO_WIN - CFG.SIZE_AT + 1);
        const base = 1 - (1 - CFG.MIN_SCALE) * prog;
        M.ps += dt * .003;
        const target = Math.min(1, base + Math.sin(M.ps) * .07);
        M.s += (target - M.s) * Math.min(1, dt * .005);         // transition douce entre deux tailles
        faceWrap.style.scale = M.s.toFixed(3);
      }
    }

    // provocations régulières
    if (phase === 'fight' && now > nextTaunt && now > trollBusyUntil) {
      trollSay(draw('taunt'), 2600);
      nextTaunt = now + 3500 + Math.random() * 2000; // il parle souvent : c'est le spectacle
    }

    // rafales terminées
    for (let i = winds.length - 1; i >= 0; i--) if (now - winds[i].start > winds[i].dur) winds.splice(i, 1);

    for (const b of bodies) {
      if (b.state === 'held' || b.state === 'return') {
        if (b.state === 'held') b.c.style.transform = `translate(${b.x}px,${b.y}px) rotate(${b.a}deg)`;
        continue;
      }
      const cx = b.r.left + b.r.width / 2 + b.x, cy = b.r.top + b.r.height / 2 + b.y;

      // effet du vent
      for (const w of winds) {
        const el = now - w.start;
        let dx = cx - w.mx, dy = cy - w.my;
        const d = Math.hypot(dx, dy) || 1;
        if (d > el * w.speed) continue; // le front de la rafale n'est pas encore arrivé
        dx /= d; dy /= d;
        if (b.state === 'idle') {
          if (!b.rattleAt) b.rattleAt = now;
          if (now - b.rattleAt > 300) {
            b.state = 'free';
            b.va = (Math.random() - .5) * 20 * w.strength;
          }
        }
        if (b.state === 'free') {
          // la vitesse tend vers celle du vent (modèle de traînée)
          const falloff = Math.max(.35, 1 - d / 2000);
          const wv = CFG.WIND_SPEED * w.strength * falloff;
          b.vx += (dx * wv - b.vx) * .08;
          b.vy += (dy * wv - 4 * w.strength - b.vy) * .08; // léger soulèvement
          b.va += (Math.random() - .5) * 3 * w.strength;    // ça virevolte
        }
      }

      if (b.state === 'idle') {
        if (b.rattleAt) { // tremblement juste avant de se décrocher
          const k = (now - b.rattleAt) / 300 * 4;
          b.c.style.transform = `translate(${(Math.random() - .5) * k}px,${(Math.random() - .5) * k}px) rotate(${(Math.random() - .5) * k * 3}deg)`;
        }
        continue;
      }

      // physique classique
      b.vy += CFG.GRAVITY;
      b.vx *= .995;
      b.x += b.vx; b.y += b.vy; b.a += b.va;
      b.va *= .99;

      const floor = H - b.r.bottom, ceil = -b.r.top, minX = -b.r.left, maxX = W - b.r.right;
      if (b.y > floor) {
        b.y = floor; b.vy = -b.vy * CFG.BOUNCE; b.vx *= CFG.FRICTION; b.va *= .8;
        if (Math.abs(b.vy) < 1) b.vy = 0;
        if (b.thrown) { b.thrown = false; onMiss(); }
      }
      if (b.y < ceil) { b.y = ceil; b.vy = -b.vy * CFG.BOUNCE; }
      if (b.x < minX) { b.x = minX; b.vx = -b.vx * CFG.BOUNCE; }
      if (b.x > maxX) { b.x = maxX; b.vx = -b.vx * CFG.BOUNCE; }

      if (hb && b.thrown) {
        const ncx = b.r.left + b.r.width / 2 + b.x, ncy = b.r.top + b.r.height / 2 + b.y;
        if (ncx > hb.l && ncx < hb.r && ncy > hb.t && ncy < hb.b) {
          b.thrown = false;
          b.vx = -b.vx * .6; b.vy = -8; // rebondit sur sa tête
          onHit(ncx, ncy);
        }
      }
      const tf = `translate(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px) rotate(${b.a.toFixed(1)}deg)`;
      if (tf !== b.tf) { b.c.style.transform = tf; b.tf = tf; }
    }
    raf = requestAnimationFrame(step);
  }

  // ====== ATTRAPER / LANCER ======
  let held = null, grab = { x: 0, y: 0 }, samples = [];
  function onDown(e) {
    if (phase !== 'fight') return;
    const c = e.target.closest?.('.tg-clone');
    const b = c && byClone.get(c);
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    held = b;
    b.state = 'held'; b.thrown = false; b.vx = b.vy = 0; b.va = 0;
    grab.x = e.clientX - (b.r.left + b.x);
    grab.y = e.clientY - (b.r.top + b.y);
    samples = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    b.c.style.cursor = 'grabbing';
    b.c.style.filter = 'drop-shadow(0 8px 6px rgba(0,0,0,.5))';
    // il commente parfois quand on ramasse une icône (s'il n'est pas déjà en train de parler)
    const now = performance.now();
    if (now > trollBusyUntil && Math.random() < .35) {
      trollSay(draw('grab'), 1800);
      nextTaunt = now + 4000;
    }
  }
  function onMove(e) {
    if (!held) return;
    e.preventDefault(); e.stopPropagation();
    held.x = e.clientX - grab.x - held.r.left;
    held.y = e.clientY - grab.y - held.r.top;
    samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    if (samples.length > 6) samples.shift();
  }
  function onUp(e) {
    if (!held) return;
    e.preventDefault(); e.stopPropagation();
    const b = held; held = null;
    // vitesse de lancer = déplacement du pointeur sur les ~100 dernières ms
    const now = performance.now();
    const recent = samples.filter(s => now - s.t < 100);
    const first = recent[0] || samples[0], last = samples[samples.length - 1];
    const dt = Math.max(last.t - first.t, 1);
    let vx = (last.x - first.x) / dt * 16.7, vy = (last.y - first.y) / dt * 16.7;
    const sp = Math.hypot(vx, vy), MAX = 45;
    if (sp > MAX) { vx *= MAX / sp; vy *= MAX / sp; }
    Object.assign(b, { vx, vy, va: vx * .6, state: 'free', thrown: sp > 5 });
    b.c.style.cursor = 'grab';
    b.c.style.filter = '';
  }
  const block = e => { if (e.target.closest?.('.tg-clone')) { e.preventDefault(); e.stopPropagation(); } };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); } };

  addEventListener('pointerdown', onDown, true);
  addEventListener('pointermove', onMove, true);
  addEventListener('pointerup', onUp, true);
  addEventListener('click', block, true);
  addEventListener('contextmenu', block, true);
  addEventListener('keydown', onKey, true);

  // ====== RETOUR À LA NORMALE ======
  function showOriginals() {
    let lost = 0;
    for (const h of hidden) {
      h.el.style.visibility = h.vis;
      if (!h.el.isConnected) lost++;
    }
    hidden.length = 0;
    // Filet de sécurité : si Foundry a re-rendu une partie de l'interface
    // pendant le jeu, on lui redemande un rendu propre.
    if (lost && globalThis.ui) {
      for (const k of ['controls', 'hotbar', 'players', 'nav', 'sidebar'])
        try { ui[k]?.render?.(); } catch (err) { /* ignore */ }
    }
  }

  async function restoreAll() {
    winds.length = 0;
    // 1) on ramène les angles entre -180 et 180° pour éviter 15 tours de toupie au retour
    for (const b of bodies) {
      b.state = 'return';
      b.c.style.pointerEvents = 'none';
      b.c.style.transition = 'none';
      const a = ((b.a % 360) + 540) % 360 - 180;
      b.c.style.transform = `translate(${b.x}px,${b.y}px) rotate(${a}deg)`;
    }
    void layer.offsetWidth; // force le navigateur à appliquer l'étape 1
    // 2) chaque icône revole à sa place
    for (const b of bodies) {
      b.c.style.transition = `transform ${700 + Math.random() * 500}ms cubic-bezier(.2,1.3,.4,1)`;
      b.c.style.transform = 'translate(0px,0px) rotate(0deg)';
    }
    // la carte remonte
    B.state = 'still';
    Object.assign(board.style, boardSaved);
    board.animate([
      { transform: 'translateY(110vh) rotate(30deg)', transformOrigin: '20% 0%' },
      { transform: 'none', transformOrigin: '20% 0%' }
    ], { duration: 1100, easing: 'cubic-bezier(.2,1.2,.4,1)' });
    await sleep(1350);
    showOriginals();
    layer.remove();
    await bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' }).finished;
    bg.remove();
  }

  function stop() {
    if (!alive) return;
    alive = false;
    cancelAnimationFrame(raf);
    clearTimeout(trollSayTimer);
    removeEventListener('pointerdown', onDown, true);
    removeEventListener('pointermove', onMove, true);
    removeEventListener('pointerup', onUp, true);
    removeEventListener('click', block, true);
    removeEventListener('contextmenu', block, true);
    removeEventListener('keydown', onKey, true);
    board.getAnimations().forEach(a => a.cancel());
    Object.assign(board.style, boardSaved);
    showOriginals();
    created.forEach(e => e.remove());
    delete window.__trollGame;
  }
  window.__trollGame = { stop };

  // ====== SCÉNARIO ======
  async function main() {
    raf = requestAnimationFrame(step);

    await say("Psst… Tu as senti ce grondement sous la table ?", 'ÉTAPE 1/3', 900);
    dropMap();
    await sleep(1000);
    faceWrap.animate([{ transform: 'scale(0) rotate(-20deg)' }, { transform: 'scale(1) rotate(0deg)' }],
      { duration: 600, easing: 'cubic-bezier(.2,1.6,.4,1)', fill: 'forwards' });
    await sleep(500);
    trollSay("Miam. Ta carte était délicieuse. Un peu sèche.", 2600);
    await say("Un TROLL a dévoré ta carte ! Et il a l'air de très mauvais poil…", 'ÉTAPE 1/3', 600);

    trollSay("Et maintenant… ta jolie interface !", 2000);
    say("Oh non… il prend une GRANDE inspiration !", 'ÉTAPE 2/3', 0);
    makeBodies();
    await sleep(900);
    const blowing = blow(1);
    await sleep(1300); // fin de l'inspiration
    trollSay("FFFFFOOOOUUUUH !", 1600);
    await blowing;
    await sleep(1200); // les icônes retombent
    trollSay("Ha ! Ramasse tes miettes, minus !", 2400);
    await say("Il a soufflé toute ton interface par terre !", 'ÉTAPE 2/3', 900);

    phase = 'fight';
    for (const b of bodies) b.c.style.pointerEvents = 'auto';
    updateHud();
    hud.style.display = '';
    nextTaunt = performance.now() + 4000;
    trollMoving = true; // il bouge dès le début du combat, doucement
    say(`À toi ! Attrape une icône (clic maintenu) et LANCE-LA sur le troll. Touche-le ${CFG.HITS_TO_WIN} fois !`,
      `ÉTAPE 3/3 · 0/${CFG.HITS_TO_WIN}`, 0);
    await new Promise(res => (winResolve = res));

    // victoire
    trollMoving = false;
    trollSay("NOOOOON ! Pas comme ça !", 1400);
    say("COMBO ! Le troll est K.O. !", 'VICTOIRE', 0);
    mouth('blow');
    await sleep(900); // laisse le « COMBO » s'effacer avant le « K.O. »
    const fr = face.getBoundingClientRect();
    popText(fr.left + fr.width / 2, fr.top + fr.height / 2, 'K.O. !', '#ff5a3c');
    await sleep(500);
    trollBubble.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
    await faceWrap.animate([{ transform: 'scale(1) rotate(0deg)' }, { transform: 'scale(0) rotate(720deg)' }],
      { duration: 1200, easing: 'ease-in', fill: 'forwards' }).finished;
    hud.remove();
    await say("Je remets tout en place, ne bouge pas…", 'VICTOIRE', 200);
    await restoreAll();
    await say("Et voilà, comme neuf. À la prochaine, héros !", 'FIN', 1500);
    await guide.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).finished;
    stop();
  }

  main().catch(e => { if (e !== 'stop') { console.error('[Troll]', e); stop(); } });
  console.log('[Troll] Mini-jeu lancé. Échap ou __trollGame.stop() pour annuler.');
})();

}
