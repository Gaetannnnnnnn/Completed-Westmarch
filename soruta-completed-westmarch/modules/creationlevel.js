// ============================================================
// creationlevel.js — Niveaux de création des personnages (par paliers)
//
// Le MJ définit des PALIERS ordonnés, basés sur le perso le plus haut du joueur :
//   { seuil, maxLevel, maxPersos }
//     seuil     : le palier s'applique si le perso VIVANT le plus haut du joueur
//                 est de niveau ≥ seuil (0 = palier de base, nouveaux joueurs).
//     maxLevel  : niveau MAX auquel le joueur peut créer dans ce palier
//                 (il choisit librement entre 1 et maxLevel).
//     maxPersos : nombre MAX de persos vivants autorisés dans ce palier
//                 (anti-boucle : il ne peut pas en créer un de plus tant qu'il
//                 n'a pas atteint le palier suivant). 0 = illimité.
//
// Comptage : persos VIVANTS (actifs + en stock). Les morts/retraités vivent
// dans le compendium du cimetière → hors game.actors, donc déjà exclus.
//
// À la création : la fiche reçoit l'XP du seuil du niveau choisi (table dnd5e)
// et un drapeau creationLevel = K.
// © 2026 Soruta.
// ============================================================

import { MOD } from "./const.js";
import { tl } from "./i18n.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Paliers configurés, triés par seuil croissant. Lit aussi les anciennes clés
// ({ level, req, max }) pour qu'une config pré-paliers reste à peu près valable.
export function paliersConfig() {
    let v;
    try { v = game.settings.get(MOD, "creationLevels"); } catch { v = null; }
    if (!Array.isArray(v) || !v.length) v = [{ seuil: 0, maxLevel: 1, maxPersos: 1 }];
    return v.map(e => ({
        seuil:     Math.max(0, Math.min(20, Number(e.seuil    ?? e.req   ?? 0) || 0)),
        maxLevel:  Math.max(1, Math.min(20, Number(e.maxLevel ?? e.level ?? 1) || 1)),
        maxPersos: Math.max(0, Math.min(99, Number(e.maxPersos ?? e.max  ?? 1) || 0))
    })).sort((a, b) => a.seuil - b.seuil);
}

const niveauActeur = (a) => Number(a?.system?.details?.level) || 0;

// Persos VIVANTS du joueur : actifs (Propriétaire) + en stock (Observateur).
// Un perso dont le MJ a retiré la permission (→ Aucun) ne compte plus.
// Aligné sur la logique « Mon casier » (actorsForUser).
function persosDe(userId) {
    const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    return (game.actors ?? []).filter(a => {
        if (a.type !== "character") return false;
        const own = a.ownership?.[userId] ?? a.ownership?.default ?? L.NONE;
        const rattache = a.getFlag(MOD, "createdFor") === userId && own >= L.OBSERVER;
        return rattache || own === L.OWNER;
    });
}

// État du joueur : nombre de persos vivants, niveau du plus haut, et palier
// applicable (dernier dont le seuil ≤ plus haut ; sinon le palier de base).
function etatJoueur(userId) {
    const persos = persosDe(userId);
    const count = persos.length;
    const highest = persos.reduce((m, a) => Math.max(m, niveauActeur(a)), 0);
    const paliers = paliersConfig();
    let palier = paliers[0];
    for (const p of paliers) if (p.seuil <= highest) palier = p;
    return { persos, count, highest, palier, paliers };
}

// Peut-il créer un nouveau perso ? (nombre de persos < max du palier)
//   → { ok, count, maxPersos, maxLevel, highest, seuil }
export function peutCreer(userId) {
    const { count, highest, palier } = etatJoueur(userId);
    const maxPersos = palier.maxPersos;            // 0 = illimité
    const ok = maxPersos === 0 || count < maxPersos;
    return { ok, count, maxPersos, maxLevel: palier.maxLevel, highest, seuil: palier.seuil };
}

// Niveau max auquel ce joueur peut créer (plafond de son palier).
export function niveauMaxDebloque(userId) {
    return peutCreer(userId).maxLevel;
}

// Le niveau demandé est-il autorisé ? (peut créer ET 1 ≤ niveau ≤ max du palier)
export function niveauAutorise(userId, level) {
    const e = peutCreer(userId);
    level = Number(level);
    return e.ok && level >= 1 && level <= e.maxLevel;
}

// Bloc pour la fenêtre de demande :
//   - si le quota de persos du palier est atteint → message de blocage ;
//   - sinon un <select> des niveaux 1..maxLevel (rien si maxLevel = 1).
export function selectNiveauHtml(userId) {
    const pc = peutCreer(userId);
    if (!pc.ok) {
        return `<div class="form-group"><p class="notification warning" style="margin:0;">`
            + tl("Tu as déjà {0} personnage(s) — le maximum pour ton palier (perso le plus haut : niveau {1}). Fais monter un personnage pour débloquer le palier suivant.", pc.count, pc.highest)
            + `</p></div>`;
    }
    if (pc.maxLevel <= 1) return "";   // rien à choisir : niveau 1 par défaut
    let opts = "";
    for (let lv = 1; lv <= pc.maxLevel; lv++) {
        const sel = lv === pc.maxLevel ? "selected" : "";
        opts += `<option value="${lv}" ${sel}>${esc(tl("Niveau {0}", lv))}</option>`;
    }
    return `<div class="form-group">
        <label>${tl("Niveau de création")} <small style="opacity:.7;">${tl("(jusqu'au niveau {0})", pc.maxLevel)}</small></label>
        <select name="cv-level">${opts}</select>
    </div>`;
}

