import { MOD } from "./const.js";
import { journal } from "./log.js";
import { tl } from "./i18n.js";
import { _openPlaylistBrowser } from "./sceneaudio.js";
// ============================================================
// scenemusic.js — Musique de scène + musique de groupe (DEUX COUCHES)
//
// Foundry ne lance la musique d'une scène que quand elle est ACTIVÉE, et pour
// tout le monde. En West Marches, chaque groupe est sur sa propre scène.
//
// Ici, DEUX couches audio indépendantes jouent EN MÊME TEMPS chez un auditeur
// qui est sur une scène ET dans un groupe :
//   1) COUCHE SCÈNE  : la musique réglée sur la scène (onglet « Autres »).
//      Jouée chez les joueurs ET MJ du groupe présents sur la scène.
//   2) COUCHE GROUPE : une musique propre au groupe, EN PLUS de la scène
//      (pas à la place), avec file d'attente / volume / boucle.
//
// Le MJ d'un groupe peut mettre en pause, pour son groupe, chaque couche
// SÉPARÉMENT (pause scène / pause groupe), depuis l'onglet Playlists.
//
// Lecture locale sur chaque client, dans le canal « Musique » de Foundry.
// Aucune diffusion réseau, aucun document Playlist modifié.
// © 2026 Soruta.
// ============================================================

const FLAG = "sceneMusic";
const PFLAG = "partyMusic";
const actif = () => { try { return game.settings.get(MOD, "enableSceneMusic") !== false; } catch { return false; } };
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const DEFAUT = { path: "", volume: 0.5, loop: true, fade: 2, gm: true, stopped: false };

function lireCfg(scene) {
    const f = scene?.getFlag?.(MOD, FLAG);
    return { ...DEFAUT, ...(f ?? {}) };
}

// ------------------------------------------------------------------
// MOTEUR DE LECTURE — deux « canaux » indépendants (scène, groupe).
// Chaque canal : { courant: {path, sound}|null, jeton } ; le jeton annule une
// lecture devenue obsolète (changements rapides).
// ------------------------------------------------------------------
const chScene = { courant: null, jeton: 0 };
const chGroupe = { courant: null, jeton: 0 };
const ARRETES = new WeakSet();   // sons arrêtés volontairement (pas une « fin » de morceau)

async function arreterCanal(ch, fadeS = 1) {
    const c = ch.courant; ch.courant = null;
    if (!c?.sound) return;
    ARRETES.add(c.sound);
    // Pas d'attente : l'ancienne musique s'éteint pendant que la nouvelle monte.
    try { Promise.resolve(c.sound.stop({ fade: Math.max(0, fadeS) * 1000 })).catch(() => {}); }
    catch { try { c.sound.stop(); } catch { /* */ } }
}

// Applique une musique voulue { path, volume, loop, fade, onEnd? } (ou null) sur
// un canal. Si c'est déjà le bon morceau, met juste volume/boucle à jour.
async function appliquerCanal(ch, voulue) {
    const mon = ++ch.jeton;
    if (!voulue) { await arreterCanal(ch, 1); return; }
    const vol = clamp01(voulue.volume);

    if (ch.courant?.path === voulue.path && ch.courant.sound?.playing) {
        try { ch.courant.sound.loop = !!voulue.loop; } catch { /* */ }
        try { ch.courant.sound.volume = vol; } catch { /* */ }
        return;
    }
    await arreterCanal(ch, Number(voulue.fade) || 1);
    if (mon !== ch.jeton) return;

    const Sound = foundry.audio?.Sound;
    if (!Sound) return;
    try {
        try { await game.audio?.unlock; } catch { /* attend le premier clic du joueur */ }
        if (mon !== ch.jeton) return;
        const ctx = game.audio?.music;
        const sound = new Sound(voulue.path, ctx ? { context: ctx } : {});
        await sound.load();
        if (mon !== ch.jeton) return;
        await sound.play({ loop: !!voulue.loop, volume: vol, fade: (Number(voulue.fade) || 0) * 1000 });
        ch.courant = { path: voulue.path, sound };
        if (typeof voulue.onEnd === "function") {
            sound.addEventListener?.("end", () => {
                if (ARRETES.has(sound) || ch.courant?.sound !== sound) return;
                try { voulue.onEnd(); } catch { /* */ }
            });
        }
    } catch (e) {
        journal.avert(tl("[{0}] Musique de scène : lecture impossible ({1}).", MOD, voulue.path), e);
    }
}

