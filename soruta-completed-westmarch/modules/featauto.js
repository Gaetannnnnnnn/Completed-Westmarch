// ============================================================
// featauto.js — Automatisation de quelques dons / aptitudes 2024
//
//   • Innate Sorcery (Sorcellerie innée) : tant que l'effet est actif, avantage
//     automatique aux jets d'attaque de SORT. On injecte les flags midi-qol
//     d'avantage sur l'effet au moment où il est créé (midi applique alors
//     l'avantage tout seul, et ça disparaît quand l'effet se termine).
//
//   • Slasher (Entailleur) : après un coup qui inflige des dégâts TRANCHANTS, on
//     réduit la vitesse de la cible de 10 ft jusqu'au début du prochain tour de
//     l'attaquant (une fois par tour). Sur un critique, on ajoute en plus un
//     désavantage à ses jets d'attaque.
//
// Chaque automatisation a son réglage (désactivée par défaut). Tout est
// enveloppé de try/catch : en cas d'API inattendue, on ne casse rien.
// © 2026 Soruta.
// ============================================================

import { MOD } from "./const.js";
import { journal } from "./log.js";
import { tl } from "./i18n.js";

const on = (k) => { try { return game.settings.get(MOD, k) === true; } catch { return false; } };

// ── Innate Sorcery ────────────────────────────────────────────────────────────
const RE_INNATE = /innate\s+sorcery|sorcellerie\s+innée/i;
const AEM = CONST?.ACTIVE_EFFECT_MODES ?? { OVERRIDE: 5 };

// À la création de l'effet « Innate Sorcery », on ajoute les flags d'avantage
// midi sur les attaques de sort s'ils ne sont pas déjà là.
async function onInnateSorceryEffect(effect, options, userId) {
    if (!on("autoInnateSorcery")) return;
    if (userId !== game.user.id) return;                 // seul le client créateur patche (pas de course)
    try {
        const parent = effect?.parent;
        if (!(parent instanceof Actor)) return;
        if (!RE_INNATE.test(effect.name ?? "")) return;
        const changes = Array.isArray(effect.changes) ? [...effect.changes] : [];
        const keys = new Set(changes.map(c => c.key));
        const flags = [
            "flags.midi-qol.advantage.attack.msak",      // attaque de sort au corps à corps
            "flags.midi-qol.advantage.attack.rsak"       // attaque de sort à distance
        ];
        let modif = false;
        for (const k of flags) {
            if (!keys.has(k)) { changes.push({ key: k, mode: AEM.OVERRIDE, value: "1", priority: 20 }); modif = true; }
        }
        if (!modif) return;
        await effect.update({ changes });
        journal.debug(`[${MOD}] Innate Sorcery : avantage de sort injecté sur l'effet de ${parent.name}`);
    } catch (e) { journal.avert(`[${MOD}] auto Innate Sorcery :`, e); }
}

// ── Slasher ───────────────────────────────────────────────────────────────────
const RE_SLASHER = /slasher|entailleur/i;
const _slasherTurn = new Map();   // 1 application par tour
function _turnKey(actor) {
    const c = game.combat;
    return c ? `${c.id}:${actor.id}:${c.round}.${c.turn}` : `noc:${actor.id}:${Date.now()}`;
}
function _hasFeat(actor, re) {
    try { return (actor?.items ?? []).some(it => re.test(it.name ?? "")); } catch { return false; }
}
// Le jet a-t-il infligé des dégâts tranchants ?
function _dealtSlashing(workflow) {
    try {
        const det = workflow?.damageDetail ?? workflow?.damageItem?.damageDetail;
        if (Array.isArray(det) && det.some(d => /slashing|tranchant/i.test(d?.type ?? ""))) return true;
        // Repli : types de dégâts de base de l'arme.
        const parts = workflow?.item?.system?.damage?.base?.types
            ?? workflow?.item?.system?.damage?.parts?.flatMap?.(p => p?.[1] ? [p[1]] : []) ?? [];
        return [...(parts ?? [])].some(t => /slashing/i.test(t));
    } catch { return false; }
}

async function onSlasher(workflow) {
    if (!on("autoSlasher")) return;
    if (!game.user.isGM) return;                          // seul le MJ applique les effets aux cibles
    try {
        const attacker = workflow?.actor;
        if (!attacker || !_hasFeat(attacker, RE_SLASHER)) return;
        const hits = workflow?.hitTargets ? [...workflow.hitTargets] : [];
        if (!hits.length || !_dealtSlashing(workflow)) return;

        const key = _turnKey(attacker);
        if (_slasherTurn.get(key)) return;                // une fois par tour
        _slasherTurn.set(key, true);

        const crit = workflow?.isCritical === true;
        const cible = hits[0];                            // « une créature » : la première touchée
        const tActor = cible?.actor;
        if (!tActor) return;

        const effets = [{
            name: tl("Slasher — vitesse réduite"), icon: "icons/svg/downgrade.svg",
            duration: { rounds: 1 }, origin: attacker.uuid,
            changes: [{ key: "system.attributes.movement.walk", mode: 2, value: "-10" }],
            flags: { [MOD]: { featauto: "slasher" } }
        }];
        if (crit) effets.push({
            name: tl("Slasher — désavantage (critique)"), icon: "icons/svg/degen.svg",
            duration: { rounds: 1 }, origin: attacker.uuid,
            changes: [{ key: "flags.midi-qol.disadvantage.attack.all", mode: AEM.OVERRIDE ?? 5, value: "1" }],
            flags: { [MOD]: { featauto: "slasher-crit" } }
        });
        await tActor.createEmbeddedDocuments("ActiveEffect", effets);
        ChatMessage.create({
            speaker: { alias: tl("Slasher") },
            content: tl("✂️ <strong>{0}</strong> entaille <strong>{1}</strong> : vitesse −10 ft{2} jusqu'au début de son prochain tour.",
                attacker.name, tActor.name, crit ? tl(" et désavantage à l'attaque (critique)") : "")
        });
    } catch (e) { journal.avert(`[${MOD}] auto Slasher :`, e); }
}

export function FeatAutoHooks() {
    try {
        Hooks.on("createActiveEffect", onInnateSorceryEffect);
        Hooks.on("midi-qol.RollComplete", onSlasher);
    } catch (e) { journal.avert(`[${MOD}] FeatAutoHooks :`, e); }
}