// XP du seuil d'un niveau (table dnd5e, repli sur la table standard 5e).
export function xpPourNiveau(level) {
    const t = CONFIG?.DND5E?.CHARACTER_EXP_LEVELS;
    const i = Math.max(0, Math.min(19, Number(level) - 1));
    if (Array.isArray(t) && t[i] != null) return Number(t[i]) || 0;
    const std = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000,
        85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];
    return std[i] || 0;
}

// Fenêtre MJ : configuration des paliers de création.
export async function ouvrirConfigNiveaux() {
    if (!game.user.isGM) return;
    const uid = foundry.utils.randomID();
    const ligne = (e = { seuil: 1, maxLevel: 1, maxPersos: 1 }) => `
        <div class="scwm-cl-row" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0;">
            <span style="opacity:.6;">${tl("perso le plus haut ≥ niv.")}</span>
            <input type="number" min="0" max="20" class="scwm-cl-seuil" value="${e.seuil}" style="width:4em;" title="${tl("Niveau du perso le plus haut du joueur pour atteindre ce palier (0 = palier de base)")}">
            <span style="opacity:.6;">${tl("→ création jusqu'au niv.")}</span>
            <input type="number" min="1" max="20" class="scwm-cl-maxlevel" value="${e.maxLevel}" style="width:4em;" title="${tl("Niveau max auquel le joueur peut créer dans ce palier")}">
            <span style="opacity:.6;">${tl(", max")}</span>
            <input type="number" min="0" max="99" class="scwm-cl-maxpersos" value="${e.maxPersos}" style="width:4em;" title="${tl("Nombre max de persos autorisés dans ce palier (0 = illimité)")}">
            <span>${tl("perso(s)")}</span>
            <button type="button" class="scwm-cl-del" title="${tl("Supprimer")}" style="margin-left:auto;"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    const content = `<div id="${uid}" class="scwm-cl-config">
        <p style="opacity:.8;font-size:.9em;">${tl("Paliers de création, selon le perso le plus haut du joueur. Pour chaque palier : le niveau du perso le plus haut requis, le niveau MAX auquel il peut créer (il choisit librement de 1 à ce max), et le nombre MAX de persos autorisés (il ne peut pas en créer un de plus tant qu'il n'a pas atteint le palier suivant). Comptage : persos actifs + en stock (les morts/retraités ne comptent pas).")}</p>
        <div class="scwm-cl-rows">${paliersConfig().map(ligne).join("")}</div>
        <button type="button" class="scwm-cl-add" style="margin-top:8px;"><i class="fa-solid fa-plus"></i> ${tl("Ajouter un palier")}</button>
    </div>`;

    const res = await foundry.applications.api.DialogV2.wait({
        window: { title: tl("Paliers de création"), icon: "fa-solid fa-ranking-star" },
        content,
        render: (ev, dlg) => {
            try {
                const root = dlg?.element ?? dlg;
                const rows = root.querySelector(".scwm-cl-rows");
                root.querySelector(".scwm-cl-add")?.addEventListener("click", () => rows?.insertAdjacentHTML("beforeend", ligne()));
                root.addEventListener("click", (e) => { const b = e.target.closest?.(".scwm-cl-del"); if (b) b.closest(".scwm-cl-row")?.remove(); });
            } catch (e) {}
        },
        buttons: [
            {
                action: "save", label: tl("Enregistrer"), icon: "fa-solid fa-floppy-disk", default: true,
                callback: (ev, btn) => {
                    const root = btn.form ?? btn.closest(".window-content") ?? document.getElementById(uid);
                    return [...root.querySelectorAll(".scwm-cl-row")].map(r => ({
                        seuil:     Math.max(0, Math.min(20, Number(r.querySelector(".scwm-cl-seuil")?.value) || 0)),
                        maxLevel:  Math.max(1, Math.min(20, Number(r.querySelector(".scwm-cl-maxlevel")?.value) || 1)),
                        maxPersos: Math.max(0, Math.min(99, Number(r.querySelector(".scwm-cl-maxpersos")?.value) || 0))
                    }));
                }
            },
            { action: "cancel", label: tl("Annuler"), icon: "fa-solid fa-xmark" }
        ],
        rejectClose: false
    }).catch(() => null);

    if (!Array.isArray(res)) return;
    const map = new Map();
    for (const e of res) map.set(e.seuil, e);           // dédoublonne par seuil
    const arr = [...map.values()].sort((a, b) => a.seuil - b.seuil);
    if (!arr.length) arr.push({ seuil: 0, maxLevel: 1, maxPersos: 1 });
    await game.settings.set(MOD, "creationLevels", arr);
    ui.notifications?.info(tl("Paliers de création enregistrés."));
}