// ------------------------------------------------------------------
// GROUPES — état musical du groupe, stocké sur le MJ chef (flag partyMusic) :
//   {
//     scenePaused: bool,                 // couche SCÈNE en pause pour ce groupe
//     group: {                           // couche GROUPE (absent = aucune)
//       path, nom, volume, loop, paused, // musique propre au groupe
//       queue: [{path,name}...],         // file d'attente
//       history: [{path,name}...]        // historique (bouton ⏮)
//     }
//   }
// Le groupe d'un utilisateur = flag partyId (id du MJ chef). Un chef a
// partyId === son propre id.
// ------------------------------------------------------------------
export const chefDe = (user) => { const pid = user?.getFlag?.(MOD, "partyId"); return pid ? game.users.get(pid) ?? null : null; };
export const etatGroupe = (chef) => chef?.getFlag?.(MOD, PFLAG) ?? null;

export async function definirEtatGroupe(chefId, etat) {
    const chef = game.users.get(chefId);
    if (!chef || !game.user.isGM) return;
    if (etat == null) return chef.unsetFlag(MOD, PFLAG);
    return chef.setFlag(MOD, PFLAG, etat);
}

// ---- Historique / file d'attente de la couche groupe ----
const HIST_MAX = 20;
function avecHistoriqueGroupe(g) {
    const h = [...(g?.history ?? [])];
    if (g?.path) {
        const c = { path: g.path, name: g.nom ?? "" };
        const dernier = h[h.length - 1];
        if (!(dernier && dernier.path === c.path)) h.push(c);
    }
    return h.slice(-HIST_MAX);
}
// Passe au morceau suivant de la file. Renvoie false si la file est vide.
export async function avancerFile(chefId) {
    const pm = etatGroupe(game.users.get(chefId));
    const g = pm?.group;
    if (!g || !(g.queue?.length)) return false;
    const [suivant, ...reste] = g.queue;
    await definirEtatGroupe(chefId, { ...pm, group: {
        ...g, path: suivant.path, nom: suivant.name ?? "", queue: reste, history: avecHistoriqueGroupe(g)
    } });
    return true;
}
// Revient au morceau précédent ; le morceau en cours repasse en tête de file.
export async function morceauPrecedent(chefId) {
    const pm = etatGroupe(game.users.get(chefId));
    const g = pm?.group;
    const h = [...(g?.history ?? [])];
    if (!g || !h.length) return false;
    const prec = h.pop();
    const queue = g.path ? [{ path: g.path, name: g.nom ?? "" }, ...(g.queue ?? [])] : [...(g.queue ?? [])];
    await definirEtatGroupe(chefId, { ...pm, group: {
        ...g, path: prec.path, nom: prec.name ?? "", history: h, queue
    } });
    return true;
}

// Qui fait avancer la file ? UN seul client : le MJ connecté du groupe au plus
// petit id (le chef s'il est là, sinon un autre MJ du groupe). Évite les
// doublons et fait avancer la file même si le chef est absent (#2).
function estAvanceur(chefId) {
    if (!game.user.isGM) return false;
    const ids = game.users
        .filter(u => u.isGM && u.active && (u.id === chefId || u.getFlag(MOD, "partyId") === chefId))
        .map(u => u.id).sort();
    return ids.length > 0 && ids[0] === game.user.id;
}

// ------------------------------------------------------------------
// CE QUE CE CLIENT DOIT ENTENDRE — une fonction par couche.
// ------------------------------------------------------------------
// Couche SCÈNE : la musique de la scène, pour les joueurs ET MJ du groupe
// présents dessus. Null si : module off, pas de scène, pas dans un groupe,
// scène sans musique, scène coupée globalement, pause scène du groupe, ou
// « pas chez le MJ » (gm=false) pour un MJ.
function musiqueScene(scene) {
    if (!actif() || !scene) return null;
    const chef = chefDe(game.user);
    if (!chef) return null;                               // doit être dans un groupe
    if (etatGroupe(chef)?.scenePaused) return null;       // couche scène en pause pour ce groupe
    const cfg = lireCfg(scene);
    if (!cfg.path || cfg.stopped) return null;
    if (game.user.isGM && cfg.gm === false) return null;  // « pas chez le MJ »
    return { path: cfg.path, volume: cfg.volume, loop: !!cfg.loop, fade: Number(cfg.fade) || 2 };
}

