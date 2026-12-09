// ============================================================
// notooltip.js — Masquer la décomposition des jets au survol
//
// midi-qol pose un data-tooltip-html (ses « attack-reason-chips ») sur le total
// d'un jet (h4.dice-total) : au survol, une info-bulle liste chaque terme
// (Force, Maîtrise, bonus d'attaque, épuisement…). Option joueur pour la
// masquer : on retire cet attribut sur les totaux de jets dans le chat.
//
// Réglage côté compte (hideMidiRollTooltip) : n'affecte que l'écran du joueur.
// N'altère que l'affichage. © 2026 Soruta.
// ============================================================

import { MOD } from "./const.js";

const actif = () => { try { return game.settings.get(MOD, "hideMidiRollTooltip") === true; } catch { return false; } };

// Retire l'info-bulle de décomposition des totaux de jets sous `root`.
function nettoyer(root) {
    if (!actif() || !root?.querySelectorAll) return;
    root.querySelectorAll(".dice-total[data-tooltip-html], .dice-total[data-tooltip]").forEach(el => {
        el.removeAttribute("data-tooltip-html");
        el.removeAttribute("data-tooltip");
    });
}

let _root = null, _obs = null, _planif = false;
function balayer() {
    const root = _root ?? document.querySelector("#chat-log, .chat-log");
    nettoyer(root);
}
function planifier() {
    if (_planif) return; _planif = true;
    requestAnimationFrame(() => { _planif = false; try { balayer(); } catch (e) {} });
}
export const balayerTooltip = () => { try { balayer(); } catch (e) {} };

function observer(root) {
    if (!root) return;
    _root = root;
    balayer();
    if (_obs) return;
    // midi peut (re)poser l'attribut après le rendu → on observe aussi les attributs.
    _obs = new MutationObserver(() => { if (actif()) planifier(); });
    _obs.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-tooltip-html", "data-tooltip"] });
}

export function NoTooltipHooks() {
    Hooks.on("renderChatLog", (log, html) => {
        try { observer(html instanceof HTMLElement ? html : html?.[0]); } catch (e) {}
    });
    const log = document.querySelector("#chat-log, .chat-log");
    if (log) observer(log);           // log déjà rendu (activation à chaud)
}