// Couche GROUPE : la musique propre au groupe, indépendante de la scène (#1).
// Null si : module off, pas dans un groupe, pas de musique de groupe, ou en pause.
function musiqueGroupe() {
    if (!actif()) return null;
    const chef = chefDe(game.user);
    if (!chef) return null;
    const g = etatGroupe(chef)?.group;
    if (!g || g.paused || !g.path) return null;
    const attente = (g.queue?.length ?? 0) > 0;
    return {
        path: g.path,
        volume: g.volume ?? 0.5,
        loop: (g.loop !== false) && !attente,   // en file d'attente : pas de boucle (le suivant doit démarrer)
        fade: 2,
        groupe: chef.id
    };
}

// Applique les DEUX couches. Débounce pour éviter les coupures quand plusieurs
// hooks se déclenchent d'affilée (#3).
function appliquerTout() {
    const scene = canvas?.scene ?? null;
    appliquerCanal(chScene, musiqueScene(scene));
    const g = musiqueGroupe();
    if (g) g.onEnd = () => { if (estAvanceur(g.groupe)) avancerFile(g.groupe).catch(() => {}); };
    appliquerCanal(chGroupe, g);
}
const replanifier = foundry.utils.debounce(appliquerTout, 150);

// ------------------------------------------------------------------
// CONFIGURATION DE LA SCÈNE (onglet « Autres »)
// ------------------------------------------------------------------
function blocConfig(scene) {
    const c = lireCfg(scene);
    const n = (k) => `flags.${MOD}.${FLAG}.${k}`;
    return `
    <fieldset class="scwm-scene-music">
        <legend><i class="fa-solid fa-music"></i> ${tl("Musique de la scène")}</legend>
        <p class="hint">${tl("Jouée pour les joueurs et MJ d'un groupe présents sur cette scène. Elle s'arrête en quittant la scène, et continue sans coupure si la scène suivante a la même musique. Chaque groupe peut la mettre en pause de son côté (onglet Playlists), en plus d'une éventuelle musique de groupe qui joue par-dessus.")}</p>
        <div class="form-group">
            <label>${tl("Musique")}</label>
            <div class="form-fields">
                <file-picker name="${n("path")}" type="audio" value="${esc(c.path)}"></file-picker>
                <button type="button" class="scwm-sm-playlists icon" data-tooltip="${tl("Choisir dans les playlists")}"><i class="fa-solid fa-list"></i></button>
                <button type="button" class="scwm-sm-test icon" data-tooltip="${tl("Écouter (chez vous seulement)")}"><i class="fa-solid fa-play"></i></button>
            </div>
            <p class="hint">${tl("Laisser vide : pas de musique.")}</p>
        </div>
        <div class="form-group">
            <label>${tl("Volume")}</label>
            <div class="form-fields"><range-picker name="${n("volume")}" min="0" max="1" step="0.05" value="${Number(c.volume)}"></range-picker></div>
        </div>
        <div class="form-group">
            <label>${tl("En boucle")}</label>
            <div class="form-fields"><input type="checkbox" name="${n("loop")}" ${c.loop ? "checked" : ""}></div>
            <p class="hint">${tl("Recommence au début à la fin du morceau, tant que la scène est à l'écran.")}</p>
        </div>
        <div class="form-group">
            <label>${tl("Fondu (secondes)")}</label>
            <div class="form-fields"><input type="number" name="${n("fade")}" min="0" max="20" step="0.5" value="${Number(c.fade)}"></div>
        </div>
        <div class="form-group">
            <label>${tl("Arrêtée")}</label>
            <div class="form-fields"><input type="checkbox" name="${n("stopped")}" ${c.stopped ? "checked" : ""}></div>
            <p class="hint">${tl("Coupe la musique chez tout le monde sur cette scène, sans perdre le réglage. Aussi faisable depuis l'onglet Playlists (« Musiques de scène »).")}</p>
        </div>
        <div class="form-group">
            <label>${tl("Jouer aussi chez le MJ")}</label>
            <div class="form-fields"><input type="checkbox" name="${n("gm")}" ${c.gm !== false ? "checked" : ""}></div>
            <p class="hint">${tl("Décoché : seuls les joueurs l'entendent (pratique quand le MJ passe d'une scène à l'autre).")}</p>
        </div>
    </fieldset>`;
}

let _test = null;
async function arreterTest() { try { await _test?.stop?.(); } catch { /* */ } _test = null; }

function injecter(app, html) {
    if (!actif() || !game.user.isGM) return;
    const scene = app?.document;
    const root = (html instanceof HTMLElement) ? html : (html?.[0] ?? app?.element);
    if (!scene || !root || root.querySelector(".scwm-scene-music")) return;
    // v14 : onglet « Autres » (misc). Repli v13 : Ambiance, puis Général.
    const onglet = root.querySelector('.tab[data-tab="misc"], [data-application-part="misc"]')
        ?? root.querySelector('.tab[data-tab="ambience"], .tab[data-tab="environment"], [data-application-part="environment"]')
        ?? root.querySelector('.tab[data-tab="basics"], [data-application-part="basics"]');
    if (!onglet) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = blocConfig(scene);
    const bloc = tmp.firstElementChild;
    onglet.appendChild(bloc);

    const champ = bloc.querySelector("file-picker");
    bloc.querySelector(".scwm-sm-playlists")?.addEventListener("click", () => {
        _openPlaylistBrowser((path) => {
            champ.value = path;
            champ.dispatchEvent(new Event("change", { bubbles: true }));
        });
    });
    const test = bloc.querySelector(".scwm-sm-test");
    test?.addEventListener("click", async () => {
        const icone = test.querySelector("i");
        if (_test) { await arreterTest(); icone.className = "fa-solid fa-play"; return; }
        const src = champ.value;
        if (!src) return;
        const vol = Number(bloc.querySelector("range-picker")?.value ?? 0.5);
        try {
            const AH = foundry.audio?.AudioHelper ?? globalThis.AudioHelper;
            _test = await AH.play({ src, volume: vol, loop: false }, false);   // local uniquement
            icone.className = "fa-solid fa-stop";
            _test?.addEventListener?.("end", () => { _test = null; icone.className = "fa-solid fa-play"; });
        } catch (e) {
            journal.avert(tl("[{0}] Musique de scène : écoute impossible.", MOD), e);
            ui.notifications?.warn(tl("Impossible de lire ce fichier."));
        }
    });
    app.setPosition?.({ height: "auto" });
}

// ------------------------------------------------------------------
// ONGLET PLAYLISTS (MJ) : « Musiques de scène » (couche scène, réglage global)
// Une ligne pour la scène que le MJ regarde, avec arrêt / relance et volume
// POUR TOUT LE MONDE. Séparé de la « Musique du groupe » plus bas.
// ------------------------------------------------------------------
const nomFichier = (p) => { try { return decodeURIComponent(String(p).split("/").pop()).replace(/\.[^.]+$/, ""); } catch { return String(p); } };

function scenesAvecMusique() {
    // Uniquement la scène que CE MJ regarde (pas toutes les scènes). Le panneau
    // se redessine à chaque changement de scène (hook updateUser → viewedScene).
    const maScene = game.user?.viewedScene ?? canvas?.scene?.id ?? null;
    if (!maScene) return [];
    return game.scenes.filter(s => s.id === maScene && String(lireCfg(s).path ?? "").trim())
        .map(s => ({ s, cfg: lireCfg(s), ici: game.users.filter(u => u.active && u.viewedScene === s.id) }));
}

function sectionPlaylists(app, html) {
    if (!actif() || !game.user.isGM) return;
    const root = (html instanceof HTMLElement) ? html : (html?.[0] ?? app?.element);
    if (!root) return;
    root.querySelector(".scwm-sm-sidebar")?.remove();
    const liste = scenesAvecMusique();
    if (!liste.length) return;

    const lignes = liste.map(({ s, cfg, ici }) => {
        const noms = ici.map(u => u.name).join(", ");
        return `<li class="scwm-sm-ligne" data-scene="${esc(s.id)}" style="display:flex;flex-direction:column;gap:2px;padding:4px 6px;border-bottom:1px solid rgba(255,255,255,.08);${cfg.stopped ? "opacity:.6;" : ""}">
            <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="scwm-sm-basculer" data-tooltip="${cfg.stopped ? tl("Relancer la musique") : tl("Arrêter la musique")}"
                    style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;line-height:1;"><i class="fa-solid ${cfg.stopped ? "fa-play" : "fa-stop"}"></i></button>
                <div style="flex:1;min-width:0;">
                    <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.name)}</div>
                    <div style="font-size:11px;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-tooltip="${esc(cfg.path)}">
                        <i class="fa-solid fa-music"></i> ${esc(nomFichier(cfg.path))}${cfg.stopped ? ` — ${tl("arrêtée")}` : ""}</div>
                </div>
                <button type="button" class="scwm-sm-boucle${cfg.loop ? " scwm-actif" : ""}" data-tooltip="${cfg.loop ? tl("En boucle : cliquer pour jouer une seule fois") : tl("Une seule fois : cliquer pour jouer en boucle")}"
                    style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;${cfg.loop ? "color:#c9a227;border-color:#c9a227;" : "opacity:.6;"}"><i class="fa-solid fa-repeat"></i></button>
                <span style="flex:0 0 auto;font-size:11px;opacity:.8;" data-tooltip="${esc(noms)}"><i class="fa-solid fa-users"></i> ${ici.length}</span>
            </div>
            <input type="range" class="scwm-sm-volume" min="0" max="1" step="0.05" value="${Number(cfg.volume)}" data-tooltip="${tl("Volume")}" style="width:100%;margin:0;">
        </li>`;
    }).join("");

    const sec = document.createElement("section");
    sec.className = "scwm-sm-sidebar";
    sec.style.cssText = "margin:4px 6px 6px;border:1px solid rgba(201,162,39,.45);border-radius:5px;background:rgba(0,0,0,.2);";
    sec.innerHTML = `<header style="display:flex;align-items:center;gap:6px;padding:4px 6px;font-weight:600;border-bottom:1px solid rgba(201,162,39,.3);">
            <i class="fa-solid fa-map"></i> ${tl("Musiques de scène")}
            <span style="font-weight:400;font-size:11px;opacity:.7;">${tl("(chez tout le monde)")}</span></header>
        <ol style="list-style:none;margin:0;padding:0;">${lignes}</ol>`;

    sec.querySelectorAll(".scwm-sm-ligne").forEach(li => {
        const scene = game.scenes.get(li.dataset.scene);
        if (!scene) return;
        li.querySelector(".scwm-sm-basculer")?.addEventListener("click", async (ev) => {
            ev.preventDefault();
            await scene.setFlag(MOD, `${FLAG}.stopped`, !lireCfg(scene).stopped);
        });
        li.querySelector(".scwm-sm-volume")?.addEventListener("change", async (ev) => {
            await scene.setFlag(MOD, `${FLAG}.volume`, Number(ev.currentTarget.value));
        });
        li.querySelector(".scwm-sm-boucle")?.addEventListener("click", async (ev) => {
            ev.preventDefault();
            await scene.setFlag(MOD, `${FLAG}.loop`, !lireCfg(scene).loop);
        });
    });

    const repere = root.querySelector(".directory-list");
    if (repere) repere.insertAdjacentElement("beforebegin", sec);
    else root.prepend(sec);
}

// Scène d'un groupe : d'abord les scènes des joueurs connectés (avec musique
// en priorité), puis celle du MJ chef.
function sceneDuGroupe(chef, membres) {
    const ids = [...new Set([...membres, chef].filter(u => u?.active && u.viewedScene).map(u => u.viewedScene))];
    const scenes = ids.map(id => game.scenes.get(id)).filter(Boolean);
    return scenes.find(sc => String(lireCfg(sc).path ?? "").trim()) ?? scenes[0] ?? null;
}

// Groupes existants : chaque MJ chef (partyId = son propre id) et ses membres.
function groupes() {
    return game.users.filter(u => u.isGM && u.getFlag(MOD, "partyId") === u.id).map(chef => ({
        chef,
        membres: game.users.filter(u => u.id !== chef.id && u.getFlag(MOD, "partyId") === chef.id),
        etat: etatGroupe(chef)
    }));
}

// ------------------------------------------------------------------
// ONGLET PLAYLISTS (MJ) : « Musique du groupe » (couche groupe + pause scène)
// Deux pauses séparées : la couche SCÈNE pour le groupe, et la couche GROUPE.
// La musique de groupe joue EN PLUS de la scène.
// ------------------------------------------------------------------
function sectionGroupes(root) {
    root.querySelector(".scwm-smg-sidebar")?.remove();
    const monGroupe = game.user.getFlag(MOD, "partyId");
    if (!monGroupe) return;
    const g = groupes().find(x => x.chef.id === monGroupe);
    if (!g) return;
    const { chef, membres } = g;
    const pm = etatGroupe(chef) ?? {};
    const grp = pm.group ?? null;
    const scene = sceneDuGroupe(chef, membres);
    const cfgScene = scene ? lireCfg(scene) : null;
    const aMusiqueScene = !!(cfgScene?.path);
    const scenePaused = !!pm.scenePaused;
    const grpActif = !!(grp?.path);
    const grpPaused = !!(grp?.paused);
    const vol = Number(grp?.volume ?? 0.5);
    const boucle = grp ? grp.loop !== false : true;

    // --- Ligne couche SCÈNE ---
    const etatScene = !aMusiqueScene
        ? `<em>${tl("pas de musique sur la scène")}</em>`
        : (cfgScene.stopped
            ? `${esc(nomFichier(cfgScene.path))} — ${tl("coupée (scène)")}`
            : (scenePaused ? `${esc(nomFichier(cfgScene.path))} — ${tl("en pause pour le groupe")}` : esc(nomFichier(cfgScene.path))));
    const ligneScene = `<div style="display:flex;align-items:center;gap:6px;padding:2px 0;${scenePaused ? "opacity:.6;" : ""}">
        <button type="button" class="scwm-smg-act" data-act="scene-pause" ${aMusiqueScene ? "" : "disabled"}
            data-tooltip="${scenePaused ? tl("Relancer la musique de la scène pour ce groupe") : tl("Mettre en pause la musique de la scène pour ce groupe")}"
            style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;"><i class="fa-solid ${scenePaused ? "fa-play" : "fa-pause"}"></i></button>
        <div style="flex:1;min-width:0;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <i class="fa-solid fa-map"></i> ${etatScene}</div>
    </div>`;

    // --- Ligne couche GROUPE ---
    const etatGrp = grpActif
        ? `${esc(grp.nom || nomFichier(grp.path))}${grpPaused ? ` — ${tl("en pause")}` : ""}`
        : `<em>${tl("aucune musique de groupe")}</em>`;
    const prec = (grp?.history ?? []).at(-1);
    const nomPrec = prec ? (prec.name || nomFichier(prec.path)) : "";
    const peutSkip = (grp?.queue?.length) || grpActif;
    const ligneGroupe = `<div style="display:flex;align-items:center;gap:6px;padding:2px 0;${grpPaused ? "opacity:.6;" : ""}">
        <div style="flex:1;min-width:0;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <i class="fa-solid fa-users"></i> ${etatGrp}</div>
    </div>
    <div style="display:flex;align-items:center;gap:4px;">
        <button type="button" class="scwm-smg-act" data-act="group-pause" ${grpActif ? "" : "disabled"}
            data-tooltip="${grpPaused ? tl("Relancer la musique du groupe") : tl("Mettre en pause la musique du groupe")}"
            style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;"><i class="fa-solid ${grpPaused ? "fa-play" : "fa-pause"}"></i></button>
        <button type="button" class="scwm-smg-act" data-act="autre" data-tooltip="${tl("Mettre une musique de groupe (en plus de la scène)")}"
            style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;"><i class="fa-solid fa-list"></i></button>
        <button type="button" class="scwm-smg-act" data-act="prec" ${prec ? "" : "disabled"}
            data-tooltip="${prec ? esc(tl("Musique précédente : {0}", nomPrec)) : tl("Aucune musique précédente")}"
            style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;"><i class="fa-solid fa-backward-step"></i></button>
        <button type="button" class="scwm-smg-act" data-act="skip" ${peutSkip ? "" : "disabled"}
            data-tooltip="${(grp?.queue?.length) ? tl("Passer au morceau suivant de la file d'attente") : (grpActif ? tl("Arrêter la musique du groupe") : tl("File d'attente vide"))}"
            style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;"><i class="fa-solid fa-forward-step"></i></button>
        <button type="button" class="scwm-smg-act" data-act="boucle" ${grpActif ? "" : "disabled"}
            data-tooltip="${boucle ? tl("En boucle : cliquer pour jouer une seule fois") : tl("Une seule fois : cliquer pour jouer en boucle")}"
            style="flex:0 0 26px;width:26px;height:24px;padding:0;margin:0;${boucle ? "color:#6aa8e8;border-color:#6aa8e8;" : "opacity:.6;"}"><i class="fa-solid fa-repeat"></i></button>
        <input type="range" class="scwm-smg-volume" min="0" max="1" step="0.05" value="${vol}" data-tooltip="${tl("Volume de la musique du groupe")}" style="flex:1;margin:0;">
    </div>
    ${(grp?.queue?.length) ? `<div class="scwm-smg-file" style="margin-top:2px;padding:3px 0 0;border-top:1px dashed rgba(106,168,232,.35);">
        <div style="display:flex;align-items:center;gap:6px;font-size:11px;opacity:.8;">
            <i class="fa-solid fa-list-ol"></i> ${tl("File d'attente ({0})", grp.queue.length)}
            <a class="scwm-smg-vider" style="margin-left:auto;cursor:pointer;" data-tooltip="${tl("Vider la file d'attente")}"><i class="fa-solid fa-trash"></i></a>
        </div>
        <ol style="margin:2px 0 0;padding-left:20px;font-size:11px;">
            ${grp.queue.map((q, i) => `<li style="display:flex;align-items:center;gap:4px;">
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-tooltip="${esc(q.path)}">${esc(q.name || nomFichier(q.path))}</span>
                <a class="scwm-smg-retirer" data-i="${i}" style="cursor:pointer;opacity:.7;" data-tooltip="${tl("Retirer de la file")}"><i class="fa-solid fa-xmark"></i></a>
            </li>`).join("")}
        </ol>
    </div>` : ""}`;

    const sec = document.createElement("section");
    sec.className = "scwm-smg-sidebar";
    sec.style.cssText = "margin:0 6px 6px;border:1px solid rgba(106,168,232,.45);border-radius:5px;background:rgba(0,0,0,.2);";
    sec.innerHTML = `<header style="display:flex;align-items:center;gap:6px;padding:4px 6px;font-weight:600;border-bottom:1px solid rgba(106,168,232,.3);">
            <i class="fa-solid fa-users"></i> ${tl("Musique du groupe")}
            <span style="font-weight:400;font-size:11px;opacity:.7;" data-tooltip="${esc([chef, ...membres].map(u => u.name).join(", "))}">${tl("Groupe de {0}", esc(chef.name))} · ${membres.length + 1}${scene ? ` · ${esc(scene.name)}` : ""}</span></header>
        <div style="padding:4px 8px;">${ligneScene}${ligneGroupe}</div>`;

    const chefId = chef.id;
    const etat = () => etatGroupe(game.users.get(chefId)) ?? {};
    sec.querySelectorAll(".scwm-smg-act").forEach(b => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        const act = b.dataset.act;
        const e = etat();
        const gg = e.group ?? null;
        if (act === "scene-pause") return definirEtatGroupe(chefId, { ...e, scenePaused: !e.scenePaused });
        if (act === "group-pause") { if (!gg?.path) return; return definirEtatGroupe(chefId, { ...e, group: { ...gg, paused: !gg.paused } }); }
        if (act === "boucle") { if (!gg) return; return definirEtatGroupe(chefId, { ...e, group: { ...gg, loop: !(gg.loop !== false) } }); }
        if (act === "prec") { if (!(await morceauPrecedent(chefId))) ui.notifications?.info(tl("Aucune musique précédente.")); return; }
        if (act === "autre") {
            _openPlaylistBrowser(
                (path, name) => {
                    const e2 = etat();
                    definirEtatGroupe(chefId, { ...e2, group: {
                        ...(e2.group ?? {}), path, nom: name, paused: false,
                        volume: e2.group?.volume ?? 0.5, loop: e2.group?.loop ?? true,
                        queue: e2.group?.queue ?? [], history: avecHistoriqueGroupe(e2.group)
                    } });
                },
                {
                    titre: tl("Musique du groupe — choisir ou mettre en file d'attente"),
                    onQueue: (path, name) => {
                        const e2 = etat();
                        const gg2 = e2.group ?? { queue: [] };
                        return definirEtatGroupe(chefId, { ...e2, group: { ...gg2, queue: [...(gg2.queue ?? []), { path, name }] } });
                    }
                });
            return;
        }
        if (act === "skip") {
            if (await avancerFile(chefId)) return;
            if (gg?.path) return definirEtatGroupe(chefId, { ...e, group: { ...gg, path: "", nom: "", history: avecHistoriqueGroupe(gg) } });
            ui.notifications?.info(tl("Aucune musique de groupe."));
        }
    }));
    sec.querySelector(".scwm-smg-vider")?.addEventListener("click", () => {
        const e = etat(); if (!e.group) return; definirEtatGroupe(chefId, { ...e, group: { ...e.group, queue: [] } });
    });
    sec.querySelectorAll(".scwm-smg-retirer").forEach(x => x.addEventListener("click", () => {
        const e = etat(); if (!e.group) return;
        const q = [...(e.group.queue ?? [])]; q.splice(Number(x.dataset.i), 1);
        definirEtatGroupe(chefId, { ...e, group: { ...e.group, queue: q } });
    }));
    sec.querySelector(".scwm-smg-volume")?.addEventListener("change", (ev) => {
        const e = etat(); const v = Number(ev.currentTarget.value);
        definirEtatGroupe(chefId, { ...e, group: { ...(e.group ?? {}), volume: v } });
    });

    const apres = root.querySelector(".scwm-sm-sidebar");
    if (apres) apres.insertAdjacentElement("afterend", sec);
    else {
        const repere = root.querySelector(".directory-list");
        if (repere) repere.insertAdjacentElement("beforebegin", sec); else root.prepend(sec);
    }
}

const rafraichirPlaylists = foundry.utils.debounce(() => {
    if (game.user?.isGM && ui.playlists?.rendered) ui.playlists.render();
}, 250);

// ------------------------------------------------------------------
export function SceneMusicHooks() {
    Hooks.on("renderSceneConfig", (app, html) => {
        try { injecter(app, html); } catch (e) { journal.avert(tl("[{0}] Musique de scène (configuration) :", MOD), e); }
    });
    Hooks.on("closeSceneConfig", () => { arreterTest(); });

    // Changement de scène / (re)dessin du canvas : recalcul des deux couches.
    Hooks.on("canvasReady", () => replanifier());

    Hooks.on("updateScene", (scene, changes) => {
        const musique = foundry.utils.hasProperty(changes, `flags.${MOD}.${FLAG}`);
        if (musique || "name" in changes) rafraichirPlaylists();
        if (musique && scene.id === canvas?.scene?.id) replanifier();
    });

    // Onglet Playlists du MJ : sections « Musiques de scène » et « Musique du groupe ».
    Hooks.on("renderPlaylistDirectory", (app, html) => {
        try { sectionPlaylists(app, html); } catch (e) { journal.avert(tl("[{0}] Musique de scène (onglet Playlists) :", MOD), e); }
        try {
            const root = (html instanceof HTMLElement) ? html : (html?.[0] ?? app?.element);
            if (root && actif() && game.user.isGM) sectionGroupes(root);
        } catch (e) { journal.avert(tl("[{0}] Musique par groupe (onglet Playlists) :", MOD), e); }
    });

    Hooks.on("updateUser", (user, changes) => {
        const pmChange = foundry.utils.hasProperty(changes, `flags.${MOD}.${PFLAG}`)
            || foundry.utils.hasProperty(changes, `flags.${MOD}.-=${PFLAG}`);
        const pidChange = foundry.utils.hasProperty(changes, `flags.${MOD}.partyId`)
            || foundry.utils.hasProperty(changes, `flags.${MOD}.-=partyId`);
        if (pmChange || pidChange || "viewedScene" in changes || "active" in changes) rafraichirPlaylists();
        // Recalculer MA musique si l'état de MON groupe change, ou si je change de groupe.
        const monChefId = game.user.getFlag(MOD, "partyId") ?? game.user.id;
        if ((pmChange && user.id === monChefId) || (pidChange && user.id === game.user.id)) replanifier();
    });

    Hooks.on("userConnected", () => { rafraichirPlaylists(); replanifier(); });
    Hooks.on("renderSceneNavigation", () => rafraichirPlaylists());
    Hooks.on("deleteScene", () => rafraichirPlaylists());
    Hooks.on("updateSetting", (setting) => {
        if (setting?.key === `${MOD}.enableSceneMusic`) replanifier();
    });
}
